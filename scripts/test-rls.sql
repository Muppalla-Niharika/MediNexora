-- =============================================================================
-- Medinexora — Expanded Stage 1 RLS & Database Security Test Suite
-- Tests ALL critical isolation policies, column protections, triggers, & RPCs.
-- Wraps everything in BEGIN ... ROLLBACK so zero test data persists.
-- =============================================================================

begin;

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
values
  ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Private Folder A');

insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date)
values
  ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'Med A', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2027-01-01');

insert into public.medical_files (id, owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
values
  ('77777777-7777-7777-7777-777777777777', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'a.pdf', 'a.pdf', 'application/pdf', 1024, '11111111-1111-1111-1111-111111111111/33333333-3333-3333-3333-333333333333/77777777-7777-7777-7777-777777777777.pdf', 'active');

-- Test 1: F1 DB CHECK blocks traversal & cross-owner storage_key even for privileged role
do $$
begin
  begin
    insert into public.medical_files (owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
    values ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'bad.pdf', 'bad.pdf', 'application/pdf', 100, 'x/../22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444/99999999-9999-9999-9999-999999999999.pdf', 'active');
    raise exception 'FAIL: traversal storage_key was accepted!';
  exception when check_violation then
    raise notice 'PASS F1: traversal storage_key rejected by DB CHECK.';
  end;
end $$;

-- Test 2: F5 trigger blocks dose_log referencing another user's medicine_id
do $$
begin
  begin
    insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '66666666-6666-6666-6666-666666666666', now(), 'taken');
    raise exception 'FAIL: cross-user dose_log accepted!';
  exception when raise_exception then
    raise notice 'PASS F5: cross-user dose_log blocked by trigger.';
  end;
end $$;

-- Test 3: F10 trigger blocks medicine referencing another user's folder_id
do $$
begin
  begin
    insert into public.medicines (owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555', 'Evil', '1 tab', array['09:00'], array[1]::smallint[], '2027-01-01');
    raise exception 'FAIL: cross-user folder_id accepted in medicines!';
  exception when raise_exception then
    raise notice 'PASS F10: cross-user folder_id blocked in medicines.';
  end;
end $$;

-- Test 4: F9 atomic share views + 5-strike PIN lockout
insert into public.share_links (id, owner_user_id, patient_profile_id, token_hash, label, file_ids, max_views, expires_at)
values ('88888888-8888-8888-8888-888888888888', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'test-hash-1', 'Test Share', array['77777777-7777-7777-7777-777777777777']::uuid[], 2, now() + interval '1 hour');

do $$
declare r jsonb;
begin
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not true then raise exception 'FAIL: view 1 should be allowed'; end if;
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not true then raise exception 'FAIL: view 2 should be allowed'; end if;
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not false then raise exception 'FAIL: view 3 must be blocked'; end if;
  raise notice 'PASS F9a: atomic share view cap enforced.';

  for i in 1..4 loop
    r := public.record_share_pin_failure('88888888-8888-8888-8888-888888888888', 5);
    if (r->>'locked')::boolean is true then raise exception 'FAIL: locked before 5th strike'; end if;
  end loop;
  r := public.record_share_pin_failure('88888888-8888-8888-8888-888888888888', 5);
  if (r->>'locked')::boolean is not true then raise exception 'FAIL: must lock on 5th failed PIN'; end if;
  raise notice 'PASS F9b: share link locked after 5 failed PIN attempts.';
end $$;

-- Test 5: Browser role attacks as User B (cannot read A, cannot write accounts/medical_files/device_sessions)
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"sess-b-1","role":"authenticated"}';

do $$
declare v_cnt int;
begin
  select count(*) into v_cnt from public.patient_profiles where owner_user_id = '11111111-1111-1111-1111-111111111111';
  if v_cnt <> 0 then raise exception 'FAIL: B read A profiles'; end if;
  select count(*) into v_cnt from public.folders where id = '55555555-5555-5555-5555-555555555555';
  if v_cnt <> 0 then raise exception 'FAIL: B read A folders'; end if;
  select count(*) into v_cnt from public.medical_files where id = '77777777-7777-7777-7777-777777777777';
  if v_cnt <> 0 then raise exception 'FAIL: B read A files'; end if;
  select count(*) into v_cnt from public.medicines where id = '66666666-6666-6666-6666-666666666666';
  if v_cnt <> 0 then raise exception 'FAIL: B read A medicines'; end if;

  -- F2: User B tries raising own storage quota (0 rows updated because UPDATE policy dropped!)
  update public.accounts set storage_quota_bytes = 999999999999 where user_id = '22222222-2222-2222-2222-222222222222';
  get diagnostics v_cnt = row_count;
  if v_cnt <> 0 then raise exception 'FAIL F2: browser updated accounts row!'; end if;
  raise notice 'PASS F2: browser cannot update accounts.';

  -- F6: User B tries reactivating a revoked device session
  update public.device_sessions set revoked_at = null where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  get diagnostics v_cnt = row_count;
  if v_cnt <> 0 then raise exception 'FAIL F6: browser updated device_sessions!'; end if;
  raise notice 'PASS F6: browser cannot update device_sessions.';

  -- F1: User B tries direct INSERT into medical_files
  begin
    insert into public.medical_files (owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555', 'f.pdf', 'f.pdf', 'application/pdf', 100, '22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444/99999999-9999-9999-9999-999999999999.pdf', 'active');
    raise exception 'FAIL F1: browser inserted medical_files directly!';
  exception when insufficient_privilege then
    raise notice 'PASS F1: browser cannot insert medical_files directly.';
  end;
end $$;

-- Test 6: Revoked device session immediately loses ALL RLS access
reset role;
update public.device_sessions set revoked_at = now() where auth_session_id = 'sess-b-1';

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"sess-b-1","role":"authenticated"}';

do $$
declare v_cnt int;
begin
  select count(*) into v_cnt from public.patient_profiles;
  if v_cnt <> 0 then raise exception 'FAIL: Revoked session still read patient_profiles!'; end if;
  raise notice 'PASS: Revoked session blocked immediately.';
end $$;

rollback;
