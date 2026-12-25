-- =============================================================================
-- Medinexora — Migration 006: Stage 1 Final Corrections (Forward-Only, Idempotent)
-- Runs cleanly in a single transaction and is safe to execute twice.
-- Addresses: R4, R7, A2, A3, F1-F3, F6-F9, G1, G4, G5, G8, N2-N4, N8-N11
-- Never alters saved appointment_at values. Never creates dose_logs rows.
-- Only repairs medicines.next_run_at once, logging every old value first.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Re-assert final schema constraints (protects against re-running 004)
-- ---------------------------------------------------------------------------
alter table public.dose_logs
  add column if not exists followup_sent_at timestamptz,
  add column if not exists attempt_history jsonb not null default '[]'::jsonb;

alter table public.dose_logs
  drop constraint if exists chk_dose_logs_delivery_status;
alter table public.dose_logs
  add constraint chk_dose_logs_delivery_status
  check (delivery_status in (
    'pending',
    'sent',
    'delivered',
    'failed',
    'delivery_failed',
    'retry_scheduled',
    'cancelled',
    'in_app_only',
    'outage_missed'
  ));

alter table public.scheduled_job_runs
  drop constraint if exists scheduled_job_runs_status_check;
alter table public.scheduled_job_runs
  add constraint scheduled_job_runs_status_check
  check (status in ('running', 'succeeded', 'partial_failure', 'failed'));

alter table public.appointments
  add column if not exists needs_time_review boolean not null default false;

alter table public.medicines
  add column if not exists needs_schedule_review boolean not null default false;

create index if not exists idx_dose_logs_followup_claim
  on public.dose_logs (created_at)
  where delivery_status = 'sent' and followup_sent_at is null and responded_at is null;

-- ---------------------------------------------------------------------------
-- 2. New server-only tables for Sections 2.3, 3.1, and 5
-- ---------------------------------------------------------------------------
create table if not exists public.migration_repair_runs (
  repair_key text primary key,
  executed_at timestamptz not null default now(),
  summary jsonb not null default '{}'::jsonb
);

create table if not exists public.medicine_schedule_repairs (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid references public.medicines(id) on delete set null,
  old_next_run_at timestamptz,
  new_next_run_at timestamptz,
  reason text not null,
  timezone_used text not null,
  repaired_at timestamptz not null default now()
);

create table if not exists public.recovery_operations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  token_hash text not null unique,
  purpose text not null check (purpose in ('lost_phone_recovery', 'mfa_replace')),
  password_change_requested boolean not null default false,
  password_changed_at timestamptz,
  factors_removed_at timestamptz,
  sessions_revoked_at timestamptz,
  completed_at timestamptz,
  last_error text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_recovery_operations_user
  on public.recovery_operations (user_id, created_at desc);

create table if not exists public.storage_deletion_queue (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  storage_key text not null,
  source text not null default 'medical_files_delete',
  attempts int not null default 0 check (attempts >= 0),
  max_attempts int not null default 10 check (max_attempts >= 1),
  status text not null default 'pending' check (status in ('pending', 'processing', 'succeeded', 'failed')),
  last_error text,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  claim_token uuid,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bucket, storage_key)
);

create index if not exists idx_storage_deletion_queue_due
  on public.storage_deletion_queue (next_attempt_at, id)
  where status in ('pending', 'processing');

