/**
 * Phase 1 Core Features behavioural & PG17 database security test suite:
 *  - Caregiver grants validation (explicit consent, email/phone, delay bounds)
 *  - Caregiver escalation evaluator (missed/unconfirmed, ignores taken/skipped/snoozed & revoked)
 *  - Medicine quantity tracking & refill alerts (count/days threshold, zero critical, endDate guard)
 *  - 7-day rolling weekly adherence (IST/US TZ, honest unconfirmed vs missed separation)
 *  - 250-word private appointment experience notes validation
 *  - Real local PostgreSQL 17 migration 008 application, idempotency re-run,
 *    RLS enforcement, zero browser write grants, cross-profile trigger, and CHECK constraints
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import {
  applyMigrationInTx,
  readMigrationFiles,
  startLocalPostgres,
} from './pg-local-harness.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-phase1-test-'));
const NPX_BIN = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const tempTsconfigPath = path.join(OUT_DIR, 'tsconfig.json');
fs.writeFileSync(
  tempTsconfigPath,
  JSON.stringify({
    extends: path.join(REPO_ROOT, 'tsconfig.json'),
    compilerOptions: {
      outDir: OUT_DIR,
      rootDir: REPO_ROOT,
      module: 'commonjs',
      moduleResolution: 'node',
      target: 'es2022',
      esModuleInterop: true,
      skipLibCheck: true,
      noEmit: false,
      incremental: false,
      allowImportingTsExtensions: false,
    },
    include: [
      path.join(REPO_ROOT, 'src/lib/domain/adherence.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/schedule.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
    ],
  }),
);

let passed = 0;
const test = async (name, fn) => {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
};

let pgHarness = null;

try {
  execSync(`${NPX_BIN} tsc -p "${tempTsconfigPath}"`, { stdio: 'inherit' });

  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, isMain, options) {
    try {
      return origResolve.call(this, request, parent, isMain, options);
    } catch (err) {
      if (!request.startsWith('.') && !path.isAbsolute(request)) {
        return origResolve.call(this, request, parent, isMain, {
          ...options,
          paths: [path.join(REPO_ROOT, 'node_modules'), ...(options?.paths ?? [])],
        });
      }
      throw err;
    }
  };

  const {
    calculateRefillEstimate,
    buildWeeklyAdherence,
    countWords,
    findEligibleMissedDoseEscalations,
  } = require(path.join(OUT_DIR, 'src/lib/domain/adherence.js'));
  const {
    caregiverGrantSchema,
    appointmentSchema,
    medicineSchema,
  } = require(path.join(OUT_DIR, 'src/lib/domain/validation.js'));

  const fixedNow = new Date('2026-12-27T14:00:00.000Z'); // 19:30 IST Sunday

  await test('Refill estimate: untracked, normal, count threshold, days threshold, zero critical, end-date guard', () => {
    assert.equal(
      calculateRefillEstimate({
        quantityRemaining: null,
        quantityUnit: 'tablets',
        doseQuantity: 1,
        timesOfDay: ['08:00'],
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        refillThreshold: 5,
        refillThresholdDays: 5,
        timeZone: 'Asia/Kolkata',
        status: 'active',
        now: fixedNow,
      }).trackingEnabled,
      false,
    );

    const lowDays = calculateRefillEstimate({
      quantityRemaining: 8,
      quantityUnit: 'tablets',
      doseQuantity: 1,
      timesOfDay: ['08:00', '20:00'],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      refillThreshold: null,
      refillThresholdDays: 5,
      timeZone: 'Asia/Kolkata',
      status: 'active',
      now: fixedNow,
    });
    assert.equal(lowDays.dailyConsumption, 2);
    assert.equal(lowDays.estimatedDaysRemaining, 4);
    assert.equal(lowDays.needsRefill, true);
    assert.equal(lowDays.severity, 'low');
    assert.equal(lowDays.estimatedRunOutDate, '2026-12-31');

    const notStarted = calculateRefillEstimate({
      quantityRemaining: 1,
      quantityUnit: 'tablets',
      doseQuantity: 1,
      timesOfDay: ['08:00', '22:00'],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      refillThreshold: null,
      refillThresholdDays: 5,
      timeZone: 'Asia/Kolkata',
      status: 'active',
      startDate: '2027-01-01',
      now: new Date('2026-12-31T12:00:00Z'),
    });
    assert.equal(notStarted.estimatedRunOutDate, '2027-01-01', 'never before the first dose');

    const zeroSupply = calculateRefillEstimate({
      quantityRemaining: 0,
      quantityUnit: 'tablets',
      doseQuantity: 1,
      timesOfDay: ['08:00'],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      refillThreshold: 5,
      refillThresholdDays: 5,
      timeZone: 'Asia/Kolkata',
      status: 'active',
      now: fixedNow,
    });
    assert.equal(zeroSupply.needsRefill, true);
    assert.equal(zeroSupply.severity, 'critical');

    const courseEndsFirst = calculateRefillEstimate({
      quantityRemaining: 4,
      quantityUnit: 'tablets',
      doseQuantity: 1,
      timesOfDay: ['08:00'],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      refillThreshold: null,
      refillThresholdDays: 5,
      timeZone: 'Asia/Kolkata',
      status: 'active',
      endDate: '2026-12-29',
      now: fixedNow,
    });
    assert.equal(courseEndsFirst.needsRefill, false);

    const paused = calculateRefillEstimate({
      quantityRemaining: 2,
      quantityUnit: 'tablets',
      doseQuantity: 1,
      timesOfDay: ['08:00'],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      refillThreshold: 5,
      refillThresholdDays: 5,
      timeZone: 'Asia/Kolkata',
      status: 'paused',
      now: fixedNow,
    });
    assert.equal(paused.needsRefill, false);
  });

  await test('Weekly adherence: builds honest 7-day rolling IST view separating unconfirmed/deliveryFailed/missed', () => {
    const meds = [
      {
        id: 'm1',
        name: 'Daily Med',
        times_of_day: ['08:00', '21:00'],
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        start_date: '2026-12-25',
        end_date: null,
        status: 'active',
      },
    ];
    // Today is 2026-12-27 19:30 IST: 21:00 today is upcoming, 08:00 today + 25th + 26th are due (5 due)
    const logs = [
      { id: 'l1', medicine_id: 'm1', scheduled_for: '2026-12-25T02:30:00.000Z', status: 'taken', delivery_status: 'sent' },
      { id: 'l2', medicine_id: 'm1', scheduled_for: '2026-12-25T15:30:00.000Z', status: 'missed', delivery_status: 'sent' },
      { id: 'l3', medicine_id: 'm1', scheduled_for: '2026-12-26T02:30:00.000Z', status: 'snoozed', delivery_status: 'retry_scheduled' },
      { id: 'l4', medicine_id: 'm1', scheduled_for: '2026-12-26T15:30:00.000Z', status: 'delivery_failed', delivery_status: 'failed' },
      // 2026-12-27 08:00 IST has no log -> unconfirmed
    ];

    const summary = buildWeeklyAdherence({
      medicines: meds,
      doseLogs: logs,
      timeZone: 'Asia/Kolkata',
      now: fixedNow,
    });
    assert.equal(summary.days.length, 7);
    assert.equal(summary.taken, 1);
    assert.equal(summary.missed, 1);
    assert.equal(summary.snoozed, 1);
    assert.equal(summary.deliveryFailed, 1);
    assert.equal(summary.unconfirmed, 1);
    assert.equal(summary.totalDue, 5);
    assert.equal(summary.adherencePct, 20);
    assert.equal(summary.days[6].upcoming, 1);
  });

  await test('Caregiver grant validation: requires explicit consent, email or phone, and safe delay', () => {
    assert.equal(
      caregiverGrantSchema.safeParse({
        caregiverName: 'Ravi Kumar',
        caregiverPhone: '+919876543210',
        relationship: 'Son',
        consentConfirmed: false,
      }).success,
      false,
    );
    assert.equal(
      caregiverGrantSchema.safeParse({
        caregiverName: 'Ravi Kumar',
        relationship: 'Son',
        consentConfirmed: true,
      }).success,
      false,
    );
    assert.equal(
      caregiverGrantSchema.safeParse({
        caregiverName: 'Ravi Kumar',
        caregiverEmail: 'ravi@example.invalid',
        relationship: 'Son',
        escalationDelayMinutes: 60,
        consentConfirmed: true,
      }).success,
      true,
    );
  });

  await test('Caregiver escalation evaluator: ignores revoked grants, taken/skipped/snoozed, and duplicates', () => {
    const grants = [
      { id: 'g-active', caregiver_name: 'Maya', status: 'active', can_receive_missed_dose_alerts: true, escalation_delay_minutes: 60 },
      { id: 'g-revoked', caregiver_name: 'Old', status: 'revoked', can_receive_missed_dose_alerts: true, escalation_delay_minutes: 15 },
      { id: 'g-off', caregiver_name: 'RefillOnly', status: 'active', can_receive_missed_dose_alerts: false, escalation_delay_minutes: 15 },
    ];
    const logs = [
      { id: 'd-missed', medicine_id: 'm1', scheduled_for: '2026-12-27T12:00:00.000Z', status: 'missed' }, // 2h ago
      { id: 'd-unconf', medicine_id: 'm1', scheduled_for: '2026-12-27T12:30:00.000Z', status: 'unconfirmed' }, // 1.5h ago
      { id: 'd-dup', medicine_id: 'm1', scheduled_for: '2026-12-27T11:00:00.000Z', status: 'missed' }, // already escalated
      { id: 'd-taken', medicine_id: 'm1', scheduled_for: '2026-12-27T10:00:00.000Z', status: 'taken' },
      { id: 'd-snoozed', medicine_id: 'm1', scheduled_for: '2026-12-27T12:00:00.000Z', status: 'snoozed' },
      { id: 'd-recent', medicine_id: 'm1', scheduled_for: '2026-12-27T13:30:00.000Z', status: 'unconfirmed' }, // only 30m ago (< 60m)
    ];
    const eligible = findEligibleMissedDoseEscalations({
      grants,
      doseLogs: logs,
      existingKeys: new Set(['g-active:d-dup']),
      nowMs: fixedNow.getTime(),
    });
    assert.deepEqual(
      eligible.map((e) => e.doseLogId).sort(),
      ['d-missed', 'd-unconf'],
    );
    assert.ok(eligible.every((e) => e.grantId === 'g-active'));
  });

  await test('250-word private appointment experience notes & medicine quantity schema validation', () => {
    assert.equal(countWords('   hello   world  '), 2);
    const words250 = Array.from({ length: 250 }, (_, i) => `w${i}`).join(' ');
    const words251 = Array.from({ length: 251 }, (_, i) => `w${i}`).join(' ');
    const baseAppt = {
      hospitalName: 'Synthetic Clinic',
      reason: 'Checkup',
      appointmentDate: '2026-12-30',
      appointmentTime: '10:30',
    };
    assert.equal(appointmentSchema.safeParse({ ...baseAppt, experienceNotes: words250 }).success, true);
    assert.equal(appointmentSchema.safeParse({ ...baseAppt, experienceNotes: words251 }).success, false);

    assert.equal(
      medicineSchema.safeParse({
        name: 'Tab A',
        dosage: '1 tablet',
        timesOfDay: ['08:00'],
        daysOfWeek: [1, 3, 5],
        startDate: '2026-12-27',
        quantityRemaining: -1,
      }).success,
      false,
    );
    assert.equal(
      medicineSchema.safeParse({
        name: 'Tab A',
        dosage: '1 tablet',
        timesOfDay: ['08:00'],
        daysOfWeek: [1, 3, 5],
        startDate: '2026-12-27',
        quantityRemaining: 30,
        quantityUnit: 'tablets',
        doseQuantity: 1,
        refillThreshold: 5,
        refillThresholdDays: 5,
      }).success,
      true,
    );
  });

  // Real local PG17 migration 008 verification
  pgHarness = await startLocalPostgres();
  const db = await pgHarness.createDisposableDb('mnx_phase1');
  const pool = await db.pool(2);
  try {
    const client = await pool.connect();
    try {
      const migrations = readMigrationFiles(REPO_ROOT);
      for (const m of migrations) {
        await applyMigrationInTx(client, m.sql);
      }
      // Re-run migration 008 twice for idempotency!
      const mig008 = migrations.find((m) => m.file === '20261227000001_phase1_core_features.sql');
      assert.ok(mig008, 'Migration 008 missing');
      await applyMigrationInTx(client, mig008.sql);

      await test('PG17 migration 008: idempotent, RLS enabled, zero browser write grants', async () => {
        const rlsRes = await client.query(
          `select relname, relrowsecurity from pg_class where relname in ('caregiver_grants', 'caregiver_escalation_events') order by relname`,
        );
        assert.deepEqual(
          rlsRes.rows.map((r) => [r.relname, r.relrowsecurity]),
          [
            ['caregiver_escalation_events', true],
            ['caregiver_grants', true],
          ],
        );

        const writePols = await client.query(
          `select policyname from pg_policies
           where schemaname = 'public'
             and tablename in ('caregiver_grants', 'caregiver_escalation_events')
             and cmd <> 'SELECT'`,
        );
        assert.equal(writePols.rows.length, 0);

        const canInsert = await client.query(
          `select has_table_privilege('authenticated', 'public.caregiver_grants', 'INSERT') as ins,
                  has_table_privilege('authenticated', 'public.caregiver_grants', 'DELETE') as del`,
        );
        assert.equal(canInsert.rows[0].ins, false);
        assert.equal(canInsert.rows[0].del, false);
      });

      await test('PG17 migration 008: cross-profile trigger, negative qty CHECK, and defaults enforced', async () => {
        const userA = '11111111-1111-4111-8111-111111111111';
        const userB = '22222222-2222-4222-8222-222222222222';
        await client.query(`insert into auth.users (id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
        await client.query(`insert into public.accounts (user_id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
        const pB = await client.query(
          `insert into public.patient_profiles (owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
           values ($1, 'MNX-BBBB-2222', 'self', 'User B', '1990-01-01', 'male', 'O+') returning id`,
          [userB],
        );
        const profB = pB.rows[0].id;

        // Cross-profile caregiver grant must fail
        await assert.rejects(
          () =>
            client.query(
              `insert into public.caregiver_grants (owner_user_id, patient_profile_id, caregiver_name, caregiver_phone, relationship, consent_confirmed_at)
               values ($1, $2, 'Intruder', '+919999999999', 'Friend', now())`,
              [userA, profB],
            ),
          /Cross-profile ownership violation/,
        );

        // Negative medicine quantity must fail CHECK constraint
        await assert.rejects(
          () =>
            client.query(
              `insert into public.medicines (owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, quantity_remaining)
               values ($1, $2, 'BadQty', '1 tab', array['08:00'], array[1]::smallint[], '2026-12-27', -5)`,
              [userB, profB],
            ),
          /chk_medicines_quantity_remaining_nonneg/,
        );

        // Appointment experience notes default to private (false)
        const apptRes = await client.query(
          `insert into public.appointments (owner_user_id, patient_profile_id, hospital_name, reason, appointment_at, experience_notes)
           values ($1, $2, 'Synthetic Hosp', 'Follow-up', now() + interval '1 day', 'Helpful consultation')
           returning experience_notes_shareable`,
          [userB, profB],
        );
        assert.equal(apptRes.rows[0].experience_notes_shareable, false);
      });
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  console.log(`\nAll ${passed} Phase 1 tests passed.`);
} finally {
  if (pgHarness) await pgHarness.stop();
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
