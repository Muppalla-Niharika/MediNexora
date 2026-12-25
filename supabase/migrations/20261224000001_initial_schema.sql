-- =============================================================================
-- Medinexora — Migration 001: Complete Initial Schema (V1 + V2 + V3)
-- Target: PostgreSQL 15+ on Supabase (ap-south-1 Mumbai)
-- Zero dummy data. Strict integrity constraints across all clinical tables.
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.profile_type as enum ('self', 'dependent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.allergy_severity as enum ('mild', 'moderate', 'severe');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.file_upload_state as enum ('pending', 'active', 'trashed', 'purging');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.medicine_status as enum ('active', 'paused', 'stopped');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.dose_status as enum ('taken', 'missed', 'skipped', 'reminded');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.appointment_status as enum ('upcoming', 'completed', 'cancelled', 'rescheduled');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Helper: updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. System Settings (global quota guardrails)
-- ---------------------------------------------------------------------------
create table if not exists public.system_settings (
  key text primary key,
  value_bigint bigint,
  value_text text,
  updated_at timestamptz not null default now()
);

insert into public.system_settings (key, value_bigint, value_text)
values
  ('global_storage_warning_bytes', 838860800, '800 MB global storage warning threshold'),
  ('global_storage_hard_stop_bytes', 943718400, '900 MB global storage upload stop (cushion below 1 GB free cap)'),
  ('default_user_quota_bytes', 52428800, '50 MB shared storage pool per adult account'),
  ('max_active_devices', 2, 'Strict maximum active device sessions per account'),
  ('idle_session_days', 30, 'Auto-expire inactive device sessions after 30 days'),
  ('recycle_bin_days', 30, 'Retention window before permanent deletion')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Adult Accounts (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  adult_attested_at timestamptz,
  dpdp_consent_version text not null default '1.0',
  dpdp_consented_at timestamptz,
  timezone text not null default 'Asia/Kolkata',
  storage_used_bytes bigint not null default 0 check (storage_used_bytes >= 0),
  storage_quota_bytes bigint not null default 52428800 check (storage_quota_bytes > 0),
  active_profile_id uuid,
  onboarding_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_accounts_updated_at on public.accounts;
create trigger trg_accounts_updated_at
  before update on public.accounts
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Patient Profiles (1 'self' adult + 0..N guardian-managed 'dependent' 0-17)
-- ---------------------------------------------------------------------------
create table if not exists public.patient_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_id text not null unique check (patient_id ~ '^MNX-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$'),
  profile_type public.profile_type not null,
  full_name text not null check (char_length(trim(full_name)) between 1 and 120),
  date_of_birth date not null check (date_of_birth <= current_date and date_of_birth >= date '1900-01-01'),
  gender text not null check (gender in ('female', 'male', 'non_binary', 'prefer_not_to_say', 'other')),
  blood_group text not null check (blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown')),
  phone text check (phone is null or char_length(phone) between 7 and 20),
  relationship_to_guardian text,
  guardian_attested_at timestamptz,
  teen_notice_acknowledged_at timestamptz,
  existing_conditions text,
  previous_surgeries text,
  accent_color text not null default 'teal' check (accent_color in ('teal', 'indigo', 'amber', 'emerald', 'rose', 'slate')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_dependent_guardian check (
    profile_type = 'self' or guardian_attested_at is not null
  )
);

-- Strictly one 'self' profile per account
create unique index if not exists idx_one_self_profile_per_owner
  on public.patient_profiles (owner_user_id)
  where profile_type = 'self';

create index if not exists idx_patient_profiles_owner
  on public.patient_profiles (owner_user_id);

drop trigger if exists trg_patient_profiles_updated_at on public.patient_profiles;
create trigger trg_patient_profiles_updated_at
  before update on public.patient_profiles
  for each row execute function public.handle_updated_at();

-- Add deferred FK from accounts.active_profile_id -> patient_profiles.id
alter table public.accounts
  drop constraint if exists fk_accounts_active_profile;
alter table public.accounts
  add constraint fk_accounts_active_profile
  foreign key (active_profile_id) references public.patient_profiles(id)
  on delete set null;

-- Helper: Enforce that patient_profile_id belongs to owner_user_id
create or replace function public.enforce_profile_ownership()
returns trigger
language plpgsql
as $$
declare
  v_owner uuid;
begin
  select owner_user_id into v_owner
  from public.patient_profiles
  where id = new.patient_profile_id;

  if v_owner is null or v_owner <> new.owner_user_id then
    raise exception 'Cross-profile ownership violation';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Emergency Contacts (per patient profile)
-- ---------------------------------------------------------------------------
create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 1 and 120),
  phone text not null check (char_length(trim(phone)) between 7 and 20),
  relationship text not null check (char_length(trim(relationship)) between 1 and 60),
  is_primary boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_emergency_contacts_profile
  on public.emergency_contacts (owner_user_id, patient_profile_id);

drop trigger if exists trg_emergency_contacts_owner on public.emergency_contacts;
create trigger trg_emergency_contacts_owner
  before insert or update on public.emergency_contacts
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_emergency_contacts_updated_at on public.emergency_contacts;
create trigger trg_emergency_contacts_updated_at
  before update on public.emergency_contacts
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Allergies (per patient profile — zero auto-diagnosis)
-- ---------------------------------------------------------------------------
create table if not exists public.allergies (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  allergy_type text not null check (char_length(trim(allergy_type)) between 1 and 80),
  reaction text not null check (char_length(trim(reaction)) between 1 and 500),
  severity public.allergy_severity not null,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_allergies_profile
  on public.allergies (owner_user_id, patient_profile_id);

drop trigger if exists trg_allergies_owner on public.allergies;
create trigger trg_allergies_owner
  before insert or update on public.allergies
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_allergies_updated_at on public.allergies;
create trigger trg_allergies_updated_at
  before update on public.allergies
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 6. Medical Folders (Strict Max 2 Levels: Health Issue -> Hospital/Visit)
-- ---------------------------------------------------------------------------
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  parent_folder_id uuid references public.folders(id) on delete cascade,
  depth smallint not null default 1 check (depth in (1, 2)),
  name text not null check (char_length(trim(name)) between 1 and 120),
  hospital_name text check (hospital_name is null or char_length(hospital_name) <= 120),
  visit_date date,
  notes text check (notes is null or char_length(notes) <= 2000),
  trashed_at timestamptz,
  purge_after timestamptz,
  trashed_root_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_folders_profile_parent
  on public.folders (owner_user_id, patient_profile_id, parent_folder_id);
create index if not exists idx_folders_trashed
  on public.folders (purge_after) where trashed_at is not null;

-- Enforce max 2 levels + matching owner/profile with parent
create or replace function public.enforce_folder_hierarchy()
returns trigger
language plpgsql
as $$
declare
  v_parent public.folders%rowtype;
begin
  if new.parent_folder_id is null then
    new.depth := 1;
  else
    if new.parent_folder_id = new.id then
      raise exception 'A folder cannot be its own parent';
    end if;

    select * into v_parent from public.folders where id = new.parent_folder_id;
    if v_parent.id is null then
      raise exception 'Parent folder not found';
    end if;
    if v_parent.owner_user_id <> new.owner_user_id or v_parent.patient_profile_id <> new.patient_profile_id then
      raise exception 'Parent folder belongs to a different profile';
    end if;
    if v_parent.depth <> 1 then
      raise exception 'Maximum folder depth is 2 levels (Health Issue -> Hospital/Visit)';
    end if;
    new.depth := 2;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_folders_owner on public.folders;
create trigger trg_folders_owner
  before insert or update on public.folders
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_folders_hierarchy on public.folders;
create trigger trg_folders_hierarchy
  before insert or update on public.folders
  for each row execute function public.enforce_folder_hierarchy();

drop trigger if exists trg_folders_updated_at on public.folders;
create trigger trg_folders_updated_at
  before update on public.folders
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 7. Medical Files (StorageProvider-agnostic metadata + upload state machine)
-- ---------------------------------------------------------------------------
create table if not exists public.medical_files (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  folder_id uuid not null references public.folders(id) on delete cascade,
  original_name text not null check (char_length(trim(original_name)) between 1 and 200),
  display_name text not null check (char_length(trim(display_name)) between 1 and 200),
  notes text check (notes is null or char_length(notes) <= 2000),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  storage_provider text not null default 'supabase',
  storage_bucket text not null default 'medical-records',
  storage_key text not null unique,
  upload_state public.file_upload_state not null default 'pending',
  uploaded_at timestamptz,
  trashed_at timestamptz,
  purge_after timestamptz,
  trashed_by_folder_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_medical_files_profile_folder
  on public.medical_files (owner_user_id, patient_profile_id, folder_id);
create index if not exists idx_medical_files_state
  on public.medical_files (upload_state, created_at);
create index if not exists idx_medical_files_purge
  on public.medical_files (purge_after) where upload_state = 'trashed';

create or replace function public.enforce_file_folder_ownership()
returns trigger
language plpgsql
as $$
declare
  v_folder public.folders%rowtype;
begin
  select * into v_folder from public.folders where id = new.folder_id;
  if v_folder.id is null or v_folder.owner_user_id <> new.owner_user_id or v_folder.patient_profile_id <> new.patient_profile_id then
    raise exception 'File folder does not belong to the specified patient profile';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_files_owner on public.medical_files;
create trigger trg_files_owner
  before insert or update on public.medical_files
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_files_folder_owner on public.medical_files;
create trigger trg_files_folder_owner
  before insert or update on public.medical_files
  for each row execute function public.enforce_file_folder_ownership();

drop trigger if exists trg_files_updated_at on public.medical_files;
create trigger trg_files_updated_at
  before update on public.medical_files
  for each row execute function public.handle_updated_at();

-- Keep accounts.storage_used_bytes accurate for 'active' and 'trashed' files
create or replace function public.recalculate_account_storage(p_user_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.accounts a
  set storage_used_bytes = coalesce((
    select sum(f.size_bytes)
    from public.medical_files f
    where f.owner_user_id = p_user_id
      and f.upload_state in ('active', 'trashed')
  ), 0)
  where a.user_id = p_user_id;
$$;

create or replace function public.trg_sync_storage_usage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.recalculate_account_storage(old.owner_user_id);
    return old;
  end if;
  perform public.recalculate_account_storage(new.owner_user_id);
  if tg_op = 'UPDATE' and old.owner_user_id <> new.owner_user_id then
    perform public.recalculate_account_storage(old.owner_user_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_medical_files_storage_sync on public.medical_files;
create trigger trg_medical_files_storage_sync
  after insert or update of size_bytes, upload_state or delete on public.medical_files
  for each row execute function public.trg_sync_storage_usage();

-- ---------------------------------------------------------------------------
-- 8. Medicine Reminders & Dose Tracking
-- ---------------------------------------------------------------------------
create table if not exists public.medicines (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  folder_id uuid references public.folders(id) on delete set null,
  name text not null check (char_length(trim(name)) between 1 and 160),
  dosage text not null check (char_length(trim(dosage)) between 1 and 120),
  instructions text check (instructions is null or char_length(instructions) <= 500),
  times_of_day text[] not null check (array_length(times_of_day, 1) >= 1),
  days_of_week smallint[] not null check (array_length(days_of_week, 1) >= 1),
  start_date date not null,
  end_date date check (end_date is null or end_date >= start_date),
  status public.medicine_status not null default 'active',
  next_run_at timestamptz,
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_medicines_profile
  on public.medicines (owner_user_id, patient_profile_id);
create index if not exists idx_medicines_due
  on public.medicines (next_run_at) where status = 'active' and next_run_at is not null;

drop trigger if exists trg_medicines_owner on public.medicines;
create trigger trg_medicines_owner
  before insert or update on public.medicines
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_medicines_updated_at on public.medicines;
create trigger trg_medicines_updated_at
  before update on public.medicines
  for each row execute function public.handle_updated_at();

create table if not exists public.dose_logs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  medicine_id uuid not null references public.medicines(id) on delete cascade,
  scheduled_for timestamptz not null,
  status public.dose_status not null,
  acted_at timestamptz not null default now(),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  unique (medicine_id, scheduled_for)
);

create index if not exists idx_dose_logs_medicine
  on public.dose_logs (owner_user_id, patient_profile_id, scheduled_for desc);

drop trigger if exists trg_dose_logs_owner on public.dose_logs;
create trigger trg_dose_logs_owner
  before insert or update on public.dose_logs
  for each row execute function public.enforce_profile_ownership();

-- ---------------------------------------------------------------------------
-- 9. Appointments (separate from medicines)
-- ---------------------------------------------------------------------------
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  folder_id uuid references public.folders(id) on delete set null,
  hospital_name text not null check (char_length(trim(hospital_name)) between 1 and 160),
  doctor_name text check (doctor_name is null or char_length(doctor_name) <= 120),
  department text check (department is null or char_length(department) <= 120),
  reason text not null check (char_length(trim(reason)) between 1 and 300),
  appointment_at timestamptz not null,
  relevant_allergies text check (relevant_allergies is null or char_length(relevant_allergies) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  status public.appointment_status not null default 'upcoming',
  reminder_minutes_before int not null default 60 check (reminder_minutes_before between 5 and 10080),
  reminder_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_appointments_profile
  on public.appointments (owner_user_id, patient_profile_id, appointment_at);
create index if not exists idx_appointments_due
  on public.appointments (appointment_at) where status in ('upcoming', 'rescheduled') and reminder_sent_at is null;

drop trigger if exists trg_appointments_owner on public.appointments;
create trigger trg_appointments_owner
  before insert or update on public.appointments
  for each row execute function public.enforce_profile_ownership();

drop trigger if exists trg_appointments_updated_at on public.appointments;
create trigger trg_appointments_updated_at
  before update on public.appointments
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 10. Device Sessions (Strict Max 2 Active Devices + 30-day Idle Expiry)
-- ---------------------------------------------------------------------------
create table if not exists public.device_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  auth_session_id text not null unique,
  device_label text not null check (char_length(trim(device_label)) between 1 and 80),
  device_type text not null default 'unknown' check (device_type in ('mobile', 'desktop', 'tablet', 'unknown')),
  browser_family text,
  os_family text,
  last_active_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_device_sessions_active
  on public.device_sessions (user_id, last_active_at desc)
  where revoked_at is null;

create table if not exists public.pending_device_swaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  token_hash text not null unique,
  new_auth_session_id text not null,
  new_device_label text not null,
  new_device_type text not null default 'unknown',
  new_browser_family text,
  new_os_family text,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 11. Web Push Subscriptions & Notification Preferences
-- ---------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  device_session_id uuid not null references public.device_sessions(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  is_active boolean not null default true,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (device_session_id, endpoint)
);

create index if not exists idx_push_subs_user_active
  on public.push_subscriptions (user_id) where is_active = true;

drop trigger if exists trg_push_subs_updated_at on public.push_subscriptions;
create trigger trg_push_subs_updated_at
  before update on public.push_subscriptions
  for each row execute function public.handle_updated_at();

-- Lifestyle & Funny flags default strictly to FALSE (opt-in only!)
-- Lock-screen sensitive details default strictly to FALSE (generic text!)
create table if not exists public.notification_preferences (
  user_id uuid primary key references public.accounts(user_id) on delete cascade,
  push_enabled boolean not null default false,
  medicine_reminders_enabled boolean not null default true,
  appointment_reminders_enabled boolean not null default true,
  show_sensitive_details boolean not null default false,
  lifestyle_enabled boolean not null default false,
  lifestyle_delivery_mode text not null default 'in_app' check (lifestyle_delivery_mode in ('in_app', 'push')),
  funny_enabled boolean not null default false,
  morning_enabled boolean not null default false,
  afternoon_enabled boolean not null default false,
  evening_enabled boolean not null default false,
  night_enabled boolean not null default false,
  water_enabled boolean not null default false,
  water_interval_minutes int not null default 120 check (water_interval_minutes between 30 and 480),
  walking_enabled boolean not null default false,
  walking_time text not null default '18:30',
  wake_time text not null default '07:00',
  bedtime text not null default '22:30',
  max_lifestyle_per_day int not null default 3 check (max_lifestyle_per_day between 1 and 8),
  lifestyle_sent_today int not null default 0,
  lifestyle_sent_date date,
  next_lifestyle_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_notif_prefs_lifestyle_due
  on public.notification_preferences (next_lifestyle_at)
  where lifestyle_enabled = true and next_lifestyle_at is not null;

drop trigger if exists trg_notif_prefs_updated_at on public.notification_preferences;
create trigger trg_notif_prefs_updated_at
  before update on public.notification_preferences
  for each row execute function public.handle_updated_at();

create table if not exists public.in_app_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid references public.patient_profiles(id) on delete cascade,
  category text not null check (category in ('medicine', 'appointment', 'lifestyle', 'funny', 'system')),
  title text not null check (char_length(title) <= 160),
  body text not null check (char_length(body) <= 500),
  action_url text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_in_app_notifications_user
  on public.in_app_notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 12. Secure Temporary Sharing Links (click-through, PIN, expiry, revoke)
-- ---------------------------------------------------------------------------
create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.accounts(user_id) on delete cascade,
  patient_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  token_hash text not null unique,
  label text not null check (char_length(trim(label)) between 1 and 120),
  file_ids uuid[] not null check (array_length(file_ids, 1) >= 1),
  pin_hash text,
  max_views int not null default 10 check (max_views between 1 and 100),
  view_count int not null default 0 check (view_count >= 0),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_share_links_owner
  on public.share_links (owner_user_id, patient_profile_id, created_at desc);

drop trigger if exists trg_share_links_owner on public.share_links;
create trigger trg_share_links_owner
  before insert or update on public.share_links
  for each row execute function public.enforce_profile_ownership();

-- ---------------------------------------------------------------------------
-- 13. Recovery Codes, Audit Logs, Rate Limits, Deletion Tombstones
-- ---------------------------------------------------------------------------
create table if not exists public.recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_recovery_codes_user
  on public.recovery_codes (user_id) where used_at is null;

-- NOTE: metadata MUST never contain raw medical notes, filenames, or diagnoses
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.accounts(user_id) on delete set null,
  event_type text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_user
  on public.audit_logs (user_id, created_at desc);

create table if not exists public.rate_limits (
  bucket_key text primary key,
  window_start timestamptz not null default now(),
  hit_count int not null default 1
);

create table if not exists public.deletion_tombstones (
  id uuid primary key default gen_random_uuid(),
  account_hash text not null unique,
  deleted_at timestamptz not null default now()
);
