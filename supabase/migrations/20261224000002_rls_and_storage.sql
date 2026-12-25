-- =============================================================================
-- Medinexora — Migration 002: Row Level Security (RLS) & Private Storage Bucket
-- Zero public access. Strict owner + active device session isolation.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helper: Checks that the caller's JWT session_id is active & not revoked
-- in public.device_sessions (blocks disconnected devices immediately even
-- before their short-lived JWT expires!).
-- ---------------------------------------------------------------------------
create or replace function public.is_active_device_session()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := nullif(auth.jwt() ->> 'session_id', '');
begin
  if v_uid is null then
    return false;
  end if;

  -- Require explicit session_id match when device sessions exist
  if v_sid is null then
    return false;
  end if;

  return exists (
    select 1
    from public.device_sessions ds
    where ds.user_id = v_uid
      and ds.auth_session_id = v_sid
      and ds.revoked_at is null
      and ds.expires_at > now()
  );
end;
$$;

-- Enable RLS on EVERY single table in public schema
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
alter table public.audit_logs enable row level security;
alter table public.rate_limits enable row level security;
alter table public.deletion_tombstones enable row level security;

-- ---------------------------------------------------------------------------
-- 1. system_settings: read-only for authenticated users (no writes from client)
-- ---------------------------------------------------------------------------
drop policy if exists "system_settings_read_auth" on public.system_settings;
create policy "system_settings_read_auth" on public.system_settings
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. accounts: own row only (+ active device session for reads/updates)
-- ---------------------------------------------------------------------------
drop policy if exists "accounts_select_own" on public.accounts;
create policy "accounts_select_own" on public.accounts
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "accounts_update_own" on public.accounts;
create policy "accounts_update_own" on public.accounts
  for update to authenticated
  using (user_id = auth.uid() and public.is_active_device_session())
  with check (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 3. patient_profiles
-- ---------------------------------------------------------------------------
drop policy if exists "patient_profiles_all_own" on public.patient_profiles;
create policy "patient_profiles_all_own" on public.patient_profiles
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 4. emergency_contacts
-- ---------------------------------------------------------------------------
drop policy if exists "emergency_contacts_all_own" on public.emergency_contacts;
create policy "emergency_contacts_all_own" on public.emergency_contacts
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 5. allergies
-- ---------------------------------------------------------------------------
drop policy if exists "allergies_all_own" on public.allergies;
create policy "allergies_all_own" on public.allergies
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 6. folders
-- ---------------------------------------------------------------------------
drop policy if exists "folders_all_own" on public.folders;
create policy "folders_all_own" on public.folders
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 7. medical_files
-- ---------------------------------------------------------------------------
drop policy if exists "medical_files_all_own" on public.medical_files;
create policy "medical_files_all_own" on public.medical_files
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 8. medicines
-- ---------------------------------------------------------------------------
drop policy if exists "medicines_all_own" on public.medicines;
create policy "medicines_all_own" on public.medicines
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 9. dose_logs
-- ---------------------------------------------------------------------------
drop policy if exists "dose_logs_all_own" on public.dose_logs;
create policy "dose_logs_all_own" on public.dose_logs
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 10. appointments
-- ---------------------------------------------------------------------------
drop policy if exists "appointments_all_own" on public.appointments;
create policy "appointments_all_own" on public.appointments
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 11. device_sessions (users can view & rename/revoke own active sessions)
-- ---------------------------------------------------------------------------
drop policy if exists "device_sessions_select_own" on public.device_sessions;
create policy "device_sessions_select_own" on public.device_sessions
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

drop policy if exists "device_sessions_update_own" on public.device_sessions;
create policy "device_sessions_update_own" on public.device_sessions
  for update to authenticated
  using (user_id = auth.uid() and public.is_active_device_session())
  with check (user_id = auth.uid());

-- NOTE: pending_device_swaps, rate_limits, deletion_tombstones have ZERO
-- client policies — strictly accessed only by server-side service_role!

-- ---------------------------------------------------------------------------
-- 12. push_subscriptions
-- ---------------------------------------------------------------------------
drop policy if exists "push_subscriptions_all_own" on public.push_subscriptions;
create policy "push_subscriptions_all_own" on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid() and public.is_active_device_session())
  with check (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 13. notification_preferences
-- ---------------------------------------------------------------------------
drop policy if exists "notification_preferences_all_own" on public.notification_preferences;
create policy "notification_preferences_all_own" on public.notification_preferences
  for all to authenticated
  using (user_id = auth.uid() and public.is_active_device_session())
  with check (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 14. in_app_notifications
-- ---------------------------------------------------------------------------
drop policy if exists "in_app_notifications_all_own" on public.in_app_notifications;
create policy "in_app_notifications_all_own" on public.in_app_notifications
  for all to authenticated
  using (user_id = auth.uid() and public.is_active_device_session())
  with check (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 15. share_links (owner management only; public token access goes via server API)
-- ---------------------------------------------------------------------------
drop policy if exists "share_links_all_own" on public.share_links;
create policy "share_links_all_own" on public.share_links
  for all to authenticated
  using (owner_user_id = auth.uid() and public.is_active_device_session())
  with check (owner_user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 16. recovery_codes (read metadata / mark used only via server)
-- ---------------------------------------------------------------------------
drop policy if exists "recovery_codes_select_own" on public.recovery_codes;
create policy "recovery_codes_select_own" on public.recovery_codes
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 17. audit_logs (read own logs only; inserts done server-side)
-- ---------------------------------------------------------------------------
drop policy if exists "audit_logs_select_own" on public.audit_logs;
create policy "audit_logs_select_own" on public.audit_logs
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_device_session());

-- ---------------------------------------------------------------------------
-- 18. Private Storage Bucket: medical-records (public = FALSE strictly!)
-- Path convention: <owner_user_id>/<patient_profile_id>/<file_uuid>.<ext>
-- ---------------------------------------------------------------------------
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

-- Strict storage policies: users may ONLY access objects under their own user_id prefix
-- AND only with an active non-revoked device session.
drop policy if exists "medical_records_select_own" on storage.objects;
create policy "medical_records_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'medical-records'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_active_device_session()
  );

drop policy if exists "medical_records_insert_own" on storage.objects;
create policy "medical_records_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'medical-records'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_active_device_session()
  );

drop policy if exists "medical_records_delete_own" on storage.objects;
create policy "medical_records_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'medical-records'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_active_device_session()
  );
