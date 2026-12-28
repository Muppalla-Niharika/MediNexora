/**
 * Medinexora — Real Local PostgreSQL 17 Migration Path, RLS & Concurrency Suite
 * Hard Rule #2: Strictly refuses any non-localhost database host.
 * Stand-in note: auth, storage, cron, net, and vault schemas are minimal stand-ins
 * for Supabase-managed infrastructure; live Supabase still needs later verification.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startLocalPostgres,
  readMigrationFiles,
  readOriginal004FromGit,
  readBroken005FromGit,
  applyMigrationInTx,
  assertLocalDatabaseHost,
} from './pg-local-harness.mjs';

const REPO_ROOT = process.cwd();
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL: ${name}\n  -> ${err?.message || err}`);
    failed += 1;
  }
}

async function seedExistingDataAt003(client) {
  await client.query(`
    insert into auth.users (id, email, encrypted_password, email_confirmed_at)
    values
      ('10000000-0000-0000-0000-000000000001', 'ist-user@example.invalid', 'hash', now()),
      ('10000000-0000-0000-0000-000000000002', 'ny-user@example.invalid', 'hash', now());

    insert into public.accounts (user_id, email, timezone, adult_attested_at, dpdp_consented_at)
    values
      ('10000000-0000-0000-0000-000000000001', 'ist-user@example.invalid', 'Asia/Kolkata', now(), now()),
      ('10000000-0000-0000-0000-000000000002', 'ny-user@example.invalid', 'America/New_York', now(), now());

    insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
    values
      ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'MNX-TEST-2222', 'self', 'IST Patient', '1990-01-01', 'female', 'O+'),
      ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'MNX-TEST-3333', 'self', 'NY Patient', '1988-06-15', 'male', 'B+');

    insert into public.folders (id, owner_user_id, patient_profile_id, name)
    values
      ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Migraine');

    -- Correct future morning medicine (08:00 IST tomorrow)
    insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at)
    values (
      '40000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000001',
      '20000000-0000-0000-0000-000000000001',
      '30000000-0000-0000-0000-000000000001',
      'Morning Med', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01',
      (((now() at time zone 'Asia/Kolkata')::date + 1) + time '08:00') at time zone 'Asia/Kolkata'
    );

    -- Wrong evening medicine (+1 day late from old bug: 20:00 IST two days out instead of today/tomorrow)
    insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at)
    values (
      '40000000-0000-0000-0000-000000000002',
      '10000000-0000-0000-0000-000000000001',
      '20000000-0000-0000-0000-000000000001',
      '30000000-0000-0000-0000-000000000001',
      'Evening Med', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01',
      (((now() at time zone 'Asia/Kolkata')::date + 2) + time '20:00') at time zone 'Asia/Kolkata'
    );

    -- Real due slot in the past (08:00 IST today or yesterday) -> must stay untouched
    insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at)
    values (
      '40000000-0000-0000-0000-000000000003',
      '10000000-0000-0000-0000-000000000001',
      '20000000-0000-0000-0000-000000000001',
      '30000000-0000-0000-0000-000000000001',
      'Due Real Slot', '1 tab', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01',
      (((now() at time zone 'Asia/Kolkata')::date - 1) + time '08:00') at time zone 'Asia/Kolkata'
    );

    -- Appointments: future evening (flag), future morning (keep false), future cancelled evening (keep false)
    insert into public.appointments (id, owner_user_id, patient_profile_id, folder_id, hospital_name, reason, appointment_at, status)
    values
      ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Evening Clinic', 'Checkup', (((now() at time zone 'Asia/Kolkata')::date + 10) + time '19:30') at time zone 'Asia/Kolkata', 'upcoming'),
      ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Morning Clinic', 'Labs', (((now() at time zone 'Asia/Kolkata')::date + 10) + time '09:00') at time zone 'Asia/Kolkata', 'upcoming'),
      ('50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Cancelled Clinic', 'Cancelled', (((now() at time zone 'Asia/Kolkata')::date + 10) + time '20:00') at time zone 'Asia/Kolkata', 'cancelled');
  `);
}

async function capturePatientSnapshot(client, includeReviewCols = true) {
  const appt = (await client.query(`select id, appointment_at, status, hospital_name, reason from public.appointments order by id`)).rows;
  const profiles = (await client.query(`select id, patient_id, full_name, date_of_birth from public.patient_profiles order by id`)).rows;
  const doses = (await client.query(`select id, medicine_id, scheduled_for, status from public.dose_logs order by id`)).rows;
  const medCols = includeReviewCols
    ? 'id, name, times_of_day, days_of_week, start_date, end_date, next_run_at, needs_schedule_review'
    : 'id, name, times_of_day, days_of_week, start_date, end_date, next_run_at';
  const meds = (await client.query(`select ${medCols} from public.medicines order by id`)).rows;
  return { appt, profiles, doses, meds };
}

async function captureSchemaSignature(client) {
  const tables = (await client.query(`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `)).rows.map((r) => r.tablename);

  const constraints = (await client.query(`
    select conrelid::regclass::text as tbl, conname, contype
    from pg_constraint
    where connamespace = 'public'::regnamespace
    order by 1, 2
  `)).rows;

  const policies = (await client.query(`
    select schemaname, tablename, policyname, cmd, roles::text[] as roles
    from pg_policies
    where schemaname in ('public', 'storage')
    order by 1, 2, 3
  `)).rows;

  const unsafePolicies = policies.filter(
    (p) =>
      p.cmd !== 'SELECT' &&
      p.roles.some((r) => r === 'anon' || r === 'authenticated' || r === 'public'),
  );

  const funcPrivs = (await client.query(`
    select
      p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as srv_exec
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
    order by 1
  `)).rows;

  return { tables, constraints, policies, unsafePolicies, funcPrivs };
}

async function main() {
  const allMigrations = readMigrationFiles(REPO_ROOT);
  assert.ok(allMigrations.length >= 10, `Expected at least 10 migration files, found ${allMigrations.length}`);
  const migrations = allMigrations.slice(0, 7);
  const [m001, m002, m003, m004, m005, m006, m007] = migrations;
  const orig004Sql = readOriginal004FromGit(REPO_ROOT);
  const broken005Sql = readBroken005FromGit(REPO_ROOT);

  console.log('Starting disposable local PostgreSQL 17 server...');
  const pgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(pgEnv.host);

  try {
    const schemaSignatures = {};

    // Sanity check: confirm broken 005 from 172829e truly fails with 42P13!
    await test('Pre-check: original broken 005 (172829e) fails with PostgreSQL 42P13', async () => {
      const db = await pgEnv.createDisposableDb('mnx_broken_005');
      await db.withClient(async (c) => {
        for (const m of [m001, m002, m003, m004]) await applyMigrationInTx(c, m.sql);
        let code = null;
        try {
          await applyMigrationInTx(c, broken005Sql);
        } catch (err) {
          code = err.code;
        }
        assert.equal(code, '42P13', `Expected 42P13, got ${code}`);
      });
    });

    // Path 1: Fresh 001 -> 007
    await test('Path 1: Fresh DB 001 -> 007 succeeds with zero unsafe policies', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path1_fresh');
      await db.withClient(async (c) => {
        for (const m of migrations) await applyMigrationInTx(c, m.sql);
        const sig = await captureSchemaSignature(c);
        assert.equal(sig.unsafePolicies.length, 0, `Unsafe policies found: ${JSON.stringify(sig.unsafePolicies)}`);
        const recalc = sig.funcPrivs.find((f) => f.sig.startsWith('recalculate_account_storage('));
        assert.ok(recalc, 'recalculate_account_storage function not found');
        assert.equal(recalc.auth_exec, false, 'authenticated must NOT execute recalculate_account_storage');
        assert.equal(recalc.anon_exec, false, 'anon must NOT execute recalculate_account_storage');
        schemaSignatures.path1 = sig;

        // Run test-rls.sql verbatim!
        const rlsSql = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'test-rls.sql'), 'utf8');
        await c.query(rlsSql);
      });
    });

    // Path 2: Existing data at 003 -> 004..007
    await test('Path 2: Existing data at 003 -> 004..007 keeps good schedules, repairs evening bug, flags appointments safely', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path2_003');
      await db.withClient(async (c) => {
        for (const m of [m001, m002, m003]) await applyMigrationInTx(c, m.sql);
        await seedExistingDataAt003(c);
        const before = await capturePatientSnapshot(c, false);

        for (const m of [m004, m005, m006, m007]) await applyMigrationInTx(c, m.sql);
        const after = await capturePatientSnapshot(c);

        // Zero dose logs created
        assert.equal(after.doses.length, 0, 'Migration must NEVER create dose_logs rows');
        // Appointment timestamps completely untouched
        assert.deepEqual(
          after.appt.map((a) => [a.id, a.appointment_at.toISOString(), a.status]),
          before.appt.map((a) => [a.id, a.appointment_at.toISOString(), a.status]),
          'Appointments must NEVER be modified!',
        );
        // Flag check: evening upcoming = true, morning upcoming = false, cancelled evening = false
        const apptFlags = (await c.query(`select id, needs_time_review from public.appointments order by id`)).rows;
        assert.equal(apptFlags[0].needs_time_review, true, 'Future evening appointment must be flagged');
        assert.equal(apptFlags[1].needs_time_review, false, 'Future morning appointment must NOT be flagged');
        assert.equal(apptFlags[2].needs_time_review, false, 'Cancelled evening appointment must NOT be flagged');

        // Medicines:
        const repairs = (await c.query(`select * from public.medicine_schedule_repairs order by medicine_id`)).rows;
        const evenMed = after.meds.find((m) => m.id === '40000000-0000-0000-0000-000000000002');
        const dueMed = after.meds.find((m) => m.id === '40000000-0000-0000-0000-000000000003');
        const origDue = before.meds.find((m) => m.id === '40000000-0000-0000-0000-000000000003');
        assert.equal(dueMed.next_run_at.toISOString(), origDue.next_run_at.toISOString(), 'Real due slot must stay untouched');
        assert.ok(repairs.some((r) => r.medicine_id === evenMed.id), 'Shifted evening medicine must be logged in medicine_schedule_repairs');
        assert.ok(evenMed.next_run_at < before.meds.find((m) => m.id === evenMed.id).next_run_at, 'Evening medicine shifted +1d must be pulled back to exact next slot');
        assert.equal(evenMed.needs_schedule_review, true, 'Repaired medicine must be flagged needs_schedule_review');

        schemaSignatures.path2 = await captureSchemaSignature(c);
      });
    });

    // Path 3: Original 004 (98a670e) already ran -> 005..006
    await test('Path 3: Original 004 (98a670e) already ran -> 005..006 repairs damaged next_run_at values & logs old values', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path3_orig004');
      await db.withClient(async (c) => {
        for (const m of [m001, m002, m003]) await applyMigrationInTx(c, m.sql);
        await seedExistingDataAt003(c);
        const beforeAppt = (await c.query(`select id, appointment_at from public.appointments order by id`)).rows;

        // Run ORIGINAL destructive 004 from 98a670e (sets next_run_at = now()!)
        await applyMigrationInTx(c, orig004Sql);
        await applyMigrationInTx(c, m005.sql);
        await applyMigrationInTx(c, m006.sql);
        await applyMigrationInTx(c, m007.sql);

        const afterAppt = (await c.query(`select id, appointment_at from public.appointments order by id`)).rows;
        assert.deepEqual(afterAppt, beforeAppt, 'Appointments must never change');
        const repairs = (await c.query(`select * from public.medicine_schedule_repairs`)).rows;
        assert.equal(repairs.length, 3, 'All 3 medicines damaged by original 004 (set to now()) must be repaired and logged');
        const medsAfter = (await c.query(`select id, next_run_at, needs_schedule_review from public.medicines order by id`)).rows;
        for (const m of medsAfter) {
          assert.ok(m.next_run_at > new Date(), `Damaged med ${m.id} must be repaired to future valid slot`);
          assert.equal(m.needs_schedule_review, true, `Damaged med ${m.id} must be flagged for review`);
        }
        const doseCount = (await c.query(`select count(*)::int as cnt from public.dose_logs`)).rows[0].cnt;
        assert.equal(doseCount, 0, 'Zero false dose_logs created');
        schemaSignatures.path3 = await captureSchemaSignature(c);
      });
    });

    // Path 4: Sections 1 to 8 of broken 005 already ran -> fixed 005..006
    await test('Path 4: Partial broken 005 (sections 1-8) already ran -> fixed 005..006 succeeds', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path4_partial005');
      await db.withClient(async (c) => {
        for (const m of [m001, m002, m003, m004]) await applyMigrationInTx(c, m.sql);
        const partialIdx = broken005Sql.indexOf('-- 9. N9:');
        assert.ok(partialIdx > 0, 'Could not locate section 9 marker in broken 005');
        await applyMigrationInTx(c, broken005Sql.slice(0, partialIdx));
        await applyMigrationInTx(c, m005.sql);
        await applyMigrationInTx(c, m006.sql);
        await applyMigrationInTx(c, m007.sql);
        schemaSignatures.path4 = await captureSchemaSignature(c);
      });
    });

    // Path 5: Already at 006 -> apply 007 -> apply 007 a SECOND time (idempotent!)
    await test('Path 5: DB at 006 -> 007 applied twice changes zero data and stays identical', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path5_007_twice');
      await db.withClient(async (c) => {
        for (const m of [m001, m002, m003]) await applyMigrationInTx(c, m.sql);
        await seedExistingDataAt003(c);
        for (const m of [m004, m005, m006]) await applyMigrationInTx(c, m.sql);
        await applyMigrationInTx(c, m007.sql);

        // Insert a brand new future evening appointment AFTER 006/007 run
        await c.query(`
          insert into public.appointments (id, owner_user_id, patient_profile_id, hospital_name, reason, appointment_at, status)
          values (
            '50000000-0000-0000-0000-000000000099',
            '10000000-0000-0000-0000-000000000001',
            '20000000-0000-0000-0000-000000000001',
            'New Evening Clinic', 'Follow-up',
            (((now() at time zone 'Asia/Kolkata')::date + 15) + time '20:30') at time zone 'Asia/Kolkata',
            'upcoming'
          );
        `);

        const before = await capturePatientSnapshot(c);
        const repairCountBefore = (await c.query(`select count(*)::int as cnt from public.medicine_schedule_repairs`)).rows[0].cnt;

        // Second run of 006 + 007
        await applyMigrationInTx(c, m006.sql);
        await applyMigrationInTx(c, m007.sql);

        const after = await capturePatientSnapshot(c);
        const repairCountAfter = (await c.query(`select count(*)::int as cnt from public.medicine_schedule_repairs`)).rows[0].cnt;
        assert.deepEqual(after, before, 'Second run of 006 must not change any patient data');
        assert.equal(repairCountAfter, repairCountBefore, 'Second run of 006 must not add repair rows');
        const newApptFlag = (await c.query(`select needs_time_review from public.appointments where id = '50000000-0000-0000-0000-000000000099'`)).rows[0].needs_time_review;
        assert.equal(newApptFlag, false, 'Newly created evening appointment must NOT be flagged by second 006 run');
        schemaSignatures.path5 = await captureSchemaSignature(c);
      });
    });

    // Path 6: All files re-run on finished DB (continuing after any failure) -> 006 & 007 close every unsafe policy
    await test('Path 6 (R7): Re-running 001..007 on finished DB leaves ZERO unsafe policies', async () => {
      const db = await pgEnv.createDisposableDb('mnx_path6_replay');
      await db.withClient(async (c) => {
        for (const m of migrations) await applyMigrationInTx(c, m.sql);
        await seedExistingDataAt003(c);
        // Add a cancelled dose_log row to prove old 004 fails cleanly in its own tx
        await c.query(`
          insert into public.dose_logs (owner_user_id, patient_profile_id, medicine_id, scheduled_for, status, delivery_status)
          values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', now(), 'skipped', 'cancelled');
        `);

        // Re-run all files continuing past failures (simulating SQL Editor replay)
        for (const m of migrations) {
          try {
            await applyMigrationInTx(c, m.sql);
          } catch {
            // Expected for 004 when 'cancelled' exists; continue to 005 & 006!
          }
        }
        const sig = await captureSchemaSignature(c);
        assert.equal(sig.unsafePolicies.length, 0, `R7 FAIL: unsafe policies reopened: ${JSON.stringify(sig.unsafePolicies)}`);
        schemaSignatures.path6 = sig;
      });
    });

    // Path 7: Every path produces identical final tables, constraints, policies, and function permissions
    await test('Path 7: All 6 migration paths converge on IDENTICAL tables, constraints, policies, and function permissions', async () => {
      const base = schemaSignatures.path1;
      assert.ok(base, 'Path 1 signature missing');
      for (const key of ['path2', 'path3', 'path4', 'path5', 'path6']) {
        const cur = schemaSignatures[key];
        assert.ok(cur, `${key} signature missing`);
        assert.deepEqual(cur.tables, base.tables, `${key} tables differ from path1`);
        assert.deepEqual(cur.constraints, base.constraints, `${key} constraints differ from path1`);
        assert.deepEqual(cur.policies, base.policies, `${key} policies differ from path1`);
        assert.deepEqual(cur.funcPrivs, base.funcPrivs, `${key} function permissions differ from path1`);
      }
    });

    // Concurrency suite: 8 separate PostgreSQL connections!
    await test('Concurrency (8 connections): claim_due_medicines, recovery codes, reset tokens & share PINs', async () => {
      const db = await pgEnv.createDisposableDb('mnx_concurrency');
      await db.withClient(async (c) => {
        for (const m of migrations) await applyMigrationInTx(c, m.sql);
        await seedExistingDataAt003(c);
        // Set 4 medicines due
        await c.query(`
          update public.medicines set next_run_at = now() - interval '1 minute', dispatch_claimed_at = null;
          insert into public.recovery_codes (id, user_id, code_hash)
          values ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'rc-hash-1');
          insert into public.recovery_tokens (id, user_id, token_hash, purpose, expires_at)
          values ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'rt-hash-1', 'password_reset', now() + interval '15 minutes');
          insert into public.share_links (id, owner_user_id, patient_profile_id, token_hash, label, file_ids, max_views, expires_at)
          values ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'tok-conc', 'Conc Share', array['90000000-0000-0000-0000-000000000001']::uuid[], 5, now() + interval '1 hour');
        `);
      });

      const pool = await db.pool(10);
      try {
        // 1) 8 concurrent medicine claims -> exactly 3 unique claimed total, 0 duplicates
        const claimRes = await Promise.all(
          Array.from({ length: 8 }, () => pool.query(`select id from public.claim_due_medicines(50, 300)`)),
        );
        const claimedIds = claimRes.flatMap((r) => r.rows.map((x) => x.id));
        assert.equal(claimedIds.length, 3, `Expected 3 claims, got ${claimedIds.length}`);
        assert.equal(new Set(claimedIds).size, 3, 'Duplicate medicine claims detected!');

        // 2) 8 concurrent recovery_code consumes -> exactly 1 succeeds
        const rcRes = await Promise.all(
          Array.from({ length: 8 }, () =>
            pool.query(`select public.consume_recovery_code('10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001') as ok`),
          ),
        );
        assert.equal(rcRes.filter((r) => r.rows[0].ok).length, 1, 'Recovery code must succeed exactly once');

        // 3) 8 concurrent recovery_token consumes -> exactly 1 succeeds
        const rtRes = await Promise.all(
          Array.from({ length: 8 }, () =>
            pool.query(`select public.consume_recovery_token('10000000-0000-0000-0000-000000000001', 'rt-hash-1', 'password_reset') as ok`),
          ),
        );
        assert.equal(rtRes.filter((r) => r.rows[0].ok).length, 1, 'Recovery token must succeed exactly once');

        // 4) 8 concurrent share PIN attempt reservations -> EXACTLY 5 allowed!
        const pinRes = await Promise.all(
          Array.from({ length: 8 }, () =>
            pool.query(`select public.reserve_share_pin_attempt('80000000-0000-0000-0000-000000000001', 5) as r`),
          ),
        );
        const allowedCount = pinRes.filter((x) => x.rows[0].r.allowed === true).length;
        assert.equal(allowedCount, 5, `Expected exactly 5 allowed PIN reservations, got ${allowedCount}`);

        // 5) cleanup_expired_auth_artifacts records failed run without raising & prunes old job history (N9 + N11)
        await pool.query(`
          insert into public.scheduled_job_runs (job_name, status, started_at, finished_at)
          values
            ('dispatch_notifications', 'succeeded', now() - interval '10 days', now() - interval '10 days'),
            ('dispatch_notifications', 'failed', now() - interval '10 days', now() - interval '10 days'),
            ('dispatch_notifications', 'failed', now() - interval '95 days', now() - interval '95 days');
        `);
        await pool.query(`select public.cleanup_expired_auth_artifacts()`);
        const okOld = (await pool.query(`select count(*)::int as cnt from public.scheduled_job_runs where status = 'succeeded' and started_at < now() - interval '7 days'`)).rows[0].cnt;
        const fail10d = (await pool.query(`select count(*)::int as cnt from public.scheduled_job_runs where status = 'failed' and started_at between now() - interval '20 days' and now() - interval '5 days'`)).rows[0].cnt;
        const fail95d = (await pool.query(`select count(*)::int as cnt from public.scheduled_job_runs where status = 'failed' and started_at < now() - interval '90 days'`)).rows[0].cnt;
        assert.equal(okOld, 0, 'Succeeded runs > 7 days must be pruned (N11)');
        assert.equal(fail10d, 1, 'Failed runs < 90 days must be retained (N11)');
        assert.equal(fail95d, 0, 'Failed runs > 90 days must be pruned (N11)');

        // Force failure inside cleanup_expired_auth_artifacts and confirm failed row survives
        await pool.query(`alter table public.rate_limits rename to rate_limits_broken_test`);
        await pool.query(`select public.cleanup_expired_auth_artifacts()`);
        const failedCleanup = (await pool.query(`select status, error_message from public.scheduled_job_runs where job_name = 'hourly_cleanup' order by started_at desc limit 1`)).rows[0];
        assert.equal(failedCleanup.status, 'failed', 'Forced cleanup failure must commit status=failed (N9)');
        await pool.query(`alter table public.rate_limits_broken_test rename to rate_limits`);
      } finally {
        await pool.end();
      }
    });
  } finally {
    await pgEnv.stop();
  }

  console.log(`\nMigration & PG17 suite finished: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
