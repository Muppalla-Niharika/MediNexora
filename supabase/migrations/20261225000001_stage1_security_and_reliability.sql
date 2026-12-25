-- =============================================================================
-- Medinexora — Migration 004: Stage 1 Critical Security & Reliability Repairs
-- Addresses audit findings: F1, F2, F3, F5, F6, F9, F10, G1, G2, G3, G4, G5, G8
-- Safe & idempotent. Does not drop existing patient data.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. G4: Extend dose_status enum with 'unconfirmed' and 'delivery_failed'
-- ---------------------------------------------------------------------------
alter type public.dose_status add value if not exists 'unconfirmed';
alter type public.dose_status add value if not exists 'delivery_failed';

-- Separate notification delivery tracking from patient response
alter table public.dose_logs
  add column if not exists delivery_status text not null default 'in_app_only',
  add column if not exists delivery_attempts int not null default 0,
  add column if not exists last_delivery_error text,
  add column if not exists next_retry_at timestamptz,
  add column if not exists responded_at timestamptz;

alter table public.dose_logs
  drop constraint if exists chk_dose_logs_delivery_status;
alter table public.dose_logs
  add constraint chk_dose_logs_delivery_status
  check (delivery_status in ('pending', 'sent', 'delivered', 'delivery_failed', 'retry_scheduled', 'in_app_only'));

create index if not exists idx_dose_logs_retries
  on public.dose_logs (next_retry_at)
  where delivery_status = 'retry_scheduled' and next_retry_at is not null;

-- ---------------------------------------------------------------------------
-- 2. G2: Scheduled Job Health Monitoring Table
-- ---------------------------------------------------------------------------
create table if not exists public.scheduled_job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('running', 'succeeded', 'failed')),
  summary jsonb not null default '{}'::jsonb,
  error_message text
);

create index if not exists idx_scheduled_job_runs_name
  on public.scheduled_job_runs (job_name, started_at desc);

alter table public.scheduled_job_runs enable row level security;

