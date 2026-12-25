-- =============================================================================
-- Medinexora — Stage 1 Final RLS, Permissions, Trigger & RPC Security Tests
-- Checks exact SQLSTATE / error messages so a FAIL exception can NEVER be caught
-- by its own exception handler. Wraps everything in BEGIN ... ROLLBACK.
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
  ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Private Folder A'),
  ('55555555-5555-5555-5555-555555555556', '22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', 'Private Folder B');

insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date)
values
  ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'Med A', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2027-01-01');

insert into public.medical_files (id, owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
values
  ('77777777-7777-7777-7777-777777777777', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'a.pdf', 'a.pdf', 'application/pdf', 1024, '11111111-1111-1111-1111-111111111111/33333333-3333-3333-3333-333333333333/77777777-7777-7777-7777-777777777777.pdf', 'active');

-- Test 1 (F1): DB CHECK rejects traversal & cross-owner storage_key (exact SQLSTATE 23514)
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.medical_files (owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
    values ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '55555555-5555-5555-5555-555555555555', 'bad.pdf', 'bad.pdf', 'application/pdf', 100, 'x/../22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444/99999999-9999-9999-9999-999999999999.pdf', 'active');
  exception when check_violation then
    if sqlerrm like '%chk_medical_files_storage_key_valid%' then
      v_blocked := true;
    else
      raise;
    end if;
  end;
  if not v_blocked then
    raise exception 'FAIL F1: traversal storage_key was accepted!';
  end if;
  raise notice 'PASS F1: traversal storage_key rejected by chk_medical_files_storage_key_valid.';
end $$;

-- Test 2 (F5): Trigger rejects dose_log referencing another user's medicine (exact message check!)
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '66666666-6666-6666-6666-666666666666', now(), 'taken');
  exception when raise_exception then
    if sqlerrm = 'Dose log medicine ownership violation' then
      v_blocked := true;
    else
      raise;
    end if;
  end;
  if not v_blocked then
    raise exception 'FAIL F5: cross-user dose_log was accepted!';
  end if;
  raise notice 'PASS F5: cross-user dose_log blocked with exact trigger message.';
end $$;

