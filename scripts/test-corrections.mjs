import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CRITICAL_REMINDER_VALIDITY_MS,
  evaluateDoseRetry,
  getNextRetryBackoffMinutes,
  MAX_TOTAL_ATTEMPTS,
} from '../supabase/functions/_shared/reminder-rules.ts';
import { createRequire } from 'node:module';
const _req = createRequire(import.meta.url);
const _zipTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-zip-t-'));
fs.writeFileSync(
  path.join(_zipTmp, 'z.ts'),
  fs
    .readFileSync(path.join(process.cwd(), 'src/lib/domain/reminder-policy.ts'), 'utf8')
    .replace(/export \{[\s\S]*?;\s*/, ''),
);
fs.writeFileSync(
  path.join(_zipTmp, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'CommonJS', outDir: path.join(_zipTmp, 'out'), skipLibCheck: true, strict: false },
    include: ['z.ts'],
  }),
);
spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsc', '-p', path.join(_zipTmp, 'tsconfig.json')], { stdio: 'pipe', shell: true });
const { allocateUniqueZipEntryName } = _req(path.join(_zipTmp, 'out/z.js'));
fs.rmSync(_zipTmp, { recursive: true, force: true });

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const NOW_ISO = '2027-01-10T14:30:00.000Z';
const NOW_MS = new Date(NOW_ISO).getTime();

// ============================================================================
// N2: Patient answers are ALWAYS authoritative (never resend / overwrite)
// ============================================================================
test('N2: Taken, Skipped, Missed, Snoozed immediately cancel retries', () => {
  for (const status of ['taken', 'skipped', 'missed', 'snoozed']) {
    const res = evaluateDoseRetry({
      patientDoseStatus: status,
      medicineExists: true,
      medicineStatus: 'active',
      medicineRemindersEnabled: true,
      pushEnabled: true,
      scheduledForIso: NOW_ISO,
      attemptsAlreadyMade: 1,
      nowMs: NOW_MS + 5 * 60_000,
    });
    assert.equal(res.action, 'cancel', `Expected cancel for status=${status}`);
    assert.equal(res.reason, 'patient_already_responded');
  }
});

// ============================================================================
// N6: Paused / stopped / deleted medicines & disabled reminders cancel retries
// ============================================================================
test('N6: Deleted, paused, stopped medicines & disabled reminders cancel retries', () => {
  const base = {
    patientDoseStatus: 'unconfirmed',
    medicineExists: true,
    medicineStatus: 'active',
    medicineRemindersEnabled: true,
    pushEnabled: true,
    scheduledForIso: NOW_ISO,
    attemptsAlreadyMade: 1,
    nowMs: NOW_MS + 5 * 60_000,
  };

  assert.equal(evaluateDoseRetry({ ...base, medicineExists: false }).action, 'cancel');
  assert.equal(evaluateDoseRetry({ ...base, medicineStatus: 'paused' }).action, 'cancel');
  assert.equal(evaluateDoseRetry({ ...base, medicineStatus: 'stopped' }).action, 'cancel');
  assert.equal(evaluateDoseRetry({ ...base, medicineRemindersEnabled: false }).action, 'cancel');
  assert.equal(evaluateDoseRetry({ ...base, pushEnabled: false }).action, 'cancel');
  assert.equal(evaluateDoseRetry(base).action, 'send');
});

// ============================================================================
// G5: Retry policy (5m -> 15m -> 45m), max 4 attempts, 4-hour validity window
// ============================================================================
test('G5: Retry backoff schedule is strictly 5m -> 15m -> 45m -> stop', () => {
  assert.equal(MAX_TOTAL_ATTEMPTS, 4);
  assert.equal(getNextRetryBackoffMinutes(1), 5);
  assert.equal(getNextRetryBackoffMinutes(2), 15);
  assert.equal(getNextRetryBackoffMinutes(3), 45);
  assert.equal(getNextRetryBackoffMinutes(4), null);
});

