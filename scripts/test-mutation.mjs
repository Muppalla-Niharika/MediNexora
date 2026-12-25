// Genuine Mutation Testing Suite (runs ONLY against disposable temp copies!).
// Deliberately disables each security/reliability protection and confirms the
// corresponding behavioural assertion FAILS. Never modifies project files or DB.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-mutation-'));
let killed = 0;

async function runMutation(name, sourcePath, mutateFn, assertProtectionFn) {
  const original = fs.readFileSync(sourcePath, 'utf8');
  const mutated = mutateFn(original);
  assert.notEqual(mutated, original, `Mutation "${name}" did not alter source!`);

  // Baseline (unmutated) MUST pass!
  const cleanFile = path.join(tmpDir, `${killed}-clean.ts`);
  fs.writeFileSync(cleanFile, original);
  const cleanMod = await import(`${pathToFileURL(cleanFile).href}?t=${Date.now()}`);
  assertProtectionFn(cleanMod);

  // Mutated (protection disabled) MUST FAIL!
  const mutFile = path.join(tmpDir, `${killed}-mut.ts`);
  fs.writeFileSync(mutFile, mutated);
  const mutMod = await import(`${pathToFileURL(mutFile).href}?t=${Date.now() + 1}`);
  let failedAsExpected = false;
  try {
    assertProtectionFn(mutMod);
  } catch {
    failedAsExpected = true;
  }
  assert.equal(failedAsExpected, true, `SURVIVING MUTANT: Test failed to catch "${name}"!`);
  killed += 1;
  console.log(`KILLED MUTANT #${killed}: ${name}`);
}

try {
  // 1. F1: Replace strict validation with weak prefix-only check (simulates pre-Stage-1 bug!)
  await runMutation(
    'F1 weaken storage-path validation to prefix-only',
    'src/lib/security/storage-path.ts',
    (src) =>
      src.replace(
        'if (\n    storageKey.includes(\'..\')',
        'return storageKey.startsWith(`${ownerUserId}/${patientProfileId}/`); if (\n    storageKey.includes(\'..\')',
      ),
    (mod) => {
      const a = '11111111-1111-1111-1111-111111111111';
      const p = '33333333-3333-3333-3333-333333333333';
      const f = '44444444-4444-4444-4444-444444444444';
      assert.equal(mod.isValidStorageKeyForOwner(a, p, `${a}/${p}/../${a}/${p}/${f}.pdf`), false);
    },
  );

  // 2. F11: Disable HTTPS-only check in push-validation.ts
  await runMutation(
    'F11 allow http:// push endpoint',
    'src/lib/security/push-validation.ts',
    (src) => src.replace("if (parsed.protocol !== 'https:') return false;", ''),
    (mod) => {
      assert.equal(mod.isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
    },
  );

  // 3. N2: Disable authoritative patient response protection in reminder-policy.ts
  await runMutation(
    'N2 allow retry after patient marks Taken',
    'src/lib/domain/reminder-policy.ts',
    (src) =>
      src.replace(
        'if (AUTHORITATIVE_PATIENT_RESPONSES.has(input.patientDoseStatus)) {',
        'if (false) {',
      ),
    (mod) => {
      const res = mod.evaluateDoseRetry({
        patientDoseStatus: 'taken',
        medicineExists: true,
        medicineStatus: 'active',
        medicineRemindersEnabled: true,
        pushEnabled: true,
        scheduledForIso: new Date().toISOString(),
        attemptsAlreadyMade: 1,
      });
      assert.equal(res.action, 'cancel');
    },
  );

  // 4. N6: Disable paused medicine check in reminder-policy.ts
  await runMutation(
    'N6 send retry for paused medicine',
    'src/lib/domain/reminder-policy.ts',
    (src) =>
      src.replace("if (input.medicineStatus !== 'active') {", 'if (false) {'),
    (mod) => {
      const res = mod.evaluateDoseRetry({
        patientDoseStatus: 'unconfirmed',
        medicineExists: true,
        medicineStatus: 'paused',
        medicineRemindersEnabled: true,
        pushEnabled: true,
        scheduledForIso: new Date().toISOString(),
        attemptsAlreadyMade: 1,
      });
      assert.equal(res.action, 'cancel');
    },
  );

  // 5. G5: Disable 4-hour validity window check in reminder-policy.ts
  await runMutation(
    'G5 ignore 4-hour validity window',
    'src/lib/domain/reminder-policy.ts',
    (src) =>
      src.replace(
        'if (Number.isNaN(scheduledMs) || nowMs - scheduledMs > CRITICAL_REMINDER_VALIDITY_MS) {',
        'if (false) {',
      ),
    (mod) => {
      const res = mod.evaluateDoseRetry({
        patientDoseStatus: 'unconfirmed',
        medicineExists: true,
        medicineStatus: 'active',
        medicineRemindersEnabled: true,
        pushEnabled: true,
        scheduledForIso: new Date(Date.now() - 6 * 3_600_000).toISOString(),
        attemptsAlreadyMade: 1,
      });
      assert.equal(res.action, 'expire');
    },
  );

  // 6. G12: Reintroduce duplicate ZIP name overwrite
  await runMutation(
    'G12 overwrite duplicate a (2).pdf in ZIP',
    'src/lib/domain/reminder-policy.ts',
    (src) =>
      src.replace(
        'if (!usedLower.has(candidate.toLowerCase())) {',
        'if (true) {',
      ),
    (mod) => {
      const used = new Set();
      const r = ['a.pdf', 'a (2).pdf', 'a.pdf'].map((n) => mod.allocateUniqueZipEntryName(n, used));
      assert.equal(new Set(r.map((x) => x.toLowerCase())).size, 3);
    },
  );

  console.log(`\nMutation testing complete: ${killed}/${killed} mutants killed.`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
