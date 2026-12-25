/**
 * End-to-end backup & restore round-trip test on REAL local PostgreSQL 17 (G11 / Section 6.3).
 * Hard Rule #2: Refuses any non-localhost host.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  startLocalPostgres,
  readMigrationFiles,
  applyMigrationInTx,
  assertLocalDatabaseHost,
} from './pg-local-harness.mjs';

const REPO_ROOT = process.cwd();
const TEST_KEY = 'synthetic-backup-key-for-local-test-only-12345';
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-backup-rt-'));

function runNode(script, args, envExtra) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', script), ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, BACKUP_ENCRYPTION_KEY: TEST_KEY, ...envExtra },
    encoding: 'utf8',
  });
}

function encryptBuf(buf) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(TEST_KEY, salt, 32);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([salt, iv, c.getAuthTag(), ct]);
}

async function main() {
  const migrations = readMigrationFiles(REPO_ROOT);
  const pgEnv = await startLocalPostgres();
  assertLocalDatabaseHost(pgEnv.host);

  try {
    const srcDb = await pgEnv.createDisposableDb('mnx_bkp_src');
    const dstDb = await pgEnv.createDisposableDb('mnx_bkp_dst');

    // Migrate both using tracked migrations 001-006
    for (const db of [srcDb, dstDb]) {
      await db.withClient(async (c) => {
        for (const m of migrations) await applyMigrationInTx(c, m.sql);
      });
    }

    // Seed synthetic patient + auth user + verified MFA factor + folder + file + medicine + appointment
    await srcDb.withClient(async (c) => {
      await c.query(`
        insert into auth.users (id, email, encrypted_password, email_confirmed_at)
        values ('11111111-1111-1111-1111-111111111111', 'backup-user@example.invalid', 'hash', now());
        insert into auth.mfa_factors (id, user_id, factor_type, status, friendly_name, secret)
        values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'totp', 'verified', 'Phone', 'SYNTHETICSECRET');
        insert into public.accounts (user_id, email, timezone, adult_attested_at, dpdp_consented_at)
        values ('11111111-1111-1111-1111-111111111111', 'backup-user@example.invalid', 'Asia/Kolkata', now(), now());
        insert into public.patient_profiles (id, owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
        values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'MNX-BKUP-2222', 'self', 'Backup Patient', '1991-03-14', 'female', 'A+');
        insert into public.folders (id, owner_user_id, patient_profile_id, name)
        values ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Cardiology');
        insert into public.medical_files (id, owner_user_id, patient_profile_id, folder_id, original_name, display_name, mime_type, size_bytes, storage_key, upload_state)
        values ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444', 'ecg.pdf', 'ecg.pdf', 'application/pdf', 2048, '11111111-1111-1111-1111-111111111111/33333333-3333-3333-3333-333333333333/55555555-5555-5555-5555-555555555555.pdf', 'active');
        insert into public.medicines (id, owner_user_id, patient_profile_id, folder_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at)
        values ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444', 'Test Med', '1 tab', array['20:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', now() + interval '1 day');
      `);
    });

    const dbBackupPath = path.join(TMP_DIR, 'db-backup.json.enc');
    const bkpRes = runNode('backup-db.mjs', ['--out', dbBackupPath], { BACKUP_DATABASE_URL: srcDb.url });
    assert.equal(bkpRes.status, 0, `backup-db failed: ${bkpRes.stderr}\n${bkpRes.stdout}`);
    console.log('PASS: Encrypted data-only DB backup created (public + auth.users + auth.mfa_factors).');

    // Dry-run verification (default)
    const dryRes = runNode('restore-backup.mjs', ['--file', dbBackupPath], {});
    assert.equal(dryRes.status, 0, `dry-run failed: ${dryRes.stderr}`);
    assert.ok(dryRes.stdout.includes('DRY-RUN VERIFIED DB'));
    console.log('PASS: Restore defaults to dry-run and verifies backup SHA-256 checksums.');

    // Refuse non-empty target!
    const nonEmptyRes = runNode('restore-backup.mjs', ['--file', dbBackupPath, '--restore-db', '--apply'], {
      RESTORE_DATABASE_URL: srcDb.url,
    });
    assert.notEqual(nonEmptyRes.status, 0, 'Restore MUST refuse a non-empty target!');
    assert.ok(nonEmptyRes.stderr.includes('not empty'));
    console.log('PASS: Restore strictly refuses non-empty target database.');

    // Full restore into clean migrated DB
    const restoreRes = runNode('restore-backup.mjs', ['--file', dbBackupPath, '--restore-db', '--apply'], {
      RESTORE_DATABASE_URL: dstDb.url,
    });
    assert.equal(restoreRes.status, 0, `restore failed: ${restoreRes.stderr}\n${restoreRes.stdout}`);
    assert.ok(restoreRes.stdout.includes('RESTORED & VERIFIED DB'));
    console.log('PASS: Full DB round-trip restore into empty migrated PG17 verified (row counts + SHA-256 + 0 unsafe policies).');

    // Confirm MFA factor & storage_used_bytes survived verbatim and deletion queue stayed empty
    await dstDb.withClient(async (c) => {
      const mfaCnt = (await c.query(`select count(*)::int as cnt from auth.mfa_factors`)).rows[0].cnt;
      const acctBytes = (await c.query(`select storage_used_bytes::bigint as b from public.accounts`)).rows[0].b;
      const delQCnt = (await c.query(`select count(*)::int as cnt from public.storage_deletion_queue`)).rows[0].cnt;
      assert.equal(mfaCnt, 1, 'auth.mfa_factors must be restored');
      assert.equal(Number(acctBytes), 2048, 'accounts.storage_used_bytes preserved');
      assert.equal(delQCnt, 0, 'storage_deletion_queue must remain empty');
    });
    console.log('PASS: Restored auth.mfa_factors, storage_used_bytes, and empty deletion queue verified.');

    // Encrypted file backup manifest verification (valid passes, missing fails non-zero)
    const filesDir = path.join(TMP_DIR, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    const rawPdf = Buffer.from('%PDF-1.4 synthetic medical report');
    const shaPdf = crypto.createHash('sha256').update(rawPdf).digest('hex');
    fs.writeFileSync(path.join(filesDir, 'doc1.enc'), encryptBuf(rawPdf));
    const manifestPath = path.join(TMP_DIR, 'manifest.json.enc');
    fs.writeFileSync(
      manifestPath,
      encryptBuf(
        Buffer.from(
          JSON.stringify({
            createdAt: new Date().toISOString(),
            items: [
              { id: 'doc1', storage_bucket: 'medical-records', storage_key: 'a/b/doc1.pdf', mime_type: 'application/pdf', sha256: shaPdf, encrypted_file: 'doc1.enc', status: 'backed_up' },
            ],
          }),
        ),
      ),
    );
    const okFilesRes = runNode('restore-backup.mjs', ['--manifest', manifestPath, '--files-dir', filesDir], {});
    assert.equal(okFilesRes.status, 0, okFilesRes.stderr);
    console.log('PASS: Encrypted file manifest verification succeeds with matching SHA-256.');

    // Tamper/missing file must fail non-zero!
    fs.rmSync(path.join(filesDir, 'doc1.enc'));
    const missingFileRes = runNode('restore-backup.mjs', ['--manifest', manifestPath, '--files-dir', filesDir], {});
    assert.notEqual(missingFileRes.status, 0, 'Missing file must exit non-zero!');
    console.log('PASS: Missing encrypted file causes non-zero exit (honest incomplete restore).');
  } finally {
    await pgEnv.stop();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