test('G5: 4-hour validity window & max attempts enforced', () => {
  const base = {
    patientDoseStatus: 'unconfirmed',
    medicineExists: true,
    medicineStatus: 'active',
    medicineRemindersEnabled: true,
    pushEnabled: true,
    scheduledForIso: NOW_ISO,
    attemptsAlreadyMade: 1,
  };

  // 3h59m later -> still valid
  assert.equal(evaluateDoseRetry({ ...base, nowMs: NOW_MS + CRITICAL_REMINDER_VALIDITY_MS - 60_000 }).action, 'send');
  // 4h01m later -> expired
  assert.equal(evaluateDoseRetry({ ...base, nowMs: NOW_MS + CRITICAL_REMINDER_VALIDITY_MS + 60_000 }).action, 'expire');
  // Attempt 4 already made -> expired
  assert.equal(evaluateDoseRetry({ ...base, attemptsAlreadyMade: 4, nowMs: NOW_MS + 60_000 }).action, 'expire');
});

// ============================================================================
// G12: Collision-safe ZIP naming (`a.pdf`, `a (2).pdf`, `a.pdf`, `A.PDF`)
// ============================================================================
test('G12: Collision-safe ZIP entry naming preserves every duplicate & pre-numbered file', () => {
  const used = new Set();
  const names = ['a.pdf', 'a (2).pdf', 'a.pdf', 'A.PDF', 'a (3).pdf', 'report'].map((n) =>
    allocateUniqueZipEntryName(n, used),
  );
  // All 6 entries MUST be distinct case-insensitively!
  const lower = new Set(names.map((n) => n.toLowerCase()));
  assert.equal(lower.size, 6, `Collision occurred in: ${names.join(', ')}`);
  assert.deepEqual(names, ['a.pdf', 'a (2).pdf', 'a (3).pdf', 'A (4).PDF', 'a (3) (2).pdf', 'report']);
});

// ============================================================================
// G11: Full Encrypted Files Manifest + SHA-256 Restore Verification Drill
// ============================================================================
test('G11: Files manifest restore detects intact, missing, and corrupted backups honestly', () => {
  const pass = 'backup-test-passphrase-2027';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-files-restore-'));
  const filesDir = path.join(dir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });

  function enc(buf) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(pass, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(buf), cipher.final()]);
    return Buffer.concat([salt, iv, cipher.getAuthTag(), ct]);
  }

  try {
    const f1 = Buffer.from('%PDF-1.7 sample prescription');
    const f2 = Buffer.from('sample blood report data');
    fs.writeFileSync(path.join(filesDir, '1.enc'), enc(f1));
    fs.writeFileSync(path.join(filesDir, '2.enc'), enc(f2));

    const manifest = {
      createdAt: NOW_ISO,
      items: [
        {
          id: '1',
          storage_bucket: 'medical-records',
          storage_key: 'u/p/1.pdf',
          mime_type: 'application/pdf',
          sha256: crypto.createHash('sha256').update(f1).digest('hex'),
          encrypted_file: '1.enc',
          status: 'backed_up',
        },
        {
          id: '2',
          storage_bucket: 'medical-records',
          storage_key: 'u/p/2.pdf',
          mime_type: 'application/pdf',
          sha256: crypto.createHash('sha256').update(f2).digest('hex'),
          encrypted_file: '2.enc',
          status: 'backed_up',
        },
      ],
    };

    const manifestPath = path.join(dir, 'manifest.json.enc');
    fs.writeFileSync(manifestPath, enc(Buffer.from(JSON.stringify(manifest))));

    // 1. Intact backup MUST pass
    const ok = spawnSync(
      process.execPath,
      ['scripts/restore-backup.mjs', '--manifest', manifestPath, '--files-dir', filesDir, '--dry-run'],
      { env: { ...process.env, BACKUP_ENCRYPTION_KEY: pass }, encoding: 'utf8' },
    );
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /verified=2 .*missing=0 corrupted=0/);

    // 2. Corrupted byte MUST fail non-zero!
    const orig2 = fs.readFileSync(path.join(filesDir, '2.enc'));
    const corrupted = Buffer.from(orig2);
    corrupted[corrupted.length - 1] ^= 0xff;
    fs.writeFileSync(path.join(filesDir, '2.enc'), corrupted);
    const bad = spawnSync(
      process.execPath,
      ['scripts/restore-backup.mjs', '--manifest', manifestPath, '--files-dir', filesDir, '--dry-run'],
      { env: { ...process.env, BACKUP_ENCRYPTION_KEY: pass }, encoding: 'utf8' },
    );
    assert.notEqual(bad.status, 0, 'Corrupted backup MUST fail');
    assert.match(bad.stderr + bad.stdout, /corrupted=1/);

    // 3. Missing file MUST fail non-zero!
    fs.rmSync(path.join(filesDir, '2.enc'));
    const miss = spawnSync(
      process.execPath,
      ['scripts/restore-backup.mjs', '--manifest', manifestPath, '--files-dir', filesDir, '--dry-run'],
      { env: { ...process.env, BACKUP_ENCRYPTION_KEY: pass }, encoding: 'utf8' },
    );
    assert.notEqual(miss.status, 0, 'Missing file backup MUST fail');
    assert.match(miss.stderr + miss.stdout, /missing=1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Structural checks for N1, N3, N4, N5, N7, N8, N9, N10, F4, F7, F8, G2, G10
// ============================================================================
test('N3: Migrations 004 & 005 never set active medicines next_run_at = now()', () => {
  for (const m of [
    'supabase/migrations/20261225000001_stage1_security_and_reliability.sql',
    'supabase/migrations/20261225000002_stage1_corrections.sql',
  ]) {
    const sql = fs
      .readFileSync(m, 'utf8')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');
    assert.equal(/set\s+next_run_at\s*=\s*now\(\)/i.test(sql), false, `False immediate dose update in ${m}`);
  }
});

test('N5: Dashboard, Appointments, Medicines, Summary pass explicit timeZone', () => {
  assert.match(fs.readFileSync('src/app/(app)/dashboard/page.tsx', 'utf8'), /timeZone:\s*userTimeZone|formatLocaleDateTime\([^)]*userTimeZone\)/);
  assert.match(fs.readFileSync('src/app/(app)/summary/page.tsx', 'utf8'), /timeZone=\{auth\.timezone\}/);
  assert.match(fs.readFileSync('src/components/features/SummaryClient.tsx', 'utf8'), /timeZone,\s*dateStyle:/);
  assert.match(fs.readFileSync('src/components/features/AppointmentsClient.tsx', 'utf8'), /timeZone,\s*dateStyle:/);
});