-- Test 3 (F10): Trigger rejects medicine referencing another user's folder (exact message check!)
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.medicines (owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555', 'Evil', '1 tab', array['09:00'], array[1]::smallint[], '2027-01-01');
  exception when raise_exception then
    if sqlerrm = 'Folder ownership violation' then
      v_blocked := true;
    else
      raise;
    end if;
  end;
  if not v_blocked then
    raise exception 'FAIL F10: cross-user folder_id was accepted in medicines!';
  end if;
  raise notice 'PASS F10: cross-user folder_id blocked in medicines with exact trigger message.';
end $$;

-- Test 4 (F9): Atomic share views + pre-check PIN attempt reservation & reset
insert into public.share_links (id, owner_user_id, patient_profile_id, token_hash, label, file_ids, max_views, expires_at)
values ('88888888-8888-8888-8888-888888888888', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'test-hash-1', 'Test Share', array['77777777-7777-7777-7777-777777777777']::uuid[], 2, now() + interval '1 hour');

do $$
declare r jsonb;
begin
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not true then raise exception 'FAIL F9a: view 1 should be allowed'; end if;
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not true then raise exception 'FAIL F9a: view 2 should be allowed'; end if;
  r := public.record_share_view('88888888-8888-8888-8888-888888888888');
  if (r->>'allowed')::boolean is not false then raise exception 'FAIL F9a: view 3 must be blocked'; end if;
  raise notice 'PASS F9a: atomic share view cap enforced.';

  for i in 1..4 loop
    r := public.reserve_share_pin_attempt('88888888-8888-8888-8888-888888888888', 5);
    if (r->>'allowed')::boolean is not true or (r->>'locked')::boolean is true then
      raise exception 'FAIL F9b: attempt % should be allowed and unlocked', i;
    end if;
  end loop;
  r := public.reserve_share_pin_attempt('88888888-8888-8888-8888-888888888888', 5);
  if (r->>'allowed')::boolean is not true or (r->>'locked')::boolean is not true then
    raise exception 'FAIL F9b: 5th attempt should be allowed and immediately lock link';
  end if;
  r := public.reserve_share_pin_attempt('88888888-8888-8888-8888-888888888888', 5);
  if (r->>'allowed')::boolean is not false then
    raise exception 'FAIL F9b: 6th attempt must be blocked';
  end if;
  perform public.reset_share_pin_attempts('88888888-8888-8888-8888-888888888888');
  r := public.reserve_share_pin_attempt('88888888-8888-8888-8888-888888888888', 5);
  if (r->>'attempt_number')::int <> 1 then
    raise exception 'FAIL F9b: reset_share_pin_attempts did not reset counter';
  end if;
  raise notice 'PASS F9b: pre-check PIN attempt reservation and reset verified.';
end $$;

-- Test 5 (F1, F2, F6, A2, A3, N10): Authenticated User B cannot read A or write ANY table (using B's OWN folder!)
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"sess-b-1","role":"authenticated"}';

do $$
declare
  v_cnt int;
  v_blocked boolean;
begin
  select count(*) into v_cnt from public.patient_profiles where owner_user_id = '11111111-1111-1111-1111-111111111111';
  if v_cnt <> 0 then raise exception 'FAIL: B read A profiles'; end if;
  select count(*) into v_cnt from public.folders where id = '55555555-5555-5555-5555-555555555555';
  if v_cnt <> 0 then raise exception 'FAIL: B read A folders'; end if;
  select count(*) into v_cnt from public.medical_files where id = '77777777-7777-7777-7777-777777777777';
  if v_cnt <> 0 then raise exception 'FAIL: B read A files'; end if;
  select count(*) into v_cnt from public.medicines where id = '66666666-6666-6666-6666-666666666666';
  if v_cnt <> 0 then raise exception 'FAIL: B read A medicines'; end if;

  -- F2: accounts UPDATE blocked
  v_blocked := false;
  begin
    update public.accounts set storage_quota_bytes = 999999999999 where user_id = '22222222-2222-2222-2222-222222222222';
    get diagnostics v_cnt = row_count;
    if v_cnt = 0 then v_blocked := true; end if;
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL F2: browser updated accounts row!'; end if;
  raise notice 'PASS F2: browser cannot update accounts.';

  -- F6: device_sessions UPDATE blocked
  v_blocked := false;
  begin
    update public.device_sessions set revoked_at = null where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    get diagnostics v_cnt = row_count;
    if v_cnt = 0 then v_blocked := true; end if;
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL F6: browser updated device_sessions!'; end if;
  raise notice 'PASS F6: browser cannot update device_sessions.';

  -- F1: User B tries direct INSERT into medical_files inside B's OWN folder (55555555-...-5556)
  v_blocked := false;
  begin
    insert into public.medical_files (owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
    values ('22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555556', 'f.pdf', 'f.pdf', 'application/pdf', 100, '22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444/99999999-9999-9999-9999-999999999999.pdf', 'active');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL F1: browser inserted medical_files directly!'; end if;
  raise notice 'PASS F1: browser cannot insert medical_files directly.';

  -- A2: Direct browser DELETE on patient_profiles blocked
  v_blocked := false;
  begin
    delete from public.patient_profiles where id = '44444444-4444-4444-4444-444444444444';
    get diagnostics v_cnt = row_count;
    if v_cnt = 0 then v_blocked := true; end if;
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL A2: browser deleted patient_profiles directly!'; end if;
  raise notice 'PASS A2: browser cannot delete patient_profiles directly.';

  -- A3: Browser cannot execute recalculate_account_storage
  v_blocked := false;
  begin
    perform public.recalculate_account_storage('22222222-2222-2222-2222-222222222222');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL A3: browser executed recalculate_account_storage!'; end if;
  raise notice 'PASS A3: browser cannot execute recalculate_account_storage.';

  -- F3: Browser cannot upload straight into storage.objects
  v_blocked := false;
  begin
    insert into storage.objects (bucket_id, name)
    values ('medical-records', '22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444/99999999-9999-9999-9999-999999999999.pdf');
  exception when insufficient_privilege then v_blocked := true; end;
  if not v_blocked then raise exception 'FAIL F3: browser uploaded directly to storage.objects!'; end if;
  raise notice 'PASS F3: browser cannot upload directly to storage.objects.';
end $$;

-- Test 6: Revoked device session immediately loses ALL RLS access (actually runs now!)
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

-- Test 7 (N10 / G8): Deleting a medical_files row enqueues storage_deletion_queue automatically
reset role;
do $$
declare v_queued int;
begin
  delete from public.folders where id = '55555555-5555-5555-5555-555555555555';
  select count(*) into v_queued
  from public.storage_deletion_queue
  where bucket = 'medical-records'
    and storage_key = '11111111-1111-1111-1111-111111111111/33333333-3333-3333-3333-333333333333/77777777-7777-7777-7777-777777777777.pdf';
  if v_queued <> 1 then
    raise exception 'FAIL N10: folder cascade delete did not enqueue storage deletion!';
  end if;
  raise notice 'PASS N10: cascade delete automatically queued storage object for deletion.';
end $$;

rollback;
