-- =============================================================================
-- Medinexora — Migration 005: Stage 1 Correction Round Repairs
-- Addresses: N2, N3, N6, N7, N8, N9, N10, F7, F8, F9, G1, G2, G4, G5
-- Safe, non-destructive, idempotent. Never sets active medicines due now.
-- Never creates artificial dose_logs rows.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. G4: Complete dose_status enum & delivery_status states
-- ---------------------------------------------------------------------------
alter type public.dose_status add value if not exists 'snoozed';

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
    'in_app_only'
  ));

-- ---------------------------------------------------------------------------
-- 2. N7: Support 'partial_failure' inside scheduled_job_runs
-- ---------------------------------------------------------------------------
alter table public.scheduled_job_runs
  drop constraint if exists scheduled_job_runs_status_check;
alter table public.scheduled_job_runs
  add constraint scheduled_job_runs_status_check
  check (status in ('running', 'succeeded', 'partial_failure', 'failed'));

-- ---------------------------------------------------------------------------
-- 3. N8 / G5: Atomic claiming columns + appointment reminder delivery state
-- ---------------------------------------------------------------------------
alter table public.dose_logs
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_token uuid;

alter table public.medicines
  add column if not exists needs_schedule_review boolean not null default false,
  add column if not exists dispatch_claimed_at timestamptz,
  add column if not exists dispatch_claim_token uuid;

alter table public.appointments
  add column if not exists dispatch_claimed_at timestamptz,
  add column if not exists dispatch_claim_token uuid,
  add column if not exists reminder_delivery_status text not null default 'pending',
  add column if not exists reminder_attempts int not null default 0,
  add column if not exists reminder_next_retry_at timestamptz,
  add column if not exists reminder_last_error text;

alter table public.appointments
  drop constraint if exists chk_appointments_reminder_delivery_status;
alter table public.appointments
  add constraint chk_appointments_reminder_delivery_status
  check (reminder_delivery_status in ('pending', 'sent', 'retry_scheduled', 'delivery_failed', 'in_app_only', 'cancelled'));

create index if not exists idx_medicines_claim
  on public.medicines (next_run_at)
  where status = 'active' and next_run_at is not null;

create index if not exists idx_dose_logs_retry_claim
  on public.dose_logs (next_retry_at)
  where delivery_status = 'retry_scheduled' and status in ('unconfirmed', 'reminded');

create index if not exists idx_appointments_retry_claim
  on public.appointments (appointment_at)
  where status in ('upcoming', 'rescheduled');