-- ---------------------------------------------------------------------------
-- 3. R7 / F1-F3 / F6 / N10 / A2: Restate final RLS & revoke browser writes
-- Drops every legacy browser write policy by name so re-running 002/004 is
-- fully repaired by running 006.
-- ---------------------------------------------------------------------------
alter table public.system_settings enable row level security;
alter table public.accounts enable row level security;
alter table public.patient_profiles enable row level security;
alter table public.emergency_contacts enable row level security;
alter table public.allergies enable row level security;
alter table public.folders enable row level security;
alter table public.medical_files enable row level security;
alter table public.medicines enable row level security;
alter table public.dose_logs enable row level security;
alter table public.appointments enable row level security;
alter table public.device_sessions enable row level security;
alter table public.pending_device_swaps enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.in_app_notifications enable row level security;
alter table public.share_links enable row level security;
alter table public.recovery_codes enable row level security;
alter table public.recovery_tokens enable row level security;
alter table public.recovery_operations enable row level security;
alter table public.audit_logs enable row level security;
alter table public.rate_limits enable row level security;
alter table public.deletion_tombstones enable row level security;
alter table public.scheduled_job_runs enable row level security;
alter table public.migration_repair_runs enable row level security;
alter table public.medicine_schedule_repairs enable row level security;
alter table public.storage_deletion_queue enable row level security;

-- Drop EVERY legacy browser write policy by exact name
drop policy if exists "accounts_update_own" on public.accounts;
drop policy if exists "patient_profiles_all_own" on public.patient_profiles;
drop policy if exists "emergency_contacts_all_own" on public.emergency_contacts;
drop policy if exists "allergies_all_own" on public.allergies;
drop policy if exists "folders_all_own" on public.folders;
drop policy if exists "medical_files_all_own" on public.medical_files;
drop policy if exists "medicines_all_own" on public.medicines;
drop policy if exists "dose_logs_all_own" on public.dose_logs;
drop policy if exists "appointments_all_own" on public.appointments;
drop policy if exists "device_sessions_update_own" on public.device_sessions;
drop policy if exists "push_subscriptions_all_own" on public.push_subscriptions;
drop policy if exists "notification_preferences_all_own" on public.notification_preferences;
drop policy if exists "in_app_notifications_all_own" on public.in_app_notifications;
drop policy if exists "share_links_all_own" on public.share_links;

-- Drop any direct browser storage policies on medical-records bucket
drop policy if exists "medical_records_select_own" on storage.objects;
drop policy if exists "medical_records_insert_own" on storage.objects;
drop policy if exists "medical_records_update_own" on storage.objects;
drop policy if exists "medical_records_delete_own" on storage.objects;

-- Enforce private bucket metadata
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'medical-records',
  'medical-records',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

-- Recreate strict read-only SELECT policies for authenticated users with active device session
drop policy if exists "system_settings_read_auth" on public.system_settings;
create policy "system_settings_read_auth" on public.system_settings
  for select to authenticated using (true);

drop policy if exists "accounts_select_own" on public.accounts;
create policy "accounts_select_own" on public.accounts
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "patient_profiles_select_own" on public.patient_profiles;
create policy "patient_profiles_select_own" on public.patient_profiles
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "emergency_contacts_select_own" on public.emergency_contacts;
create policy "emergency_contacts_select_own" on public.emergency_contacts
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "allergies_select_own" on public.allergies;
create policy "allergies_select_own" on public.allergies
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "folders_select_own" on public.folders;
create policy "folders_select_own" on public.folders
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "medical_files_select_own" on public.medical_files;
create policy "medical_files_select_own" on public.medical_files
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "medicines_select_own" on public.medicines;
create policy "medicines_select_own" on public.medicines
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "dose_logs_select_own" on public.dose_logs;
create policy "dose_logs_select_own" on public.dose_logs
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "appointments_select_own" on public.appointments;
create policy "appointments_select_own" on public.appointments
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "device_sessions_select_own" on public.device_sessions;
create policy "device_sessions_select_own" on public.device_sessions
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "notification_preferences_select_own" on public.notification_preferences;
create policy "notification_preferences_select_own" on public.notification_preferences
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "in_app_notifications_select_own" on public.in_app_notifications;
create policy "in_app_notifications_select_own" on public.in_app_notifications
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "share_links_select_own" on public.share_links;
create policy "share_links_select_own" on public.share_links
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "recovery_codes_select_own" on public.recovery_codes;
create policy "recovery_codes_select_own" on public.recovery_codes
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "audit_logs_select_own" on public.audit_logs;
create policy "audit_logs_select_own" on public.audit_logs
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "scheduled_job_runs_read_auth" on public.scheduled_job_runs;
create policy "scheduled_job_runs_read_auth" on public.scheduled_job_runs
  for select to authenticated
  using (public.is_active_device_session());

