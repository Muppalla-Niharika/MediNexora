-- =============================================================================
-- Medinexora — Migration 007: Stage 1 Last Fixes (Forward-Only, Idempotent)
-- Single transaction, safe to run twice. Does NOT modify migrations 001-006.
-- Addresses: L5 (last_sent_at follow-up timing + bounded retries),
--            L6 (safe retry helper for failed storage deletions),
--            L14 (fast lookup index protecting active files during purge).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. L5: Track exact acceptance timestamp (`last_sent_at`) and follow-up retries
-- Older rows without `last_sent_at` stay NULL and NEVER trigger a follow-up burst.
-- ---------------------------------------------------------------------------
alter table public.dose_logs
  add column if not exists last_sent_at timestamptz,
  add column if not exists followup_attempts int not null default 0,
  add column if not exists followup_next_retry_at timestamptz;

alter table public.dose_logs
  drop constraint if exists chk_dose_logs_followup_attempts_nonneg;
alter table public.dose_logs
  add constraint chk_dose_logs_followup_attempts_nonneg
  check (followup_attempts >= 0);

drop index if exists public.idx_dose_logs_followup_claim;
create index idx_dose_logs_followup_claim
  on public.dose_logs (last_sent_at)
  where last_sent_at is not null
    and followup_sent_at is null
    and responded_at is null
    and status in ('unconfirmed', 'reminded');

-- Keeps the exact same RETURNS TABLE signature as migration 006 (zero 42P13 risk).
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
    where dl.last_sent_at is not null
      and dl.status in ('unconfirmed', 'reminded')
      and dl.responded_at is null
      and dl.followup_sent_at is null
      and dl.followup_attempts < 3
      and dl.scheduled_for >= now() - interval '4 hours'
      and (
        (dl.followup_next_retry_at is null and dl.delivery_status = 'sent' and dl.last_sent_at <= now() - interval '30 minutes')
        or (dl.followup_next_retry_at is not null and dl.followup_next_retry_at <= now())
      )
      and (dl.claimed_at is null or dl.claimed_at < now() - make_interval(secs => p_stale_seconds))
    order by dl.last_sent_at asc, dl.id asc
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

revoke all on function public.claim_due_dose_followups(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_dose_followups(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 2. L6: Safe operator RPC to re-queue failed storage deletions for retry
-- Never deletes queue rows blindly; keeps history until storage confirms removal.
-- ---------------------------------------------------------------------------
create or replace function public.requeue_failed_storage_deletions(p_max_age_days int default 30)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int := 0;
begin
  update public.storage_deletion_queue
  set status = 'pending',
      attempts = 0,
      last_error = null,
      claimed_at = null,
      claim_token = null,
      next_attempt_at = now()
  where status = 'failed'
    and created_at >= now() - make_interval(days => greatest(1, p_max_age_days));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.requeue_failed_storage_deletions(int) from public, anon, authenticated;
grant execute on function public.requeue_failed_storage_deletions(int) to service_role;

-- ---------------------------------------------------------------------------
-- 3. L14: Fast lookup index for checking active medical_files during purge
-- ---------------------------------------------------------------------------
create index if not exists idx_medical_files_bucket_key
  on public.medical_files (storage_bucket, storage_key);

commit;
