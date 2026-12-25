import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  addCalendarDays,
  computeNextMedicineRunUtc,
  computeUpcomingDoseSlots,
  isValidTimeZone,
  isWithinQuietHours,
  utcIsoToZonedDateTime,
  zonedDateTimeToUtcIso,
} from '../src/lib/domain/schedule.ts';
import { isValidStorageKeyForOwner } from '../src/lib/security/storage-path.ts';
import { isAllowedPushEndpoint } from '../src/lib/security/push-validation.ts';
import {
  calculateExactAge,
  isAdult18Plus,
  isMinor0To17,
  isTeen15To17,
} from '../src/lib/domain/age.ts';
import {
  detectMimeFromMagicBytes,
  sanitizeDisplayFileName,
  validateFileSizeForMime,
} from '../src/lib/security/file-validation.ts';
import { generatePatientId, hashSecret, verifySecret } from '../src/lib/security/crypto.ts';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// ============================================================================
// 1. G1: Exhaustive Scheduling & Timezone Tests
// ============================================================================
test('G1: Every single hour 00:00..23:00 round-trips identically in Asia/Kolkata', () => {
  for (let h = 0; h < 24; h++) {
    const timeStr = `${String(h).padStart(2, '0')}:00`;
    const utcIso = zonedDateTimeToUtcIso('2027-01-10', timeStr, 'Asia/Kolkata');
    const back = utcIsoToZonedDateTime(utcIso, 'Asia/Kolkata');
    assert.equal(back.dateStr, '2027-01-10', `Date mismatch at ${timeStr}`);
    assert.equal(back.timeStr, timeStr, `Time mismatch at ${timeStr}`);
  }
});

test('G1: IST boundary times 18:29, 18:30, 19:00, 20:00, 23:59 stay on exact date', () => {
  assert.equal(zonedDateTimeToUtcIso('2027-01-10', '18:29', 'Asia/Kolkata'), '2027-01-10T12:59:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-01-10', '18:30', 'Asia/Kolkata'), '2027-01-10T13:00:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-01-10', '19:00', 'Asia/Kolkata'), '2027-01-10T13:30:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-01-10', '20:00', 'Asia/Kolkata'), '2027-01-10T14:30:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-01-10', '23:59', 'Asia/Kolkata'), '2027-01-10T18:29:00.000Z');
});

test('G1: Daily 8 PM tablet fires every single day (not every second day)', () => {
  // At 19:00 IST on Jan 10 (13:30 UTC), next run MUST be Jan 10 20:00 IST (14:30 UTC)
  const first = computeNextMedicineRunUtc({
    now: new Date('2027-01-10T13:30:00.000Z'),
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
  });
  assert.equal(first, '2027-01-10T14:30:00.000Z');

  // After Jan 10 20:00 IST fires, next run MUST be Jan 11 20:00 IST (14:30 UTC)
  const second = computeNextMedicineRunUtc({
    now: new Date('2027-01-10T14:30:01.000Z'),
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
  });
  assert.equal(second, '2027-01-11T14:30:00.000Z');
});