test('N1/N4/N7/N8/N9/N10/F4/F7/F8/G2/G10: Required safeguards present in live code', () => {
  // N1 dynamic CSP layout
  assert.match(fs.readFileSync('src/app/layout.tsx', 'utf8'), /export const dynamic = 'force-dynamic'/);
  // N4 / F4 fail closed on MFA lookup error
  assert.match(fs.readFileSync('src/app/api/auth/login/route.ts', 'utf8'), /aalErr \|\| factorsErr/);
  // F8 no unsigned mnx_recovery_ok cookie
  const callbackCode = fs
    .readFileSync('src/app/api/auth/callback/route.ts', 'utf8')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//'))
    .join('\n');
  assert.equal(callbackCode.includes('mnx_recovery_ok'), false);
  assert.match(fs.readFileSync('src/app/api/auth/reset-password/route.ts', 'utf8'), /consume_recovery_token/);
  // F7 atomic recovery code consumption
  assert.match(fs.readFileSync('src/app/api/auth/mfa/verify/route.ts', 'utf8'), /consume_recovery_code/);
  // N7/N8 Edge Function atomic claiming + partial_failure (in shared handler)
  const edge = fs.readFileSync('supabase/functions/_shared/dispatch-handler.ts', 'utf8');
  assert.match(edge, /claim_due_medicines/);
  assert.match(edge, /claim_due_dose_retries/);
  assert.match(edge, /claim_due_appointments/);
  assert.match(edge, /partial_failure/);
  // N9 / N10 migration 005
  const m5 = fs.readFileSync('supabase/migrations/20261225000002_stage1_corrections.sql', 'utf8');
  assert.match(m5, /drop policy if exists "folders_all_own"/);
  assert.match(m5, /NO RAISE here so this failure record COMMITS/);
  // G2 /api/health never returns 200 when unconfigured/stale
  assert.match(fs.readFileSync('src/app/api/health/route.ts', 'utf8'), /status: healthy \? 200 : 503/);
  // G10 export pagination + strict error checking
  assert.match(fs.readFileSync('src/app/api/account/export/route.ts', 'utf8'), /fetchAllRows/);
});

console.log(`\nAll ${passed} Stage 1 correction behavioural & integrity tests passed.`);