-- Zero write grants for browser roles on ANY public table (defense in depth)
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
revoke select on public.pending_device_swaps, public.rate_limits, public.deletion_tombstones,
  public.recovery_tokens, public.recovery_operations, public.migration_repair_runs,
  public.medicine_schedule_repairs, public.storage_deletion_queue from authenticated;

grant select on public.system_settings, public.accounts, public.patient_profiles,
  public.emergency_contacts, public.allergies, public.folders, public.medical_files,
  public.medicines, public.dose_logs, public.appointments, public.device_sessions,
  public.push_subscriptions, public.notification_preferences, public.in_app_notifications,
  public.share_links, public.recovery_codes, public.audit_logs, public.scheduled_job_runs
  to authenticated;

grant all on all tables in schema public to service_role;

-- Re-assert storage key CHECK constraint (F1)
alter table public.medical_files
  drop constraint if exists chk_medical_files_storage_key_valid;
alter table public.medical_files
  add constraint chk_medical_files_storage_key_valid
  check (public.is_valid_storage_key(owner_user_id, patient_profile_id, storage_key));

-- ---------------------------------------------------------------------------
-- 4. Section 5: Storage deletion queue trigger & atomic claim RPC
-- Any delete of a medical_files row (folder, profile, account, purge) queues
-- the underlying blob for guaranteed deletion with retries.
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_storage_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.storage_deletion_queue (bucket, storage_key, source, status, attempts, next_attempt_at)
  values (old.storage_bucket, old.storage_key, 'medical_files_delete', 'pending', 0, now())
  on conflict (bucket, storage_key) do update
  set status = 'pending',
      attempts = 0,
      last_error = null,
      completed_at = null,
      claimed_at = null,
      claim_token = null,
      next_attempt_at = now();
  return old;
end;
$$;

drop trigger if exists trg_medical_files_enqueue_storage_delete on public.medical_files;
create trigger trg_medical_files_enqueue_storage_delete
  after delete on public.medical_files
  for each row execute function public.enqueue_storage_deletion();