test('G1: Twice-daily 8 AM + 8 PM tablet fires both slots in order every day', () => {
  const afterMorning = computeNextMedicineRunUtc({
    now: new Date('2027-01-10T02:31:00.000Z'), // 08:01 IST
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['08:00', '20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
  });
  assert.equal(afterMorning, '2027-01-10T14:30:00.000Z'); // same day 20:00 IST

  const afterEvening = computeNextMedicineRunUtc({
    now: new Date('2027-01-10T14:31:00.000Z'), // 20:01 IST
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['08:00', '20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
  });
  assert.equal(afterEvening, '2027-01-11T02:30:00.000Z'); // next day 08:00 IST
});

test('G1: Midnight, month, leap-year, year boundaries & end date stop', () => {
  assert.equal(addCalendarDays('2027-01-31', 1), '2027-02-01');
  assert.equal(addCalendarDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addCalendarDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addCalendarDays('2028-02-29', 1), '2028-03-01');
  assert.equal(addCalendarDays('2027-12-31', 1), '2028-01-01');

  const stopped = computeNextMedicineRunUtc({
    now: new Date('2027-01-31T15:00:00.000Z'),
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  });
  assert.equal(stopped, null);

  const slots = computeUpcomingDoseSlots({
    now: new Date('2027-01-31T01:00:00.000Z'),
    timeZone: 'Asia/Kolkata',
    timesOfDay: ['08:00', '20:00'],
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startDate: '2027-01-01',
    daysAhead: 1,
  });
  assert.equal(slots.length, 4);
  assert.equal(slots[1].scheduledForIso, '2027-01-31T14:30:00.000Z');
  assert.equal(slots[2].localDate, '2027-02-01');
});

test('G1: Multiple timezones including DST transitions (New York, London, Tokyo, Sydney)', () => {
  assert.equal(isValidTimeZone('America/New_York'), true);
  assert.equal(isValidTimeZone('Not/A_Zone'), false);

  // America/New_York: EST (UTC-5) in Jan vs EDT (UTC-4) in Jul
  assert.equal(zonedDateTimeToUtcIso('2027-01-15', '20:00', 'America/New_York'), '2027-01-16T01:00:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-07-15', '20:00', 'America/New_York'), '2027-07-16T00:00:00.000Z');

  // Europe/London: GMT (UTC+0) in Jan vs BST (UTC+1) in Jul
  assert.equal(zonedDateTimeToUtcIso('2027-01-15', '20:00', 'Europe/London'), '2027-01-15T20:00:00.000Z');
  assert.equal(zonedDateTimeToUtcIso('2027-07-15', '20:00', 'Europe/London'), '2027-07-15T19:00:00.000Z');

  // Asia/Tokyo (UTC+9): 20:00 JST = 11:00 UTC same day
  assert.equal(zonedDateTimeToUtcIso('2027-01-15', '20:00', 'Asia/Tokyo'), '2027-01-15T11:00:00.000Z');

  // Australia/Sydney: AEDT (UTC+11) in Jan
  assert.equal(zonedDateTimeToUtcIso('2027-01-15', '20:00', 'Australia/Sydney'), '2027-01-15T09:00:00.000Z');
});

// ============================================================================
// 2. F1: Storage Path Traversal & Cross-Owner Protection
// ============================================================================
const OWNER_A = '11111111-1111-1111-1111-111111111111';
const OWNER_B = '22222222-2222-2222-2222-222222222222';
const PROF_A = '33333333-3333-3333-3333-333333333333';
const FILE_UUID = '44444444-4444-4444-4444-444444444444';

test('F1: Valid storage key accepted, traversal & cross-owner keys rejected', () => {
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}/${PROF_A}/${FILE_UUID}.pdf`), true);
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}/${PROF_A}/${FILE_UUID}.webp`), true);
  // Path traversal attack from audit F1!
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}/${PROF_A}/../${OWNER_B}/${PROF_A}/${FILE_UUID}.pdf`), false);
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `x/../${OWNER_B}/${PROF_A}/${FILE_UUID}.pdf`), false);
  // Cross-owner prefix
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_B}/${PROF_A}/${FILE_UUID}.pdf`), false);
  // Backslash, double slash, bad extension, non-UUID filename
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}\\${PROF_A}\\${FILE_UUID}.pdf`), false);
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}//${PROF_A}/${FILE_UUID}.pdf`), false);
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}/${PROF_A}/${FILE_UUID}.svg`), false);
  assert.equal(isValidStorageKeyForOwner(OWNER_A, PROF_A, `${OWNER_A}/${PROF_A}/report.pdf`), false);
});

// ============================================================================
// 3. F11: Push Endpoint SSRF Allowlist
// ============================================================================
test('F11: Push endpoint validation allows only HTTPS browser push services', () => {
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123'), true);
  assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'), true);
  assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(isAllowedPushEndpoint('https://wns2-db5p.notify.windows.com/w/?token=1'), true);
  // SSRF / bad protocol attacks
  assert.equal(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc123'), false);
  assert.equal(isAllowedPushEndpoint('http://127.0.0.1:8080/internal'), false);
  assert.equal(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedPushEndpoint('https://evil.example.com/hook'), false);
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc'), false);
  assert.equal(isAllowedPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc'), false);
});

// ============================================================================
// 4. G11: Encrypted Backup & Restore Round-Trip Verification
// ============================================================================
test('G11: AES-256-GCM backup encryption decrypts cleanly & rejects wrong key', () => {
  const pass = 'test-passphrase-strong-12345';
  const rows = [{ id: '1', ok: true }];
  const hash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const payload = Buffer.from(
    JSON.stringify({
      format: 'medinexora-data-backup-v2',
      createdAt: new Date().toISOString(),
      counts: { 'public.system_settings': rows.length },
      checksums: { 'public.system_settings': hash },
      tables: { 'public.system_settings': rows },
    }),
  );
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  const tmpFile = path.join(os.tmpdir(), `mnx-backup-test-${Date.now()}.enc`);
  fs.writeFileSync(tmpFile, Buffer.concat([salt, iv, tag, ct]));

  try {
    const okRun = spawnSync(
      process.execPath,
      ['scripts/restore-backup.mjs', '--file', tmpFile, '--dry-run'],
      { env: { ...process.env, BACKUP_ENCRYPTION_KEY: pass }, encoding: 'utf8' },
    );
    assert.equal(okRun.status, 0, okRun.stderr);
    assert.match(okRun.stdout, /DRY-RUN VERIFIED DB:/);

    const badRun = spawnSync(
      process.execPath,
      ['scripts/restore-backup.mjs', '--file', tmpFile, '--dry-run'],
      { env: { ...process.env, BACKUP_ENCRYPTION_KEY: 'wrong-key-9999999999' }, encoding: 'utf8' },
    );
    assert.notEqual(badRun.status, 0);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

// ============================================================================
// 5. Core Domain & Security Regression Checks
// ============================================================================
test('Age calculation, boundaries, magic bytes, filenames, Patient ID, scrypt, quiet hours', () => {
  assert.equal(calculateExactAge('2007-10-15', '2026-12-24'), 19);
  assert.equal(calculateExactAge('2007-12-29', '2026-12-24'), 18);
  assert.equal(calculateExactAge('2008-02-29', '2026-02-28'), 17);
  assert.equal(calculateExactAge('2008-02-29', '2026-03-01'), 18);
  assert.equal(isAdult18Plus('2000-01-01'), true);
  assert.equal(isMinor0To17('2012-01-01'), true);
  assert.equal(isTeen15To17('2010-01-01'), true);

  assert.equal(detectMimeFromMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0, 0, 0, 0])), 'application/pdf');
  assert.equal(detectMimeFromMagicBytes(new TextEncoder().encode('<svg onload=x>')), null);
  assert.equal(validateFileSizeForMime('application/pdf', 10 * 1024 * 1024).ok, true);
  assert.equal(validateFileSizeForMime('application/pdf', 10 * 1024 * 1024 + 1).ok, false);
  assert.equal(sanitizeDisplayFileName('../../etc/passwd'), 'passwd');
  assert.match(generatePatientId(), /^MNX-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const pinHash = hashSecret('482910');
  assert.equal(verifySecret('482910', pinHash), true);
  assert.equal(verifySecret('111111', pinHash), false);
  assert.equal(isWithinQuietHours(23 * 60, '07:00', '22:30'), true);
});

// ============================================================================
// 6. Static Regression Scan for ALL Stage 1 Bugs
// ============================================================================
test('Static scan: no G1 buggy diffMin math, no G6 void update, no F13 script unsafe-inline, no service_role in client', () => {
  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf8');
  assert.equal(middlewareSrc.includes("'nonce-"), true, 'CSP nonce missing in middleware.ts');
  const scriptSrcLine = middlewareSrc.split('\n').find((line) => line.trimStart().startsWith('`script-src')) ?? '';
  assert.ok(scriptSrcLine.length > 0, 'script-src directive line not found');
  assert.equal(scriptSrcLine.includes("'unsafe-inline'"), false, 'script-src must not contain unsafe-inline');

  const serverSrc = fs.readFileSync('src/lib/supabase/server.ts', 'utf8');
  assert.equal(serverSrc.includes('void admin'), false, 'G6 fire-and-forget update still present');
  assert.equal(serverSrc.includes("await admin"), true, 'G6 awaited update missing');

  const edgeSrc = [
    fs.readFileSync('supabase/functions/dispatch-notifications/index.ts', 'utf8'),
    fs.readFileSync('supabase/functions/_shared/dispatch-handler.ts', 'utf8'),
    fs.readFileSync('supabase/functions/_shared/reminder-rules.ts', 'utf8'),
  ].join('\n');
  assert.equal(edgeSrc.includes('probeLocal.minutes - targetMin'), false, 'G1 buggy math in Edge Function');
  assert.equal(edgeSrc.includes('fromZonedTime'), true, 'Edge Function must use fromZonedTime');
  assert.equal(edgeSrc.includes('14400'), true, 'G5 4-hour TTL missing');
  assert.equal(edgeSrc.includes('isAllowedPushEndpoint'), true, 'F11 endpoint check missing in Edge Function');

  const mig4 = fs.readFileSync('supabase/migrations/20261225000001_stage1_security_and_reliability.sql', 'utf8');
  assert.match(mig4, /drop policy if exists "medical_files_all_own"/);
  assert.match(mig4, /drop policy if exists "accounts_update_own"/);
  assert.match(mig4, /drop policy if exists "device_sessions_update_own"/);
  assert.match(mig4, /drop policy if exists "medical_records_insert_own"/);
  assert.match(mig4, /drop policy if exists "medical_records_delete_own"/);

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        assert.equal(content.includes('probeLocal.minutes - targetMin'), false, `G1 math in ${full}`);
        assert.equal(content.includes('probe.minutes - targetMin'), false, `G1 math in ${full}`);
        if (content.startsWith("'use client'") || content.startsWith('"use client"')) {
          assert.equal(content.includes('SUPABASE_SERVICE_ROLE_KEY'), false, `Leak in ${full}`);
          assert.equal(content.includes('supabase/admin'), false, `Admin import in ${full}`);
        }
      }
    }
  }
  walk('src');
});

console.log(`\nAll ${passed} Stage 1 security, scheduling, backup, and static tests passed.`);
