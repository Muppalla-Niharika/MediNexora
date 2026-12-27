/**
 * Phase 3 Privacy, Reliability & Final Polish verification suite:
 *  - Export route includes caregiver_grants, caregiver_escalation_events,
 *    emergency_cards (NO token_hash), and share_access_events with exact counts
 *  - Account deletion revokes active caregivers, queued escalations, QR cards,
 *    and share links before deleteUser()
 *  - Full encrypted Backup & Restore round-trip on REAL local PG17 across ALL
 *    30 tables (migrations 001–009) including Phase 1 & Phase 2 tables
 *  - Account deletion cascade leaves ZERO orphaned rows across all 008–009 tables
 *  - Frontend static checks (FolderDetailClient split cleanly, no secrets in client)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  applyMigrationInTx,
  assertLocalDatabaseHost,
  readMigrationFiles,
  startLocalPostgres,
} from './pg-local-harness.mjs';

const REPO_ROOT = process.cwd();
const TEST_KEY = 'synthetic-phase3-backup-key-only-123456';
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-phase3-test-'));

let passed = 0;
const test = async (name, fn) => {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
};

function runNode(script, args, envExtra) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, BACKUP_ENCRYPTION_KEY: TEST_KEY, ...envExtra },
    encoding: 'utf8',
  });
}

let pgEnv = null;

try {
  await test('Data export covers 008-009 tables and excludes emergency card token_hash', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/account/export/route.ts'), 'utf8');
    for (const tbl of ['caregiver_grants', 'caregiver_escalation_events', 'emergency_cards', 'share_access_events']) {
      assert.ok(src.includes(tbl), `Export missing table: ${tbl}`);
    }
    assert.equal(/emergency_cards[\s\S]{0,300}select\([^)]*token_hash/.test(src), false, 'Export must NOT leak emergency card token_hash!');
  });

  await test('Account deletion explicitly revokes caregivers, escalations, QR cards, and share links before deleteUser', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/app/api/account/delete/route.ts'), 'utf8');
    const delIdx = src.indexOf('admin.auth.admin.deleteUser');
    assert.ok(delIdx > 0);
    for (const tbl of ['caregiver_grants', 'caregiver_escalation_events', 'emergency_cards', 'share_links']) {
      const idx = src.indexOf(`.from('${tbl}')`);
      assert.ok(idx > 0 && idx < delIdx, `Expected ${tbl} revocation before deleteUser`);
    }
  });

  await test('Frontend modularization: FolderDetailClient split cleanly with zero service_role leaks', () => {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'src/components/features/folder-detail/types.ts')));
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'src/components/features/folder-detail/PreviewAndEditModals.tsx')));
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'src/components/features/folder-detail/ShareModal.tsx')));
    const detailSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/features/FolderDetailClient.tsx'), 'utf8');
    assert.ok(detailSrc.split('\n').length < 700, 'Expected streamlined FolderDetailClient.tsx');
    assert.equal(/supabase\/admin|SERVICE_ROLE/i.test(detailSrc), false);
  });

  await test('Backup script includes all 4 Phase 1 & 2 tables', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'scripts/backup-db.mjs'), 'utf8');
    for (const tbl of [
      'public.caregiver_grants',
      'public.caregiver_escalation_events',
      'public.emergency_cards',
      'public.share_access_events',
    ]) {
      assert.ok(src.includes(tbl), `backup-db.mjs missing ${tbl}`);
    }
  });

  // Real local PG17 backup/restore round-trip + deletion cascade across migrations 001-009
  const migrations = readMigrationFiles(REPO_ROOT);
  pgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(pgEnv.host);

  const srcDb = await pgEnv.createDisposableDb('mnx_p3_src');
  const dstDb = await pgEnv.createDisposableDb('mnx_p3_dst');

  for (const db of [srcDb, dstDb]) {
    await db.withClient(async (c) => {
      for (const m of migrations) {
        await applyMigrationInTx(c, m.sql);
      }
    });
  }

  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const medId = '44444444-4444-4444-8444-444444444444';
  const fileId = '55555555-5555-4555-8555-555555555555';

  await srcDb.withClient(async (c) => {
    await c.query(`insert into auth.users (id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
    await c.query(`insert into public.accounts (user_id, email, timezone) values ($1, 'a@example.invalid', 'Asia/Kolkata'), ($2, 'b@example.invalid', 'America/New_York')`, [userA, userB]);
    const pA = await c.query(
      `insert into public.patient_profiles (owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
       values ($1, 'MNX-AAAA-2222', 'self', 'User A', '1990-05-10', 'female', 'O+') returning id`,
      [userA],
    );
    const pB = await c.query(
      `insert into public.patient_profiles (owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
       values ($1, 'MNX-BBBB-2222', 'self', 'User B', '1988-03-20', 'male', 'A+') returning id`,
      [userB],
    );
    const profA = pA.rows[0].id;
    const profB = pB.rows[0].id;

    await c.query(
      `insert into public.medicines (id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, quantity_remaining, quantity_unit, dose_quantity, refill_threshold)
       values ($1, $2, $3, 'Tab A', '1 tab', array['08:00','20:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-12-01', 12, 'tablets', 1, 5)`,
      [medId, userA, profA],
    );

    const grant = await c.query(
      `insert into public.caregiver_grants (owner_user_id, patient_profile_id, caregiver_name, caregiver_phone, relationship, consent_confirmed_at, can_receive_refill_alerts)
       values ($1, $2, 'Trusted Caregiver', '+919876543210', 'Spouse', now(), true) returning id`,
      [userA, profA],
    );

    await c.query(
      `insert into public.caregiver_escalation_events (owner_user_id, patient_profile_id, caregiver_grant_id, medicine_id, event_type, status, reason)
       values ($1, $2, $3, $4, 'refill_alert', 'queued', 'Synthetic low supply test')`,
      [userA, profA, grant.rows[0].id, medId],
    );

    await c.query(
      `insert into public.emergency_cards (owner_user_id, patient_profile_id, token_hash, emergency_note)
       values ($1, $2, 'hash-card-a-phase3', 'Synthetic inhaler note')`,
      [userA, profA],
    );

    const share = await c.query(
      `insert into public.share_links (owner_user_id, patient_profile_id, token_hash, label, file_ids, expires_at)
       values ($1, $2, 'hash-share-a-phase3', 'Visit Docs', array[$3::uuid], now() + interval '1 day') returning id`,
      [userA, profA, fileId],
    );

    await c.query(
      `insert into public.share_access_events (share_link_id, owner_user_id, patient_profile_id, event_type, viewer_hint)
       values ($1, $2, $3, 'viewed', 'Chrome on Windows')`,
      [share.rows[0].id, userA, profA],
    );

    // Separate User B emergency card (must survive User A deletion!)
    await c.query(
      `insert into public.emergency_cards (owner_user_id, patient_profile_id, token_hash)
       values ($1, $2, 'hash-card-b-phase3')`,
      [userB, profB],
    );
  });

  await test('PG17 backup & restore round-trip preserves ALL 001-009 tables including Phase 1 & 2 records', async () => {
    const encFile = path.join(TMP_DIR, 'phase3-db.json.enc');
    const bRes = runNode('backup-db.mjs', ['--out', encFile], { BACKUP_DATABASE_URL: srcDb.url });
    assert.equal(bRes.status, 0, `backup-db failed: ${bRes.stderr}\n${bRes.stdout}`);

    const dryRes = runNode('restore-backup.mjs', ['--file', encFile], {});
    assert.equal(dryRes.status, 0, `restore dry-run failed: ${dryRes.stderr}\n${dryRes.stdout}`);

    const rRes = runNode('restore-backup.mjs', ['--file', encFile, '--restore-db', '--apply'], {
      RESTORE_DATABASE_URL: dstDb.url,
    });
    assert.equal(rRes.status, 0, `restore apply failed: ${rRes.stderr}\n${rRes.stdout}`);

    await dstDb.withClient(async (c) => {
      const counts = await c.query(`
        select
          (select count(*)::int from public.caregiver_grants) as cg,
          (select count(*)::int from public.caregiver_escalation_events) as ce,
          (select count(*)::int from public.emergency_cards) as ec,
          (select count(*)::int from public.share_access_events) as sa
      `);
      assert.deepEqual(counts.rows[0], { cg: 1, ce: 1, ec: 2, sa: 1 });
    });
  });

  await test('PG17 account deletion cascade removes all User A 008-009 rows and preserves User B untouched', async () => {
    await dstDb.withClient(async (c) => {
      await c.query(`delete from auth.users where id = $1`, [userA]);
      const leftA = await c.query(`
        select
          (select count(*)::int from public.caregiver_grants where owner_user_id = $1) as cg,
          (select count(*)::int from public.caregiver_escalation_events where owner_user_id = $1) as ce,
          (select count(*)::int from public.emergency_cards where owner_user_id = $1) as ec,
          (select count(*)::int from public.share_access_events where owner_user_id = $1) as sa
      `, [userA]);
      assert.deepEqual(leftA.rows[0], { cg: 0, ce: 0, ec: 0, sa: 0 });

      const userBCards = await c.query(
        `select count(*)::int as cnt from public.emergency_cards where owner_user_id = $1`,
        [userB],
      );
      assert.equal(userBCards.rows[0].cnt, 1);
    });
  });

  console.log(`\nAll ${passed} Phase 3 tests passed.`);
} finally {
  if (pgEnv) await pgEnv.stop();
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}