drop policy if exists "scheduled_job_runs_read_auth" on public.scheduled_job_runs;
create policy "scheduled_job_runs_read_auth" on public.scheduled_job_runs
  for select to authenticated
  using (public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 3. F9: Share-link PIN brute-force lockout + atomic view increment
-- ---------------------------------------------------------------------------
alter table public.share_links
  add column if not exists failed_pin_attempts int not null default 0 check (failed_pin_attempts >= 0),
  add column if not exists locked_at timestamptz;

create or replace function public.record_share_view(p_share_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.share_links%rowtype;
begin
  update public.share_links
  set view_count = view_count + 1
  where id = p_share_id
    and revoked_at is null
    and locked_at is null
    and expires_at > now()
    and view_count < max_views
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object('allowed', false);
  end if;

  return jsonb_build_object(
    'allowed', true,
    'view_count', v_row.view_count,
    'remaining_views', greatest(0, v_row.max_views - v_row.view_count)
  );
end;
$$;

create or replace function public.record_share_pin_failure(p_share_id uuid, p_max_attempts int default 5)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.share_links%rowtype;
begin
  update public.share_links
  set failed_pin_attempts = failed_pin_attempts + 1,
      locked_at = case
        when failed_pin_attempts + 1 >= p_max_attempts then now()
        else locked_at
      end
  where id = p_share_id
    and revoked_at is null
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object('locked', true, 'attempts', p_max_attempts);
  end if;

  return jsonb_build_object(
    'locked', v_row.locked_at is not null,
    'attempts', v_row.failed_pin_attempts,
    'remaining_attempts', greatest(0, p_max_attempts - v_row.failed_pin_attempts)
  );
end;
$$;

revoke all on function public.record_share_view(uuid) from public, anon, authenticated;
grant execute on function public.record_share_view(uuid) to service_role;

revoke all on function public.record_share_pin_failure(uuid, int) from public, anon, authenticated;
grant execute on function public.record_share_pin_failure(uuid, int) to service_role;

-- ---------------------------------------------------------------------------
-- 4. F1: Strict storage_key validation on medical_files (DB-level defense)
-- Prevents path traversal (..), backslashes, double slashes, or pointing to
-- another user's/profile's storage prefix!
-- ---------------------------------------------------------------------------
create or replace function public.is_valid_storage_key(
  p_owner_user_id uuid,
  p_patient_profile_id uuid,
  p_storage_key text
)
returns boolean
language sql
immutable
as $$
  select
    p_storage_key is not null
    and p_storage_key like (p_owner_user_id::text || '/' || p_patient_profile_id::text || '/%')
    and p_storage_key !~ '\.\.'
    and p_storage_key !~ '\\'
    and p_storage_key !~ '//'
    and p_storage_key !~ '[[:cntrl:]]'
    and p_storage_key ~ ('^' || p_owner_user_id::text || '/' || p_patient_profile_id::text || '/[0-9a-fA-F-]{36}\.(pdf|jpg|jpeg|png|webp)$');
$$;

alter table public.medical_files
  drop constraint if exists chk_medical_files_storage_key_valid;
alter table public.medical_files
  add constraint chk_medical_files_storage_key_valid
  check (public.is_valid_storage_key(owner_user_id, patient_profile_id, storage_key));

-- Remove direct browser INSERT/UPDATE/DELETE on medical_files (server-only writes!)
drop policy if exists "medical_files_all_own" on public.medical_files;
drop policy if exists "medical_files_select_own" on public.medical_files;
create policy "medical_files_select_own" on public.medical_files
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 5. F2: Remove direct browser UPDATE on accounts
-- Prevents self-raising storage_quota_bytes, resetting storage_used_bytes, or
-- tampering with dpdp_consented_at / adult_attested_at!
-- ---------------------------------------------------------------------------
drop policy if exists "accounts_update_own" on public.accounts;

-- ---------------------------------------------------------------------------
-- 6. F3: Remove direct browser INSERT & DELETE on private storage bucket
-- All uploads go through server-issued pre-signed URLs + quota + magic bytes.
-- ---------------------------------------------------------------------------
drop policy if exists "medical_records_insert_own" on storage.objects;
drop policy if exists "medical_records_delete_own" on storage.objects;
drop policy if exists "medical_records_select_own" on storage.objects;

-- ---------------------------------------------------------------------------
-- 7. F6: Remove direct browser UPDATE on device_sessions
-- Prevents reactivating a revoked device session!
-- ---------------------------------------------------------------------------
drop policy if exists "device_sessions_update_own" on public.device_sessions;

-- ---------------------------------------------------------------------------
-- 8. F5 & F10: DB triggers enforcing medicine & optional folder ownership
-- ---------------------------------------------------------------------------
create or replace function public.enforce_dose_log_medicine_ownership()
returns trigger
language plpgsql
as $$
declare
  v_med public.medicines%rowtype;
begin
  select * into v_med from public.medicines where id = new.medicine_id;
  if v_med.id is null
     or v_med.owner_user_id <> new.owner_user_id
     or v_med.patient_profile_id <> new.patient_profile_id then
    raise exception 'Dose log medicine ownership violation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_dose_logs_medicine_owner on public.dose_logs;
create trigger trg_dose_logs_medicine_owner
  before insert or update on public.dose_logs
  for each row execute function public.enforce_dose_log_medicine_ownership();

create or replace function public.enforce_optional_folder_ownership()
returns trigger
language plpgsql
as $$
declare
  v_folder public.folders%rowtype;
begin
  if new.folder_id is not null then
    select * into v_folder from public.folders where id = new.folder_id;
    if v_folder.id is null
       or v_folder.owner_user_id <> new.owner_user_id
       or v_folder.patient_profile_id <> new.patient_profile_id then
      raise exception 'Folder ownership violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_medicines_folder_owner on public.medicines;
create trigger trg_medicines_folder_owner
  before insert or update on public.medicines
  for each row execute function public.enforce_optional_folder_ownership();

drop trigger if exists trg_appointments_folder_owner on public.appointments;
create trigger trg_appointments_folder_owner
  before insert or update on public.appointments
  for each row execute function public.enforce_optional_folder_ownership();

-- ---------------------------------------------------------------------------
-- 9. G8: Fix incomplete pending-upload cleanup (mark 'purging' so Edge Function
-- deletes Storage blob FIRST, then DB row — never orphan PHI in storage!)
-- Also logs cleanup runs into scheduled_job_runs (G2).
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_expired_auth_artifacts()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run_id uuid;
  v_expired_sessions int := 0;
  v_stale_pending int := 0;
begin
  insert into public.scheduled_job_runs (job_name, status)
  values ('hourly_cleanup', 'running')
  returning id into v_run_id;

  -- Expire idle device sessions (> 30 days)
  update public.device_sessions
  set revoked_at = now(), revoke_reason = 'idle_expired_30d'
  where revoked_at is null and expires_at <= now();
  get diagnostics v_expired_sessions = row_count;

  -- Deactivate push subscriptions for revoked sessions
  update public.push_subscriptions ps
  set is_active = false
  from public.device_sessions ds
  where ps.device_session_id = ds.id
    and ds.revoked_at is not null
    and ps.is_active = true;

  -- Clean expired pending swaps & old rate limit windows
  delete from public.pending_device_swaps where expires_at < now() - interval '1 hour';
  delete from public.rate_limits where window_start < now() - interval '1 day';

  -- Mark stale pending uploads (> 6 hours) as 'purging' so blob is deleted BEFORE row!
  update public.medical_files
  set upload_state = 'purging',
      purge_after = now()
  where upload_state = 'pending' and created_at < now() - interval '6 hours';
  get diagnostics v_stale_pending = row_count;

  update public.scheduled_job_runs
  set status = 'succeeded',
      finished_at = now(),
      summary = jsonb_build_object(
        'expired_sessions', v_expired_sessions,
        'stale_pending_marked_for_purge', v_stale_pending
      )
  where id = v_run_id;
exception when others then
  if v_run_id is not null then
    update public.scheduled_job_runs
    set status = 'failed', finished_at = now(), error_message = sqlerrm
    where id = v_run_id;
  end if;
  raise;
end;
$$;

revoke all on function public.cleanup_expired_auth_artifacts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_auth_artifacts() to service_role;

-- ---------------------------------------------------------------------------
-- 10. G1 / N3: Non-destructive review flags (DO NOT set next_run_at = now()!)
-- Preserves existing medicine schedules and prevents false immediate doses.
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists needs_time_review boolean not null default false;

alter table public.medicines
  add column if not exists needs_schedule_review boolean not null default false;

-- Flag any previously saved evening appointments/medicines for explicit user review
-- without altering their timestamps or creating artificial reminders.
update public.medicines
set needs_schedule_review = true
where status = 'active'
  and exists (
    select 1
    from unnest(times_of_day) as t
    where t >= '18:30'
  );

-- ---------------------------------------------------------------------------
-- 11. G2: Auto-schedule dispatch & nightly purge IF Vault secrets already exist
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from vault.decrypted_secrets where name = 'edge_function_url')
     and exists (select 1 from vault.decrypted_secrets where name = 'cron_dispatch_secret') then

    perform cron.unschedule(jobname)
    from cron.job
    where jobname in ('medinexora_dispatch_notifications', 'medinexora_daily_recycle_purge');

    perform cron.schedule(
      'medinexora_dispatch_notifications',
      '* * * * *',
      $cron$select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
        ),
        body := '{"mode":"dispatch"}'::jsonb
      );$cron$
    );

    perform cron.schedule(
      'medinexora_daily_recycle_purge',
      '30 20 * * *',
      $cron$select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'edge_function_url'),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_dispatch_secret')
        ),
        body := '{"mode":"purge"}'::jsonb
      );$cron$
    );
  end if;
exception when undefined_table or invalid_schema_name then
  -- Vault extension not provisioned in non-Supabase local test Postgres
  null;
end $$;