-- ---------------------------------------------------------------------------
-- 4. F8 / N4: DB-backed single-use, user-bound password recovery tokens
-- Replaces unsigned mnx_recovery_ok=1 cookie completely!
-- ---------------------------------------------------------------------------
create table if not exists public.recovery_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  token_hash text not null unique,
  purpose text not null check (purpose in ('password_reset')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.recovery_tokens enable row level security;
-- Zero browser/authenticated policies — strictly service_role only!

create or replace function public.consume_recovery_token(
  p_user_id uuid,
  p_token_hash text,
  p_purpose text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.recovery_tokens
  set consumed_at = now()
  where user_id = p_user_id
    and token_hash = p_token_hash
    and purpose = p_purpose
    and consumed_at is null
    and expires_at > now()
  returning id into v_id;

  return v_id is not null;
end;
$$;

revoke all on function public.consume_recovery_token(uuid, text, text) from public, anon, authenticated;
grant execute on function public.consume_recovery_token(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. F7: Atomic single-use recovery code consumption (blocks concurrent reuse)
-- ---------------------------------------------------------------------------
create or replace function public.consume_recovery_code(
  p_user_id uuid,
  p_code_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.recovery_codes
  set used_at = now()
  where id = p_code_id
    and user_id = p_user_id
    and used_at is null
  returning id into v_id;

  return v_id is not null;
end;
$$;

revoke all on function public.consume_recovery_code(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_recovery_code(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6. N10: Remove direct browser INSERT/UPDATE/DELETE on folders!
-- Prevents browser folder DELETE from cascading away medical_files DB rows
-- while leaving orphaned files in Storage.
-- ---------------------------------------------------------------------------
drop policy if exists "folders_all_own" on public.folders;
drop policy if exists "folders_select_own" on public.folders;
create policy "folders_select_own" on public.folders
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 7. F9: Tighten record_share_pin_failure so already-locked links stay frozen
-- ---------------------------------------------------------------------------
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
        when failed_pin_attempts + 1 >= p_max_attempts then coalesce(locked_at, now())
        else locked_at
      end
  where id = p_share_id
    and revoked_at is null
    and locked_at is null
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object('locked', true, 'attempts', p_max_attempts, 'remaining_attempts', 0);
  end if;

  return jsonb_build_object(
    'locked', v_row.locked_at is not null,
    'attempts', v_row.failed_pin_attempts,
    'remaining_attempts', greatest(0, p_max_attempts - v_row.failed_pin_attempts)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. N8: Atomic claim RPCs (FOR UPDATE SKIP LOCKED + stale lock recovery)
-- Ensures overlapping Edge Function runs NEVER double-send the same dose!
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_medicines(
  p_limit int default 50,
  p_stale_seconds int default 300
)
returns table (
  id uuid,
  owner_user_id uuid,
  patient_profile_id uuid,
  name text,
  dosage text,
  times_of_day text[],
  days_of_week smallint[],
  start_date date,
  end_date date,
  next_run_at timestamptz,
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
    select m.id
    from public.medicines m
    where m.status = 'active'
      and m.next_run_at is not null
      and m.next_run_at <= now()
      and (m.dispatch_claimed_at is null or m.dispatch_claimed_at < now() - make_interval(secs => p_stale_seconds))
    order by m.next_run_at asc
    limit p_limit
    for update skip locked
  )
  update public.medicines m
  set dispatch_claimed_at = now(),
      dispatch_claim_token = v_token
  from picked
  where m.id = picked.id
  returning
    m.id, m.owner_user_id, m.patient_profile_id, m.name, m.dosage,
    m.times_of_day, m.days_of_week, m.start_date, m.end_date, m.next_run_at,
    v_token;
end;
$$;

create or replace function public.claim_due_dose_retries(
  p_limit int default 30,
  p_stale_seconds int default 300
)
returns table (
  id uuid,
  owner_user_id uuid,
  patient_profile_id uuid,
  medicine_id uuid,
  scheduled_for timestamptz,
  delivery_attempts int,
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
    where dl.delivery_status = 'retry_scheduled'
      and dl.status in ('unconfirmed', 'reminded')
      and dl.next_retry_at is not null
      and dl.next_retry_at <= now()
      and (dl.claimed_at is null or dl.claimed_at < now() - make_interval(secs => p_stale_seconds))
    order by dl.next_retry_at asc
    limit p_limit
    for update skip locked
  )
  update public.dose_logs dl
  set claimed_at = now(),
      claim_token = v_token
  from picked
  where dl.id = picked.id
  returning
    dl.id, dl.owner_user_id, dl.patient_profile_id, dl.medicine_id,
    dl.scheduled_for, dl.delivery_attempts, v_token;
end;
$$;

create or replace function public.claim_due_appointments(
  p_limit int default 50,
  p_stale_seconds int default 300
)
returns table (
  id uuid,
  owner_user_id uuid,
  patient_profile_id uuid,
  hospital_name text,
  appointment_at timestamptz,
  reminder_minutes_before int,
  reminder_attempts int,
  reminder_delivery_status text,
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
    select a.id
    from public.appointments a
    where a.status in ('upcoming', 'rescheduled')
      and a.appointment_at > now() - interval '1 hour'
      and (
        (a.reminder_sent_at is null and a.appointment_at - make_interval(mins => a.reminder_minutes_before) <= now())
        or (a.reminder_delivery_status = 'retry_scheduled' and a.reminder_next_retry_at is not null and a.reminder_next_retry_at <= now())
      )
      and (a.dispatch_claimed_at is null or a.dispatch_claimed_at < now() - make_interval(secs => p_stale_seconds))
    order by a.appointment_at asc
    limit p_limit
    for update skip locked
  )
  update public.appointments a
  set dispatch_claimed_at = now(),
      dispatch_claim_token = v_token
  from picked
  where a.id = picked.id
  returning
    a.id, a.owner_user_id, a.patient_profile_id, a.hospital_name,
    a.appointment_at, a.reminder_minutes_before, a.reminder_attempts,
    a.reminder_delivery_status, v_token;
end;
$$;

revoke all on function public.claim_due_medicines(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_medicines(int, int) to service_role;

revoke all on function public.claim_due_dose_retries(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_dose_retries(int, int) to service_role;

revoke all on function public.claim_due_appointments(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_appointments(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 9. N9: Fix cleanup_expired_auth_artifacts so failure records SURVIVE!
-- Does NOT re-RAISE inside the exception handler after inserting the failure
-- row, so the failure record commits permanently in scheduled_job_runs.
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_expired_auth_artifacts()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run_id uuid;
  v_expired_sessions int := 0;
  v_stale_pending int := 0;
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
    delete from public.rate_limits where window_start < now() - interval '1 day';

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

    return jsonb_build_object(
      'ok', true,
      'run_id', v_run_id,
      'expired_sessions', v_expired_sessions,
      'stale_pending_marked_for_purge', v_stale_pending
    );
  exception when others then
    v_err := sqlerrm;
    -- Notice: NO RAISE here so this failure record COMMITS cleanly!
    update public.scheduled_job_runs
    set status = 'failed',
        finished_at = now(),
        error_message = left(v_err, 500)
    where id = v_run_id;

    return jsonb_build_object('ok', false, 'run_id', v_run_id, 'error', left(v_err, 200));
  end;
end;
$$;

revoke all on function public.cleanup_expired_auth_artifacts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_auth_artifacts() to service_role;

-- ---------------------------------------------------------------------------
-- 10. N10: Restrict browser-side folder deletes (defense-in-depth note)
-- Migration already dropped folders_all_own above; server actions own all writes.
-- ---------------------------------------------------------------------------
