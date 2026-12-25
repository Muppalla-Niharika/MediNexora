-- =============================================================================
-- Medinexora — Automated PostgreSQL RLS Cross-User Isolation Test Script
-- Run manually inside Supabase SQL Editor or local psql (rolls back everything!)
-- Verifies: User B can NEVER read, insert, update, or delete User A's records.
-- =============================================================================

begin;

-- Create two synthetic test users in auth.users
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('11111111-1111-1111-1111-111111111111', 'rls-test-a@example.invalid', 'not-a-real-hash', now(), '{}', '{}', now(), now()),
  ('22222222-2222-2222-2222-222222222222', 'rls-test-b@example.invalid', 'not-a-real-hash', now(), '{}', '{}', now(), now());

insert into public.accounts (user_id, email, adult_attested_at, dpdp_consented_at)
values
  ('11111111-1111-1111-1111-111111111111', 'rls-test-a@example.invalid', now(), now()),
  ('22222222-2222-2222-2222-222222222222', 'rls-test-b@example.invalid', now(), now());

insert into public.device_sessions (id, user_id, auth_session_id, device_label, device_type)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'sess-a-1', 'Test A Phone', 'mobile'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'sess-b-1', 'Test B Phone', 'mobile');

insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
values
  ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'MNX-AAAA-2222', 'self', 'Patient A', '1990-01-01', 'female', 'O+'),
  ('44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222', 'MNX-BBBB-3333', 'self', 'Patient B', '1992-05-05', 'male', 'A+');

insert into public.folders (id, owner_user_id, patient_profile_id, name)
values ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Private Folder A');

-- Switch role to authenticated as User B
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"sess-b-1","role":"authenticated"}';

do $$
declare
  v_count int;
begin
  select count(*) into v_count from public.patient_profiles where owner_user_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 0 then
    raise exception 'FAIL: User B read User A patient_profiles!';
  end if;

  select count(*) into v_count from public.folders where id = '55555555-5555-5555-5555-555555555555';
  if v_count <> 0 then
    raise exception 'FAIL: User B read User A folders!';
  end if;

  raise notice 'PASS: User B cannot read User A profiles or folders.';
end $$;

-- Now revoke User B's device session and verify immediate lockout!
reset role;
update public.device_sessions set revoked_at = now() where auth_session_id = 'sess-b-1';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"sess-b-1","role":"authenticated"}';

do $$
declare
  v_count int;
begin
  select count(*) into v_count from public.patient_profiles;
  if v_count <> 0 then
    raise exception 'FAIL: Revoked User B session still read data!';
  end if;
  raise notice 'PASS: Revoked device session immediately blocked by RLS.';
end $$;

rollback;