create or replace function public.claim_storage_deletions(
  p_limit int default 50,
  p_stale_seconds int default 300
)
returns table (
  id uuid,
  bucket text,
  storage_key text,
  attempts int,
  max_attempts int,
  claim_token uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  return query
  with picked as (
    select q.id
    from public.storage_deletion_queue q
    where (
      q.status = 'pending'
      or (q.status = 'processing' and q.claimed_at < now() - make_interval(secs => p_stale_seconds))
    )
      and q.next_attempt_at <= now()
      and q.attempts < q.max_attempts
    order by q.next_attempt_at asc, q.id asc
    limit p_limit
    for update skip locked
  )
  update public.storage_deletion_queue q
  set status = 'processing',
      attempts = q.attempts + 1,
      claimed_at = now(),
      claim_token = v_token
  from picked
  where q.id = picked.id
  returning q.id, q.bucket, q.storage_key, q.attempts, q.max_attempts, v_token;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Section 3.1: Atomic resumable lost-phone recovery RPC
-- Verifies and consumes recovery_token (if provided) + recovery_code together
-- in one transaction before creating a 15-minute recovery_operations row.
-- ---------------------------------------------------------------------------
create or replace function public.start_recovery_operation(
  p_user_id uuid,
  p_recovery_token_hash text,
  p_recovery_code_id uuid,
  p_operation_token_hash text,
  p_purpose text,
  p_password_change_requested boolean,
  p_ttl_seconds int default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token_id uuid;
  v_code_id uuid;
  v_op_id uuid;
  v_remaining int;
begin
  if p_purpose not in ('lost_phone_recovery', 'mfa_replace') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_purpose');
  end if;

  -- Lock & verify recovery token first when email-link proof is used
  if p_recovery_token_hash is not null then
    select id into v_token_id
    from public.recovery_tokens
    where user_id = p_user_id
      and token_hash = p_recovery_token_hash
      and purpose = 'password_reset'
      and consumed_at is null
      and expires_at > now()
    for update;

    if v_token_id is null then
      return jsonb_build_object('ok', false, 'reason', 'invalid_recovery_token');
    end if;
  end if;

  -- Lock & verify recovery code atomically
  select id into v_code_id
  from public.recovery_codes
  where id = p_recovery_code_id
    and user_id = p_user_id
    and used_at is null
  for update;

  if v_code_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_recovery_code');
  end if;

  -- Consume both proofs only AFTER both passed verification
  if v_token_id is not null then
    update public.recovery_tokens
    set consumed_at = now()
    where id = v_token_id;
  end if;

  update public.recovery_codes
  set used_at = now()
  where id = v_code_id;

  insert into public.recovery_operations (
    user_id,
    token_hash,
    purpose,
    password_change_requested,
    expires_at
  )
  values (
    p_user_id,
    p_operation_token_hash,
    p_purpose,
    p_password_change_requested,
    now() + make_interval(secs => greatest(60, least(3600, p_ttl_seconds)))
  )
  returning id into v_op_id;

  select count(*) into v_remaining
  from public.recovery_codes
  where user_id = p_user_id
    and used_at is null;

  return jsonb_build_object(
    'ok', true,
    'operation_id', v_op_id,
    'remaining_codes', v_remaining
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Section 3.2 (F9): Reserve share PIN attempt BEFORE verifying PIN
-- Guarantees simultaneous guesses can never exceed p_max_attempts (5).
-- ---------------------------------------------------------------------------
create or replace function public.reserve_share_pin_attempt(
  p_share_id uuid,
  p_max_attempts int default 5
)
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
        when failed_pin_attempts + 1 >= p_max_attempts then coalesce(locked_at, now())
        else locked_at
      end
  where id = p_share_id
    and revoked_at is null
    and locked_at is null
    and expires_at > now()
    and failed_pin_attempts < p_max_attempts
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object('allowed', false, 'locked', true, 'remaining_attempts', 0);
  end if;

  return jsonb_build_object(
    'allowed', true,
    'attempt_number', v_row.failed_pin_attempts,
    'locked', v_row.locked_at is not null,
    'remaining_attempts', greatest(0, p_max_attempts - v_row.failed_pin_attempts)
  );
end;
$$;

create or replace function public.reset_share_pin_attempts(p_share_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.share_links
  set failed_pin_attempts = 0,
      locked_at = null
  where id = p_share_id
    and revoked_at is null
    and expires_at > now();
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Section 4.2: Atomic claim RPC for 30-min unanswered dose follow-ups
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_dose_followups(
  p_limit int default 30,
  p_stale_seconds int default 300
)
returns table (
  id uuid,
  owner_user_id uuid,
  patient_profile_id uuid,
  medicine_id uuid,
  scheduled_for timestamptz,
  claim_token uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  return query
  with picked as (
    select dl.id
    from public.dose_logs dl
    where dl.delivery_status = 'sent'
      and dl.status in ('unconfirmed', 'reminded')
      and dl.responded_at is null
      and dl.followup_sent_at is null
      and dl.created_at <= now() - interval '30 minutes'
      and dl.scheduled_for >= now() - interval '4 hours'
      and (dl.claimed_at is null or dl.claimed_at < now() - make_interval(secs => p_stale_seconds))
    order by dl.scheduled_for asc
    limit p_limit
    for update skip locked
  )
  update public.dose_logs dl
  set claimed_at = now(),
      claim_token = v_token
  from picked
  where dl.id = picked.id
  returning dl.id, dl.owner_user_id, dl.patient_profile_id, dl.medicine_id, dl.scheduled_for, v_token;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. N11: Update cleanup_expired_auth_artifacts (keeps returns void!)
-- Adds scheduled_job_runs retention: succeeded > 7d, failed/partial > 90d,
-- expired recovery_operations, and completed storage_deletion_queue > 30d.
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
  v_deleted_ok_runs int := 0;
  v_deleted_err_runs int := 0;
  v_err text;
begin
  insert into public.scheduled_job_runs (job_name, status)
  values ('hourly_cleanup', 'running')
  returning id into v_run_id;

  begin
    update public.device_sessions
    set revoked_at = now(), revoke_reason = 'idle_expired_30d'
    where revoked_at is null and expires_at <= now();
    get diagnostics v_expired_sessions = row_count;

    update public.push_subscriptions ps
    set is_active = false
    from public.device_sessions ds
    where ps.device_session_id = ds.id
      and ds.revoked_at is not null
      and ps.is_active = true;

    delete from public.pending_device_swaps where expires_at < now() - interval '1 hour';
    delete from public.recovery_tokens where expires_at < now() - interval '1 hour';
    delete from public.recovery_operations where expires_at < now() - interval '1 day';
    delete from public.rate_limits where window_start < now() - interval '1 day';
    delete from public.storage_deletion_queue
      where status = 'succeeded' and completed_at < now() - interval '30 days';

    -- N11: Retain succeeded job history 7 days; failed / partial_failure 90 days
    delete from public.scheduled_job_runs
      where status = 'succeeded' and started_at < now() - interval '7 days';
    get diagnostics v_deleted_ok_runs = row_count;

    delete from public.scheduled_job_runs
      where status in ('failed', 'partial_failure') and started_at < now() - interval '90 days';
    get diagnostics v_deleted_err_runs = row_count;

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
          'stale_pending_marked_for_purge', v_stale_pending,
          'pruned_succeeded_runs', v_deleted_ok_runs,
          'pruned_failed_runs', v_deleted_err_runs
        )
    where id = v_run_id;

    return;
  exception when others then
    v_err := sqlerrm;
    update public.scheduled_job_runs
    set status = 'failed',
        finished_at = now(),
        error_message = left(v_err, 500)
    where id = v_run_id;
    return;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. A3: Lock down ALL security definer & trigger functions strictly
-- ---------------------------------------------------------------------------
revoke all on function public.recalculate_account_storage(uuid) from public, anon, authenticated;
grant execute on function public.recalculate_account_storage(uuid) to service_role;

revoke all on function public.is_active_device_session() from public, anon;
grant execute on function public.is_active_device_session() to authenticated, service_role;

revoke all on function public.trg_sync_storage_usage() from public, anon, authenticated;
revoke all on function public.enqueue_storage_deletion() from public, anon, authenticated;
revoke all on function public.handle_updated_at() from public, anon, authenticated;
revoke all on function public.enforce_profile_ownership() from public, anon, authenticated;
revoke all on function public.enforce_folder_hierarchy() from public, anon, authenticated;
revoke all on function public.enforce_file_folder_ownership() from public, anon, authenticated;
revoke all on function public.enforce_dose_log_medicine_ownership() from public, anon, authenticated;
revoke all on function public.enforce_optional_folder_ownership() from public, anon, authenticated;

revoke all on function public.register_device_session(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_device_session(uuid, text, text, text, text, text) to service_role;

revoke all on function public.swap_device_session(text, uuid) from public, anon, authenticated;
grant execute on function public.swap_device_session(text, uuid) to service_role;

revoke all on function public.check_upload_quota(uuid, bigint) from public, anon, authenticated;
grant execute on function public.check_upload_quota(uuid, bigint) to service_role;

revoke all on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;

revoke all on function public.cleanup_expired_auth_artifacts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_auth_artifacts() to service_role;

revoke all on function public.record_share_view(uuid) from public, anon, authenticated;
grant execute on function public.record_share_view(uuid) to service_role;

revoke all on function public.record_share_pin_failure(uuid, int) from public, anon, authenticated;
grant execute on function public.record_share_pin_failure(uuid, int) to service_role;

revoke all on function public.reserve_share_pin_attempt(uuid, int) from public, anon, authenticated;
grant execute on function public.reserve_share_pin_attempt(uuid, int) to service_role;

revoke all on function public.reset_share_pin_attempts(uuid) from public, anon, authenticated;
grant execute on function public.reset_share_pin_attempts(uuid) to service_role;

revoke all on function public.consume_recovery_token(uuid, text, text) from public, anon, authenticated;
grant execute on function public.consume_recovery_token(uuid, text, text) to service_role;

revoke all on function public.consume_recovery_code(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_recovery_code(uuid, uuid) to service_role;

revoke all on function public.start_recovery_operation(uuid, text, uuid, text, text, boolean, int) from public, anon, authenticated;
grant execute on function public.start_recovery_operation(uuid, text, uuid, text, text, boolean, int) to service_role;

revoke all on function public.claim_due_medicines(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_medicines(int, int) to service_role;

revoke all on function public.claim_due_dose_retries(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_dose_retries(int, int) to service_role;

revoke all on function public.claim_due_dose_followups(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_dose_followups(int, int) to service_role;

revoke all on function public.claim_due_appointments(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_appointments(int, int) to service_role;

revoke all on function public.claim_storage_deletions(int, int) from public, anon, authenticated;
grant execute on function public.claim_storage_deletions(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 10. Section 2.3 (R4): One-time logged repair of medicines.next_run_at
-- Uses account timezone. Leaves real due/past slots and exact next slots alone.
-- Logs every change to medicine_schedule_repairs BEFORE updating.
-- Never creates dose_logs rows and never sets next_run_at = now().
-- ---------------------------------------------------------------------------
do $$
declare
  v_repair_key constant text := 'stage1_final_repair_medicines_v1';
  v_med record;
  v_tz text;
  v_today date;
  v_day_offset int;
  v_cand_date date;
  v_dow int;
  v_time_str text;
  v_cand_ts timestamptz;
  v_next_ts timestamptz;
  v_is_real_due_slot boolean;
  v_repaired int := 0;
  v_kept int := 0;
  v_old_local_date date;
  v_old_local_time text;
  v_old_dow int;
begin
  if exists (select 1 from public.migration_repair_runs where repair_key = v_repair_key) then
    return;
  end if;

  for v_med in
    select m.id, m.times_of_day, m.days_of_week, m.start_date, m.end_date, m.next_run_at,
           a.timezone as account_timezone
    from public.medicines m
    join public.accounts a on a.user_id = m.owner_user_id
    where m.status = 'active'
  loop
    if exists (select 1 from pg_timezone_names where name = v_med.account_timezone) then
      v_tz := v_med.account_timezone;
    else
      v_tz := 'Asia/Kolkata';
    end if;

    v_today := (now() AT TIME ZONE v_tz)::date;
    v_next_ts := null;

    -- Compute exact next upcoming slot (> now()) across start_date..end_date within 14 days
    for v_day_offset in 0..14 loop
      v_cand_date := v_today + v_day_offset;
      if v_cand_date < v_med.start_date then
        continue;
      end if;
      if v_med.end_date is not null and v_cand_date > v_med.end_date then
        exit;
      end if;
      v_dow := extract(dow from v_cand_date)::int;
      if not (v_dow::smallint = any(v_med.days_of_week)) then
        continue;
      end if;

      for v_time_str in
        select distinct t
        from unnest(v_med.times_of_day) as t
        where t ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        order by t asc
      loop
        v_cand_ts := (v_cand_date + v_time_str::time) AT TIME ZONE v_tz;
        if v_cand_ts > now() then
          v_next_ts := v_cand_ts;
          exit;
        end if;
      end loop;

      exit when v_next_ts is not null;
    end loop;

    -- Check if existing next_run_at is already exact next slot OR a real past/due slot
    v_is_real_due_slot := false;
    if v_med.next_run_at is not null and v_med.next_run_at <= now() then
      v_old_local_date := (v_med.next_run_at AT TIME ZONE v_tz)::date;
      v_old_local_time := to_char(v_med.next_run_at AT TIME ZONE v_tz, 'HH24:MI');
      v_old_dow := extract(dow from v_old_local_date)::int;
      if v_old_local_date >= v_med.start_date
         and (v_med.end_date is null or v_old_local_date <= v_med.end_date)
         and (v_old_dow::smallint = any(v_med.days_of_week))
         and (v_old_local_time = any(v_med.times_of_day))
         and date_trunc('minute', v_med.next_run_at) = v_med.next_run_at then
        v_is_real_due_slot := true;
      end if;
    end if;

    if (v_med.next_run_at is not distinct from v_next_ts) or v_is_real_due_slot then
      v_kept := v_kept + 1;
    else
      insert into public.medicine_schedule_repairs (
        medicine_id, old_next_run_at, new_next_run_at, reason, timezone_used
      )
      values (
        v_med.id,
        v_med.next_run_at,
        v_next_ts,
        case
          when v_med.next_run_at is null then 'missing_next_run_at'
          when v_med.next_run_at <= now() then 'invalid_or_overwritten_due_timestamp'
          else 'misaligned_future_slot_recomputed'
        end,
        v_tz
      );

      update public.medicines
      set next_run_at = v_next_ts,
          needs_schedule_review = true
      where id = v_med.id;

      v_repaired := v_repaired + 1;
    end if;
  end loop;

  insert into public.migration_repair_runs (repair_key, summary)
  values (
    v_repair_key,
    jsonb_build_object('repaired_count', v_repaired, 'kept_count', v_kept)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 11. Section 2.3 (G1): One-time flag of pre-fix evening appointments
-- Never changes appointment_at. Guarded so a second run flags nothing new.
-- ---------------------------------------------------------------------------
do $$
declare
  v_repair_key constant text := 'stage1_final_flag_appointments_v1';
  v_flagged int := 0;
begin
  if exists (select 1 from public.migration_repair_runs where repair_key = v_repair_key) then
    return;
  end if;

  update public.appointments ap
  set needs_time_review = true
  from public.accounts a
  where a.user_id = ap.owner_user_id
    and ap.status in ('upcoming', 'rescheduled')
    and ap.appointment_at > now()
    and (
      with tz_calc as (
        select
          case
            when exists (select 1 from pg_timezone_names where name = a.timezone)
              then a.timezone
            else 'Asia/Kolkata'
          end as tz
      ),
      offsets as (
        select
          (ap.appointment_at AT TIME ZONE tz_calc.tz)::time as local_time,
          extract(epoch from ((ap.appointment_at AT TIME ZONE tz_calc.tz) - (ap.appointment_at AT TIME ZONE 'UTC'))) / 60.0 as offset_min
        from tz_calc
      )
      select
        (offsets.offset_min > 0 and extract(epoch from offsets.local_time) / 60.0 >= (1440 - offsets.offset_min))
        or (offsets.offset_min < 0 and extract(epoch from offsets.local_time) / 60.0 < abs(offsets.offset_min))
      from offsets
    );
  get diagnostics v_flagged = row_count;

  insert into public.migration_repair_runs (repair_key, summary)
  values (
    v_repair_key,
    jsonb_build_object('flagged_appointments', v_flagged)
  );
end $$;

commit;
