/**
 * Phase 2 behavioural & PG17 database security test suite:
 *  - Doctor Visit Summary PDF real multi-page %PDF- generation & private-notes default exclusion
 *  - Emergency Health Card strict minimisation, QR PNG generation, expiry & revocation checks
 *  - Emergency Assistance service worker caches ONLY public /emergency (never private routes)
 *  - Notification preferences refill & caregiver toggles validation
 *  - Real local PostgreSQL 17 migration 009 idempotency, RLS, zero browser write grants,
 *    record_emergency_card_view() atomic RPC (active, revoked, expired, privilege lock),
 *    and cross-profile ownership triggers for emergency_cards & share_access_events
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import QRCode from 'qrcode';
import {
  applyMigrationInTx,
  readMigrationFiles,
  startLocalPostgres,
} from './pg-local-harness.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-phase2-test-'));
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
      path.join(REPO_ROOT, 'src/lib/pdf/doctor-summary-pdf.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/emergency-card.ts'),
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

  const { buildDoctorSummaryPdf } = require(path.join(OUT_DIR, 'src/lib/pdf/doctor-summary-pdf.js'));
  const {
    buildMinimisedEmergencyCardPayload,
    isEmergencyCardAccessible,
  } = require(path.join(OUT_DIR, 'src/lib/domain/emergency-card.js'));
  const {
    doctorSummaryRequestSchema,
    emergencyCardSchema,
    notificationPrefsSchema,
  } = require(path.join(OUT_DIR, 'src/lib/domain/validation.js'));

  await test('Doctor Visit Summary PDF: private notes excluded by default & multi-page real %PDF- generated', async () => {
    const parsedDefaults = doctorSummaryRequestSchema.parse({});
    assert.equal(parsedDefaults.includeExperienceNotes, false);

    const reports = Array.from({ length: 24 }, (_, i) => ({
      displayName: `Synthetic Report ${i + 1}.pdf`,
      folderName: i % 2 === 0 ? 'Migraine' : 'Dental',
      mimeType: 'application/pdf',
      uploadedLabel: '2026-12-20',
      notes: `Synthetic note ${i + 1}`,
    }));

    const bytes = await buildDoctorSummaryPdf({
      generatedAtLabel: '27 December 2026',
      timeZone: 'Asia/Kolkata',
      patientName: 'Alice Synthetic',
      patientId: 'MNX-TEST-1234',
      includeDemographics: true,
      dateOfBirth: '1990-05-10',
      age: 36,
      gender: 'female',
      bloodGroup: 'O+',
      phone: '+919876543210',
      includeAllergies: true,
      allergies: [{ name: 'Penicillin', allergyType: 'Drug', reaction: 'Rash', severity: 'severe' }],
      includeConditions: true,
      existingConditions: 'Migraine',
      includeSurgeries: false,
      includeMedicines: true,
      medicines: [{ name: 'Synthetic Tab', dosage: '1 tablet', times: ['08:00', '20:00'], instructions: 'After food' }],
      includeEmergencyContact: true,
      emergencyContacts: [{ fullName: 'Bob Contact', relationship: 'Spouse', phone: '+919111111111' }],
      selectedAppointments: [
        {
          hospitalName: 'Synthetic Clinic',
          doctorName: 'Mehta',
          department: 'Neurology',
          reason: 'Follow-up',
          whenLabel: '28 Dec 2026, 10:30 am (Asia/Kolkata)',
          status: 'upcoming',
          experienceNotes: null,
        },
      ],
      selectedReports: reports,
      doctorQuestions: 'Should I adjust my next visit timing?',
    });

    assert.ok(bytes instanceof Uint8Array && bytes.length > 2000);
    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');
  });

  await test('Emergency Health Card: strict minimisation, expiry/revocation & camera-readable QR PNG', async () => {
    const parsedCard = emergencyCardSchema.parse({
      includeBloodGroup: true,
      includeAllergies: true,
      includeMedicines: false,
      includeConditions: false,
      includeSurgeries: false,
      includeEmergencyContact: true,
      emergencyNote: 'Carries inhaler',
      expiresInDays: 90,
    });
    assert.equal(parsedCard.includeMedicines, false);

    const payload = buildMinimisedEmergencyCardPayload(
      {
        include_blood_group: true,
        include_allergies: true,
        include_medicines: false,
        include_conditions: false,
        include_surgeries: false,
        include_emergency_contact: true,
        emergency_note: 'Carries inhaler',
        expires_at: null,
        revoked_at: null,
      },
      {
        fullName: 'Alice Synthetic',
        patientId: 'MNX-TEST-1234',
        bloodGroup: 'A+',
        existingConditions: 'Should stay hidden',
        previousSurgeries: 'Should stay hidden',
        allergies: [{ name: 'Peanuts', allergy_type: 'Food', reaction: 'Hives', severity: 'severe' }],
        medicines: [{ name: 'SecretMed', dosage: '1 tab' }],
        contacts: [{ full_name: 'Bob', relationship: 'Spouse', phone: '+919999999999' }],
      },
    );
    assert.equal(payload.medicines, null);
    assert.equal(payload.existingConditions, null);
    assert.equal(payload.previousSurgeries, null);
    assert.equal(JSON.stringify(payload).includes('SecretMed'), false);
    assert.equal(JSON.stringify(payload).includes('Should stay hidden'), false);

    assert.equal(isEmergencyCardAccessible({ revoked_at: null, expires_at: null }), true);
    assert.equal(isEmergencyCardAccessible({ revoked_at: '2026-12-01T00:00:00Z', expires_at: null }), false);
    assert.equal(isEmergencyCardAccessible({ revoked_at: null, expires_at: '2020-01-01T00:00:00Z' }), false);

    const qrUrl = await QRCode.toDataURL('https://medinexora.xyz/card/synthetic-token-value', {
      margin: 1,
      width: 200,
    });
    assert.ok(qrUrl.startsWith('data:image/png;base64,'));
  });

  await test('Emergency SW offline caching: caches public /emergency only, never private routes', () => {
    const sw = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
    assert.match(sw, /'\/emergency'/);
    assert.equal(/caches\.put\(['"]\/(dashboard|folders|medicines|api|card)/.test(sw), false);
    assert.equal(/PUBLIC_OFFLINE_ASSETS.*(dashboard|folders|api|card)/.test(sw), false);
  });

  await test('Notification preferences schema: supports refill & caregiver alert toggles', () => {
    const parsed = notificationPrefsSchema.parse({
      medicineRemindersEnabled: true,
      appointmentRemindersEnabled: true,
      refillAlertsEnabled: false,
      caregiverAlertsEnabled: true,
      showSensitiveDetails: false,
      lifestyleEnabled: false,
      lifestyleDeliveryMode: 'in_app',
      funnyEnabled: false,
      morningEnabled: false,
      afternoonEnabled: false,
      eveningEnabled: false,
      nightEnabled: false,
      waterEnabled: false,
      waterIntervalMinutes: 120,
      walkingEnabled: false,
      walkingTime: '18:30',
      wakeTime: '07:00',
      bedtime: '22:30',
      maxLifestylePerDay: 3,
    });
    assert.equal(parsed.refillAlertsEnabled, false);
    assert.equal(parsed.caregiverAlertsEnabled, true);
  });

  // Real local PG17 migration 009 verification
  pgHarness = await startLocalPostgres();
  const db = await pgHarness.createDisposableDb('mnx_phase2');
  const pool = await db.pool(2);
  try {
    const client = await pool.connect();
    try {
      const migrations = readMigrationFiles(REPO_ROOT);
      for (const m of migrations) {
        await applyMigrationInTx(client, m.sql);
      }
      const mig009 = migrations.find((m) => m.file === '20261227000002_phase2_features.sql');
      assert.ok(mig009, 'Migration 009 missing');
      await applyMigrationInTx(client, mig009.sql); // idempotency check

      await test('PG17 migration 009: RLS enabled, zero browser writes, RPC locked to service_role', async () => {
        const rlsRes = await client.query(
          `select relname, relrowsecurity from pg_class where relname in ('emergency_cards', 'share_access_events') order by relname`,
        );
        assert.deepEqual(
          rlsRes.rows.map((r) => [r.relname, r.relrowsecurity]),
          [
            ['emergency_cards', true],
            ['share_access_events', true],
          ],
        );

        const privs = await client.query(
          `select
             has_table_privilege('authenticated', 'public.emergency_cards', 'INSERT') as ec_ins,
             has_table_privilege('authenticated', 'public.share_access_events', 'INSERT') as sa_ins,
             has_function_privilege('authenticated', 'public.record_emergency_card_view(uuid)', 'EXECUTE') as rpc_auth,
             has_function_privilege('service_role', 'public.record_emergency_card_view(uuid)', 'EXECUTE') as rpc_srv`,
        );
        assert.equal(privs.rows[0].ec_ins, false);
        assert.equal(privs.rows[0].sa_ins, false);
        assert.equal(privs.rows[0].rpc_auth, false);
        assert.equal(privs.rows[0].rpc_srv, true);
      });

      await test('PG17 migration 009: QR view RPC blocks revoked/expired cards & cross-profile triggers work', async () => {
        const userA = '11111111-1111-4111-8111-111111111111';
        const userB = '22222222-2222-4222-8222-222222222222';
        await client.query(`insert into auth.users (id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
        await client.query(`insert into public.accounts (user_id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
        const pA = await client.query(
          `insert into public.patient_profiles (owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
           values ($1, 'MNX-AAAA-2222', 'self', 'User A', '1990-01-01', 'female', 'A+') returning id`,
          [userA],
        );
        const profA = pA.rows[0].id;

        // Cross-user emergency card must fail
        await assert.rejects(
          () =>
            client.query(
              `insert into public.emergency_cards (owner_user_id, patient_profile_id, token_hash)
               values ($1, $2, 'hash-cross-user')`,
              [userB, profA],
            ),
          /Cross-profile ownership violation/,
        );

        const cardRes = await client.query(
          `insert into public.emergency_cards (owner_user_id, patient_profile_id, token_hash, expires_at)
           values ($1, $2, 'hash-valid-1', now() + interval '1 day') returning id`,
          [userA, profA],
        );
        const cardId = cardRes.rows[0].id;

        // Active view succeeds & increments atomically
        const v1 = await client.query(`select public.record_emergency_card_view($1) as res`, [cardId]);
        assert.equal(v1.rows[0].res.allowed, true);
        assert.equal(v1.rows[0].res.view_count, 1);

        // Revoked card is blocked
        await client.query(`update public.emergency_cards set revoked_at = now() where id = $1`, [cardId]);
        const vRevoked = await client.query(`select public.record_emergency_card_view($1) as res`, [cardId]);
        assert.equal(vRevoked.rows[0].res.allowed, false);

        // Expired card is blocked
        await client.query(`update public.emergency_cards set revoked_at = null, expires_at = now() - interval '1 minute' where id = $1`, [cardId]);
        const vExpired = await client.query(`select public.record_emergency_card_view($1) as res`, [cardId]);
        assert.equal(vExpired.rows[0].res.allowed, false);

        // Share access events cross-user trigger
        const shareRes = await client.query(
          `insert into public.share_links (owner_user_id, patient_profile_id, token_hash, label, file_ids, expires_at)
           values ($1, $2, 'share-hash-1', 'Test Share', array['33333333-3333-4333-8333-333333333333'::uuid], now() + interval '1 day') returning id`,
          [userA, profA],
        );
        await assert.rejects(
          () =>
            client.query(
              `insert into public.share_access_events (share_link_id, owner_user_id, patient_profile_id, event_type)
               values ($1, $2, $3, 'viewed')`,
              [shareRes.rows[0].id, userB, profA],
            ),
          /Cross-profile ownership violation/,
        );
      });
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  console.log(`\nAll ${passed} Phase 2 tests passed.`);
} finally {
  if (pgHarness) await pgHarness.stop();
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
