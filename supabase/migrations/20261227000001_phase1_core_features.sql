-- =============================================================================
-- MediNexora Migration 008 — Phase 1 Core Missing Features (Forward-Only)
--
-- Covers:
--   1. Consent-based caregiver grants & revocation (public.caregiver_grants)
--   2. Honest caregiver escalation tracking (public.caregiver_escalation_events)
--   3. Medicine tablet/unit quantity tracking & refill alerts (medicines columns)
--   4. Real dose snooze state (dose_logs columns)
--   5. Private 250-word appointment experience notes (appointments columns)
--
-- Safety guarantees:
--   - Forward-only, idempotent (safe to re-run), single transaction.
--   - Does NOT touch or overwrite existing patient records or frozen 001-007.
--   - Browser roles (anon/authenticated) have ZERO write grants on new tables.
--   - RLS enforced on all new tables using is_active_device_session().
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Medicines: quantity tracking & refill alert settings
-- ---------------------------------------------------------------------------
alter table public.medicines
  add column if not exists quantity_remaining numeric(10,2),
  add column if not exists quantity_unit text not null default 'tablets',
  add column if not exists dose_quantity numeric(10,2) not null default 1,
  add column if not exists refill_threshold numeric(10,2),
  add column if not exists refill_threshold_days int not null default 5,
  add column if not exists last_refill_alert_at timestamptz;

alter table public.medicines
  drop constraint if exists chk_medicines_quantity_remaining_nonneg;
alter table public.medicines
  add constraint chk_medicines_quantity_remaining_nonneg
  check (quantity_remaining is null or quantity_remaining >= 0);

alter table public.medicines
  drop constraint if exists chk_medicines_quantity_unit_valid;
alter table public.medicines
  add constraint chk_medicines_quantity_unit_valid
  check (quantity_unit in ('tablets', 'capsules', 'ml', 'drops', 'doses'));

alter table public.medicines
  drop constraint if exists chk_medicines_dose_quantity_pos;
alter table public.medicines
  add constraint chk_medicines_dose_quantity_pos
  check (dose_quantity > 0 and dose_quantity <= 500);

alter table public.medicines
  drop constraint if exists chk_medicines_refill_threshold_nonneg;
alter table public.medicines
  add constraint chk_medicines_refill_threshold_nonneg
  check (refill_threshold is null or refill_threshold >= 0);

alter table public.medicines
  drop constraint if exists chk_medicines_refill_days_range;
alter table public.medicines
  add constraint chk_medicines_refill_days_range
  check (refill_threshold_days between 1 and 60);

-- ---------------------------------------------------------------------------
-- 2. Dose logs: real snooze support
-- ---------------------------------------------------------------------------
alter table public.dose_logs
  add column if not exists snoozed_until timestamptz,
  add column if not exists snooze_count int not null default 0;

alter table public.dose_logs
  drop constraint if exists chk_dose_logs_snooze_count_range;
alter table public.dose_logs
  add constraint chk_dose_logs_snooze_count_range
  check (snooze_count between 0 and 10);

-- ---------------------------------------------------------------------------
-- 3. Appointments: private 250-word experience notes + optional summary share
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists experience_notes text,
  add column if not exists experience_notes_shareable boolean not null default false;

alter table public.appointments
  drop constraint if exists chk_appointments_experience_notes_len;
alter table public.appointments
  add constraint chk_appointments_experience_notes_len
  check (experience_notes is null or char_length(experience_notes) <= 2500);

-- ---------------------------------------------------------------------------
-- 4. Consent-based caregiver grants (per patient profile)
-- ---------------------------------------------------------------------------
create table if not exists public.caregiver_grants (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  caregiver_name text not null check (char_length(trim(caregiver_name)) between 1 and 120),
  caregiver_email text check (caregiver_email is null or char_length(trim(caregiver_email)) between 3 and 160),
  caregiver_phone text check (caregiver_phone is null or char_length(trim(caregiver_phone)) between 7 and 20),
  relationship text not null check (char_length(trim(relationship)) between 1 and 60),
  can_receive_missed_dose_alerts boolean not null default true,
  can_receive_refill_alerts boolean not null default false,
  can_view_emergency_summary boolean not null default false,
  escalation_delay_minutes int not null default 60 check (escalation_delay_minutes between 15 and 720),
  consent_confirmed_at timestamptz not null,
  consent_note text check (consent_note is null or char_length(consent_note) <= 500),
  status text not null default 'active' check (status in ('active', 'revoked')),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_caregiver_contact_present check (
    caregiver_email is not null or caregiver_phone is not null
  ),
  constraint chk_caregiver_revoked_consistent check (
    (status = 'active' and revoked_at is null) or
    (status = 'revoked' and revoked_at is not null)
  )
);

create index if not exists idx_caregiver_grants_profile
  on public.caregiver_grants (owner_user_id, patient_profile_id, status);

drop trigger if exists trg_caregiver_grants_owner on public.caregiver_grants;
create trigger trg_caregiver_grants_owner
  before insert or update on public.caregiver_grants
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_caregiver_grants_updated_at on public.caregiver_grants;
create trigger trg_caregiver_grants_updated_at
  before update on public.caregiver_grants
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Honest caregiver escalation delivery tracking
-- ---------------------------------------------------------------------------
create table if not exists public.caregiver_escalation_events (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  caregiver_grant_id uuid not null references public.caregiver_grants(id) on delete cascade,
  medicine_id uuid references public.medicines(id) on delete cascade,
  dose_log_id uuid references public.dose_logs(id) on delete cascade,
  event_type text not null check (event_type in ('missed_dose', 'refill_alert')),
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'cancelled')),
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  scheduled_for timestamptz,
  escalated_at timestamptz not null default now(),
  delivery_note text check (delivery_note is null or char_length(delivery_note) <= 400),
  created_at timestamptz not null default now()
);

create unique index if not exists idx_caregiver_escalation_dose_unique
  on public.caregiver_escalation_events (caregiver_grant_id, dose_log_id)
  where dose_log_id is not null;

create index if not exists idx_caregiver_escalation_profile
  on public.caregiver_escalation_events (owner_user_id, patient_profile_id, created_at desc);

drop trigger if exists trg_caregiver_escalations_owner on public.caregiver_escalation_events;
create trigger trg_caregiver_escalations_owner
  before insert or update on public.caregiver_escalation_events
  for each row execute function public.enforce_profile_ownership();

-- ---------------------------------------------------------------------------
-- 6. RLS & least-privilege grants (matching frozen migration 006 model)
-- ---------------------------------------------------------------------------
alter table public.caregiver_grants enable row level security;
alter table public.caregiver_escalation_events enable row level security;

drop policy if exists "caregiver_grants_select_own" on public.caregiver_grants;
create policy "caregiver_grants_select_own" on public.caregiver_grants
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "caregiver_escalations_select_own" on public.caregiver_escalation_events;
create policy "caregiver_escalations_select_own" on public.caregiver_escalation_events
  for select to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session());

revoke all on public.caregiver_grants from anon, authenticated;
revoke all on public.caregiver_escalation_events from anon, authenticated;

grant select on public.caregiver_grants, public.caregiver_escalation_events to authenticated;
grant all on public.caregiver_grants, public.caregiver_escalation_events to service_role;

commit;
