/**
 * Phase 4 Security & Reliability Hardening Test Suite.
 * Tests:
 *   1. Migration 012 on real local PostgreSQL 17 (idempotency, RPC privileges,
 *      atomic replace_recovery_codes, 8-connection concurrent adjust_medicine_quantity).
 *   2. /api/account/delete aborts on pre-revoke DB error & enforces rate limits.
 *   3. /api/auth/mfa/unenroll enforces password + TOTP/aal2 + rate limit.
 *   4. regenerateRecoveryCodesAction requires password + TOTP and uses atomic RPC.
 *   5. DELETE /api/files/[fileId] deletes DB row first & keeps queue safe on storage error.
 *   6. Phone validation regex blocks non-phone/link-injection strings.
 *   7. sw.js blocks protocol-relative URLs in both push and notificationclick.
 *   8. /api/auth/callback redirects with ?error=link_expired_or_invalid on failure.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import Module from 'node:module';
import { fromZonedTime } from 'date-fns-tz';
import {
  applyMigrationInTx,
  readMigrationFiles,
  startLocalPostgres,
} from './pg-local-harness.mjs';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-p4-hardening-'));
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
      strict: true,
    },
    include: [
      path.join(REPO_ROOT, 'src/app/api/account/delete/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/mfa/unenroll/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/callback/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/files/[fileId]/route.ts'),
      path.join(REPO_ROOT, 'src/lib/actions/notifications.ts'),
      path.join(REPO_ROOT, 'src/lib/actions/medicines.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/adherence.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/schedule.ts'),
      path.join(REPO_ROOT, 'src/lib/security/crypto.ts'),
      path.join(REPO_ROOT, 'src/lib/security/storage-path.ts'),
      path.join(REPO_ROOT, 'src/lib/security/origin.ts'),
      path.join(REPO_ROOT, 'src/lib/security/turnstile.ts'),
      path.join(REPO_ROOT, 'src/lib/security/ephemeral-auth.ts'),
    ],
  }),
);
execSync(`${NPX_BIN} tsc -p "${tempTsconfigPath}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

const UID = '11111111-1111-4111-8111-111111111111';
const PID = '22222222-2222-4222-8222-222222222222';
const FID = '33333333-3333-4333-8333-333333333333';
const FACTOR_ID = '44444444-4444-4444-8444-444444444444';

const MED_ID = '55555555-5555-4555-8555-555555555555';

const mock = {
  rateLimit: 'allowed',
  pwOk: true,
  aal: 'aal1',
  totpFactors: [{ id: FACTOR_ID, status: 'verified' }],
  totpVerifyOk: true,
  revokeFailTable: null,
  deleteUserCalled: false,
  storageDelCalled: false,
  storageDelErr: false,
  fileDbDelErr: false,
  rpcFail: false,
  adjQtyFail: false,
  rpcCalls: [],
  events: [],
  exchangeErr: null,
  bypassEphemeralMock: false,
  medState: {
    id: MED_ID,
    name: 'Test Tablet',
    owner_user_id: UID,
    patient_profile_id: PID,
    times_of_day: ['08:00', '20:00'],
    days_of_week: [0, 1, 2, 3, 4, 5, 6],
    start_date: '2026-01-01',
    end_date: null,
    status: 'active',
    quantity_remaining: 10,
    quantity_unit: 'tablets',
    dose_quantity: 1,
    refill_threshold: 2,
    refill_threshold_days: 2,
    last_refill_alert_at: null,
  },
  doseLogRow: null,
  doseInsertDelayMs: 0,
};

const origResolve = Module._resolveFilename;
const MOCKS = new Set([
  'server-only',
  'next/server',
  'next/cache',
  'next/headers',
  '@/lib/supabase/server',
  '@/lib/supabase/admin',
  '@/lib/storage',
  '@/lib/security/rate-limit',
  '@/lib/security/audit',
  '@/lib/security/ephemeral-auth',
]);

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === '@/lib/security/ephemeral-auth' && mock.bypassEphemeralMock) {
    return origResolve.call(this, path.join(OUT_DIR, 'src/lib/security/ephemeral-auth.js'), parent, isMain, options);
  }
  if (MOCKS.has(request)) return request;
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT_DIR, 'src', request.slice(2)), parent, isMain, options);
  }
  try {
    return origResolve.call(this, request, parent, isMain, options);
  } catch (err) {
    if (err?.code === 'MODULE_NOT_FOUND' && !request.startsWith('.') && !path.isAbsolute(request)) {
      return origResolve.call(this, request, parent, isMain, { ...options, paths: [path.join(REPO_ROOT, 'node_modules')] });
    }
    throw err;
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  if (request === 'next/cache') return { revalidatePath: () => {} };
  if (request === 'next/headers') return { cookies: async () => ({ set: () => {}, get: () => undefined }) };
  if (request === 'next/server') {
    return {
      NextResponse: {
        json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }),
        redirect: (url) => ({ status: 307, location: String(url) }),
      },
    };
  }
  if (request === '@/lib/security/rate-limit') {
    return {
      checkRateLimit: async () => mock.rateLimit,
      consumeRateLimit: async () => mock.rateLimit === 'allowed',
      getClientIpFromHeaders: () => '127.0.0.1',
    };
  }
  if (request === '@/lib/security/audit') return { logAuditEvent: async () => {} };
  if (request === '@/lib/security/ephemeral-auth' && !mock.bypassEphemeralMock) {
    return {
      verifyPasswordWithoutMutatingSession: async () =>
        mock.pwOk ? { ok: true } : { ok: false, errorMessage: 'Wrong password' },
    };
  }
  if (request === '@/lib/storage') {
    return {
      getStorageProvider: () => ({
        deleteObject: async () => {
          mock.storageDelCalled = true;
          mock.events.push('storage_delete');
          if (mock.storageDelErr) throw new Error('storage down');
        },
        deleteObjects: async () => {
          mock.storageDelCalled = true;
          mock.events.push('storage_delete');
          if (mock.storageDelErr) throw new Error('storage down');
        },
      }),
    };
  }
  if (request === '@/lib/supabase/server') {
    return {
      getActiveAuthContext: async () => ({
        userId: UID,
        email: 'hardening@example.invalid',
        authSessionId: 'sess-1',
        deviceSessionId: 'ds-1',
        activeProfileId: PID,
        timezone: 'Asia/Kolkata',
      }),
      createServerSupabase: async () => ({
        auth: {
          signOut: async () => ({ error: null }),
          exchangeCodeForSession: async () =>
            mock.exchangeErr ? { data: { user: null }, error: { message: mock.exchangeErr } } : { data: { user: { id: UID } }, error: null },
          mfa: {
            listFactors: async () => ({ data: { totp: mock.totpFactors }, error: null }),
            getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: mock.aal }, error: null }),
            challenge: async () => ({ data: { id: 'ch-1' }, error: null }),
            verify: async () => (mock.totpVerifyOk ? { error: null } : { error: { message: 'bad code' } }),
            unenroll: async () => {
              mock.events.push('mfa_unenroll');
              return { error: null };
            },
          },
        },
      }),
    };
  }
  if (request === '@/lib/supabase/admin') {
    return {
      createAdminClient: () => ({
        auth: {
          admin: {
            deleteUser: async () => {
              mock.deleteUserCalled = true;
              mock.events.push('delete_user');
              return { error: null };
            },
          },
        },
        rpc: async (fn, args) => {
          mock.rpcCalls.push({ fn, args });
          if (fn === 'adjust_medicine_quantity') {
            if (mock.adjQtyFail) return { data: null, error: { message: 'qty update failed' } };
            const cur = Number(mock.medState.quantity_remaining ?? 0);
            const next = Math.max(0, Number((cur + Number(args.p_delta)).toFixed(2)));
            mock.medState.quantity_remaining = next;
            return { data: next, error: null };
          }
          if (mock.rpcFail) return { data: null, error: { message: 'rpc failed' } };
          return { data: 8, error: null };
        },
        from: (table) => makeQuery(table),
      }),
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

function makeQuery(table) {
  let op = 'select';
  let payload = null;
  const filters = {};
  const q = {
    select: () => q,
    eq: (col, val) => { filters[col] = val; return q; },
    is: (col) => { filters[`is:${col}`] = true; return q; },
    in: () => q,
    order: () => q,
    range: async () => ({ data: [], error: null }),
    upsert: async () => ({ error: null }),
    update: (row) => { op = 'update'; payload = row; return q; },
    delete: () => { op = 'delete'; return q; },
    insert: (row) => {
      op = 'insert';
      const execInsert = async () => {
        if (table === 'dose_logs') {
          if (mock.doseInsertDelayMs > 0) {
            await new Promise((r) => setTimeout(r, mock.doseInsertDelayMs));
          }
          if (mock.doseLogRow) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
          mock.doseLogRow = { id: 'dl-1', ...row };
          return { data: { id: 'dl-1' }, error: null };
        }
        return { data: { id: 'row-1' }, error: null };
      };
      const chain = {
        select: () => chain,
        single: execInsert,
        maybeSingle: execInsert,
        then: (resolve, reject) => execInsert().then(resolve, reject),
      };
      return chain;
    },
    maybeSingle: async () => {
      if (table === 'medicines' && op === 'select') {
        return { data: { ...mock.medState }, error: null };
      }
      if (table === 'dose_logs' && op === 'select') {
        return { data: mock.doseLogRow ? { ...mock.doseLogRow } : null, error: null };
      }
      if (table === 'dose_logs' && op === 'update') {
        if (!mock.doseLogRow) return { data: null, error: null };
        if (filters.status !== undefined && mock.doseLogRow.status !== filters.status) {
          return { data: null, error: null };
        }
        mock.doseLogRow = { ...mock.doseLogRow, ...payload };
        return { data: { id: mock.doseLogRow.id }, error: null };
      }
      if (table === 'medical_files') {
        return {
          data: {
            id: FID,
            owner_user_id: UID,
            patient_profile_id: PID,
            storage_bucket: 'medical-records',
            storage_key: `${UID}/${PID}/${FID}.pdf`,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    then: (resolve) => {
      if (op === 'update' && table === 'medicines') {
        Object.assign(mock.medState, payload);
        return Promise.resolve({ error: null }).then(resolve);
      }
      if (op === 'update' && mock.revokeFailTable === table) {
        return Promise.resolve({ error: { message: `${table} failed` } }).then(resolve);
      }
      if (op === 'delete' && table === 'medical_files') {
        mock.events.push('file_db_delete');
        return Promise.resolve({ error: mock.fileDbDelErr ? { message: 'db delete failed' } : null }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return q;
}

function makeReq(url, body) {
  return {
    url,
    headers: new Headers({ 'content-type': 'application/json', host: 'localhost:3000', origin: 'http://localhost:3000' }),
    json: async () => body,
  };
}

const req = Module.createRequire(import.meta.url);
const deleteRoute = req(path.join(OUT_DIR, 'src/app/api/account/delete/route.js'));
const unenrollRoute = req(path.join(OUT_DIR, 'src/app/api/auth/mfa/unenroll/route.js'));
const callbackRoute = req(path.join(OUT_DIR, 'src/app/api/auth/callback/route.js'));
const fileRoute = req(path.join(OUT_DIR, 'src/app/api/files/[fileId]/route.js'));
const notifications = req(path.join(OUT_DIR, 'src/lib/actions/notifications.js'));
const medicines = req(path.join(OUT_DIR, 'src/lib/actions/medicines.js'));
const validation = req(path.join(OUT_DIR, 'src/lib/domain/validation.ts'.replace('.ts', '.js')));
const turnstile = req(path.join(OUT_DIR, 'src/lib/security/turnstile.js'));
const realEphemeral = req(path.join(OUT_DIR, 'src/lib/security/ephemeral-auth.js'));

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed += 1;
}

let pgHarness = null;
try {
  // --- Part 1: Real PG17 tests for migration 012 ---
  pgHarness = await startLocalPostgres();
  const db = await pgHarness.createDisposableDb('mnx_p4_hardening');
  const pool = await db.pool(10);
  try {
    const migrations = readMigrationFiles(REPO_ROOT);
    const mig012 = migrations.find((m) => m.file === '20261230000001_phase4_security_hardening.sql');
    assert.ok(mig012, 'Migration 012 missing');

    const c = await pool.connect();
    try {
      for (const m of migrations) {
        await applyMigrationInTx(c, m.sql);
      }
      // Idempotency: re-run migration 012
      await applyMigrationInTx(c, mig012.sql);

      await test('PG17 migration 012: RPCs locked to service_role (zero browser execute)', async () => {
        const res = await c.query(`
          select
            has_function_privilege('anon', 'public.replace_recovery_codes(uuid, text[])', 'EXECUTE') as rc_anon,
            has_function_privilege('authenticated', 'public.replace_recovery_codes(uuid, text[])', 'EXECUTE') as rc_auth,
            has_function_privilege('service_role', 'public.replace_recovery_codes(uuid, text[])', 'EXECUTE') as rc_srv,
            has_function_privilege('anon', 'public.adjust_medicine_quantity(uuid, uuid, uuid, numeric)', 'EXECUTE') as aq_anon,
            has_function_privilege('authenticated', 'public.adjust_medicine_quantity(uuid, uuid, uuid, numeric)', 'EXECUTE') as aq_auth,
            has_function_privilege('service_role', 'public.adjust_medicine_quantity(uuid, uuid, uuid, numeric)', 'EXECUTE') as aq_srv
        `);
        const r = res.rows[0];
        assert.equal(r.rc_anon, false);
        assert.equal(r.rc_auth, false);
        assert.equal(r.rc_srv, true);
        assert.equal(r.aq_anon, false);
        assert.equal(r.aq_auth, false);
        assert.equal(r.aq_srv, true);
      });

      const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      await c.query(`insert into auth.users (id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
      await c.query(`insert into public.accounts (user_id, email) values ($1, 'a@example.invalid'), ($2, 'b@example.invalid')`, [userA, userB]);
      const pA = await c.query(
        `insert into public.patient_profiles (owner_user_id, patient_id, profile_type, full_name, date_of_birth, gender, blood_group)
         values ($1, 'MNX-HARD-2222', 'self', 'Patient A', '1990-01-01', 'female', 'O+') returning id`,
        [userA],
      );
      const profA = pA.rows[0].id;

      await test('PG17 replace_recovery_codes: atomic replacement & never wipes on invalid input', async () => {
        await c.query(`select public.replace_recovery_codes($1, $2::text[])`, [userA, ['old1', 'old2']]);
        await assert.rejects(() => c.query(`select public.replace_recovery_codes($1, $2::text[])`, [userA, []]));
        await assert.rejects(() => c.query(`select public.replace_recovery_codes($1, $2::text[])`, [userA, ['ok1', '']]));
        const intact = await c.query(`select code_hash from public.recovery_codes where user_id = $1 order by code_hash`, [userA]);
        assert.deepEqual(intact.rows.map((r) => r.code_hash), ['old1', 'old2']);

        const cnt = await c.query(`select public.replace_recovery_codes($1, $2::text[]) as n`, [userA, ['n1', 'n2', 'n3', 'n4']]);
        assert.equal(cnt.rows[0].n, 4);
        const replaced = await c.query(`select code_hash from public.recovery_codes where user_id = $1 order by code_hash`, [userA]);
        assert.deepEqual(replaced.rows.map((r) => r.code_hash), ['n1', 'n2', 'n3', 'n4']);

        // Concurrency test: 2 simultaneous replace_recovery_codes calls (8 each) -> EXACTLY 8 rows remain!
        const set1 = Array.from({ length: 8 }, (_, i) => `concurrent-a-${i}`);
        const set2 = Array.from({ length: 8 }, (_, i) => `concurrent-b-${i}`);
        await Promise.all([
          pool.query(`select public.replace_recovery_codes($1, $2::text[])`, [userA, set1]),
          pool.query(`select public.replace_recovery_codes($1, $2::text[])`, [userA, set2]),
        ]);
        const finalCodes = await c.query(`select code_hash from public.recovery_codes where user_id = $1 order by code_hash`, [userA]);
        const hashes = finalCodes.rows.map((r) => r.code_hash);
        assert.equal(hashes.length, 8, `Expected exactly 8 recovery codes after concurrent replace, got ${hashes.length}`);
        const isAllA = hashes.every((h) => h.startsWith('concurrent-a-'));
        const isAllB = hashes.every((h) => h.startsWith('concurrent-b-'));
        assert.ok(isAllA || isAllB, 'Recovery codes must belong to exactly one winning batch');
      });

      await test('PG17 adjust_medicine_quantity: 8 concurrent decrements lose zero updates & enforce owner', async () => {
        const med = await c.query(
          `insert into public.medicines (owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, next_run_at, quantity_remaining)
           values ($1, $2, 'Med Atomic', '500mg', array['08:00'], array[0,1,2,3,4,5,6]::smallint[], '2026-01-01', now() + interval '1 day', 10)
           returning id`,
          [userA, profA],
        );
        const medId = med.rows[0].id;

        // Cross-user attempt changes nothing
        const cross = await c.query(`select public.adjust_medicine_quantity($1, $2, $3, -5) as q`, [userB, profA, medId]);
        assert.equal(cross.rows[0].q, null);

        // 8 concurrent -1 decrements from 10 -> must equal exact 2.00
        await Promise.all(
          Array.from({ length: 8 }, () =>
            pool.query(`select public.adjust_medicine_quantity($1, $2, $3, -1)`, [userA, profA, medId]),
          ),
        );
        const finalRes = await c.query(`select quantity_remaining from public.medicines where id = $1`, [medId]);
        assert.equal(Number(finalRes.rows[0].quantity_remaining), 2);

        // Clamp at 0
        const clamped = await c.query(`select public.adjust_medicine_quantity($1, $2, $3, -10) as q`, [userA, profA, medId]);
        assert.equal(Number(clamped.rows[0].q), 0);
      });
    } finally {
      c.release();
    }
  } finally {
    await pool.end();
  }

  // --- Part 2: Route, action, validation & SW security checks ---
  await test('/api/account/delete aborts cleanly on pre-revoke DB error & rate-limits', async () => {
    mock.revokeFailTable = 'share_links';
    mock.deleteUserCalled = false;
    mock.storageDelCalled = false;
    const res1 = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res1.status, 500);
    assert.equal(mock.deleteUserCalled, false);
    assert.equal(mock.storageDelCalled, false);
    mock.revokeFailTable = null;

    mock.rateLimit = 'limited';
    const res2 = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res2.status, 429);
    mock.rateLimit = 'allowed';
  });

  await test('/api/auth/mfa/unenroll enforces password, TOTP/aal2, and rate limit', async () => {
    mock.events = [];
    const rNoPw = await unenrollRoute.POST(makeReq('http://localhost:3000/api/auth/mfa/unenroll', { factorId: FACTOR_ID }));
    assert.equal(rNoPw.status, 400);

    mock.pwOk = false;
    const rBadPw = await unenrollRoute.POST(makeReq('http://localhost:3000/api/auth/mfa/unenroll', { factorId: FACTOR_ID, currentPassword: 'bad' }));
    assert.equal(rBadPw.status, 403);
    mock.pwOk = true;

    mock.aal = 'aal1';
    const rNoCode = await unenrollRoute.POST(makeReq('http://localhost:3000/api/auth/mfa/unenroll', { factorId: FACTOR_ID, currentPassword: 'ok' }));
    assert.equal(rNoCode.status, 403);

    const rOk = await unenrollRoute.POST(makeReq('http://localhost:3000/api/auth/mfa/unenroll', { factorId: FACTOR_ID, currentPassword: 'ok', code: '123456' }));
    assert.equal(rOk.status, 200);
    assert.deepEqual(mock.events, ['mfa_unenroll']);
  });

  await test('regenerateRecoveryCodesAction enforces password + TOTP & calls atomic RPC', async () => {
    mock.rpcCalls = [];
    const rNoPw = await notifications.regenerateRecoveryCodesAction();
    assert.ok(rNoPw.error);

    const rNoMfa = await notifications.regenerateRecoveryCodesAction({ currentPassword: 'ok' });
    assert.equal(rNoMfa.mfaRequired, true);

    mock.rpcFail = true;
    const rRpcFail = await notifications.regenerateRecoveryCodesAction({ currentPassword: 'ok', mfaCode: '123456' });
    assert.ok(rRpcFail.error && /remain valid/i.test(rRpcFail.error));
    mock.rpcFail = false;

    const rOk = await notifications.regenerateRecoveryCodesAction({ currentPassword: 'ok', mfaCode: '123456' });
    assert.equal(rOk.ok, true);
    assert.equal(rOk.recoveryCodes.length, 8);
    assert.equal(mock.rpcCalls.at(-1).fn, 'replace_recovery_codes');
  });

  await test('DELETE /api/files/[fileId] deletes DB row first & preserves blob on DB failure', async () => {
    mock.events = [];
    mock.fileDbDelErr = true;
    const rFail = await fileRoute.DELETE(makeReq(`http://localhost:3000/api/files/${FID}`), { params: Promise.resolve({ fileId: FID }) });
    assert.equal(rFail.status, 500);
    assert.deepEqual(mock.events, ['file_db_delete']);
    mock.fileDbDelErr = false;

    mock.events = [];
    mock.storageDelErr = true;
    const rQueued = await fileRoute.DELETE(makeReq(`http://localhost:3000/api/files/${FID}`), { params: Promise.resolve({ fileId: FID }) });
    const dQueued = await rQueued.json();
    assert.equal(rQueued.status, 200);
    assert.equal(dQueued.queuedForRetry, true);
    assert.deepEqual(mock.events, ['file_db_delete', 'storage_delete']);
    mock.storageDelErr = false;
  });

  await test('validation.ts phone regex blocks link injection & invalid chars', async () => {
    assert.equal(validation.emergencyContactSchema.safeParse({ fullName: 'A', phone: '+91 98765-43210', relationship: 'Spouse' }).success, true);
    assert.equal(validation.emergencyContactSchema.safeParse({ fullName: 'A', phone: 'javascript:alert(1)', relationship: 'Spouse' }).success, false);
    assert.equal(validation.emergencyContactSchema.safeParse({ fullName: 'A', phone: '12345abcde', relationship: 'Spouse' }).success, false);
  });

  await test('/api/auth/callback surfaces ?error=link_expired_or_invalid on exchange failure', async () => {
    mock.exchangeErr = 'expired';
    const res = await callbackRoute.GET(makeReq('http://localhost:3000/api/auth/callback?code=old&next=/reset-password'));
    assert.ok(res.location.includes('/forgot-password?error=link_expired_or_invalid'));
    mock.exchangeErr = null;
  });

  await test('public/sw.js validates relative non-protocol-relative URL in notificationclick', async () => {
    const sw = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
    const matches = sw.match(/startsWith\('\/'\)\s*&&\s*!.*startsWith\('\/\/'\)/g) ?? [];
    assert.ok(matches.length >= 2, `Expected >=2 URL safety checks in sw.js, found ${matches.length}`);
  });

  await test('H2: prepareTurnstileForAuth avoids double-spend and fails closed in both modes', async () => {
    const prevFlag = process.env.SUPABASE_CAPTCHA_ENABLED;
    const prevSecret = process.env.TURNSTILE_SECRET_KEY;
    const prevEnv = process.env.NODE_ENV;
    try {
      // Mode 1: Supabase CAPTCHA enabled -> forward token without calling siteverify, reject blank
      process.env.SUPABASE_CAPTCHA_ENABLED = 'true';
      const blank = await turnstile.prepareTurnstileForAuth('   ', '127.0.0.1');
      assert.equal(blank.ok, false);
      const fwd = await turnstile.prepareTurnstileForAuth('tok-abc-123', '127.0.0.1');
      assert.equal(fwd.ok, true);
      assert.equal(fwd.supabaseCaptchaToken, 'tok-abc-123');

      // Mode 2: Default (Supabase CAPTCHA off) -> production fails closed when secret missing
      delete process.env.SUPABASE_CAPTCHA_ENABLED;
      delete process.env.TURNSTILE_SECRET_KEY;
      process.env.NODE_ENV = 'production';
      const prodFail = await turnstile.prepareTurnstileForAuth('tok-abc-123', '127.0.0.1');
      assert.equal(prodFail.ok, false);

      // Verify all 3 auth routes forward captchaToken option
      for (const rel of [
        'src/app/api/auth/login/route.ts',
        'src/app/api/auth/signup/route.ts',
        'src/app/api/auth/forgot-password/route.ts',
      ]) {
        const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
        assert.ok(src.includes('prepareTurnstileForAuth'), `${rel} missing prepareTurnstileForAuth`);
        assert.ok(src.includes('captchaToken:'), `${rel} missing captchaToken forwarding`);
      }
    } finally {
      if (prevFlag === undefined) delete process.env.SUPABASE_CAPTCHA_ENABLED;
      else process.env.SUPABASE_CAPTCHA_ENABLED = prevFlag;
      if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
      else process.env.TURNSTILE_SECRET_KEY = prevSecret;
      process.env.NODE_ENV = prevEnv;
    }
  });

  await test('M3: TurnstileWidget preserves resetSignal, handles blocked script across navigation, and cleans up', async () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/features/TurnstileWidget.tsx'), 'utf8');
    assert.ok(src.includes('resetSignal'), 'Must preserve Claude resetSignal prop');
    assert.ok(src.includes("dataset.turnstileStatus = 'error'"), 'Must record blocked/error script status');
    assert.ok(src.includes("dataset.turnstileStatus === 'error'"), 'Must detect already-failed script on next page mount');
    assert.ok(src.includes("addEventListener('load', handleScriptLoad)"), 'Must attach load listener for existing loading script');
    assert.ok(src.includes("'error-callback'"), 'Must handle Turnstile error-callback');
    assert.ok(src.includes('window.turnstile?.remove?.'), 'Must clean up widget on unmount');
    assert.ok(src.includes("removeEventListener('load', handleScriptLoad)"), 'Must remove load listener on unmount');
    assert.ok(src.includes('Retry'), 'Must show visible Retry button on load error');
  });

  await test('Fix #1: medicine quantity concurrency (Taken+Taken, Taken+Undo, Taken+Refill, supply error)', async () => {
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const slotIso = fromZonedTime(`${todayStr}T08:00:00`, 'Asia/Kolkata').toISOString();

    // Taken + Taken simultaneously -> 10 becomes 9 (NOT 8!)
    mock.medState.quantity_remaining = 10;
    mock.doseLogRow = null;
    mock.doseInsertDelayMs = 20;
    const [t1, t2] = await Promise.all([
      medicines.logDoseAction(PID, MED_ID, 'taken', slotIso),
      medicines.logDoseAction(PID, MED_ID, 'taken', slotIso),
    ]);
    mock.doseInsertDelayMs = 0;
    assert.equal([t1, t2].filter((r) => r.ok === true).length, 1);
    assert.equal([t1, t2].filter((r) => Boolean(r.error)).length, 1);
    assert.equal(mock.medState.quantity_remaining, 9);

    // Taken + Undo (missed) -> 9 returns to 10; concurrent stale writer rejected
    const undoRes = await medicines.logDoseAction(PID, MED_ID, 'missed', slotIso);
    assert.equal(undoRes.ok, true);
    assert.equal(mock.medState.quantity_remaining, 10);

    // Taken + Refill simultaneously -> 10 - 1 + 5 = 14
    mock.doseLogRow = null;
    const [takeRes, refillRes] = await Promise.all([
      medicines.logDoseAction(PID, MED_ID, 'taken', slotIso),
      medicines.refillMedicineAction(MED_ID, 5),
    ]);
    assert.equal(takeRes.ok, true);
    assert.equal(refillRes.ok, true);
    assert.equal(mock.medState.quantity_remaining, 14);

    // Dose saved + supply RPC failure -> honest error, NOT hidden
    mock.doseLogRow = null;
    mock.adjQtyFail = true;
    const errRes = await medicines.logDoseAction(PID, MED_ID, 'taken', slotIso);
    mock.adjQtyFail = false;
    assert.equal(errRes.doseSaved, true);
    assert.ok(errRes.error && /supply could not be updated/i.test(errRes.error));
  });

  await test('Fix #2: run-scheduled-backup.ps1 pruning touches ONLY exact MediNexora files and keeps newest', async () => {
    if (process.platform !== 'win32') return;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-backup-prune-'));
    try {
      const oldDate = new Date(Date.now() - 25 * 86_400_000);
      const newestOldDate = new Date(Date.now() - 20 * 86_400_000);
      const writeAged = (name, dt) => {
        const fp = path.join(tempDir, name);
        fs.writeFileSync(fp, 'synthetic');
        fs.utimesSync(fp, dt, dt);
      };
      const mkAgedDir = (name, dt) => {
        const dp = path.join(tempDir, name);
        fs.mkdirSync(dp, { recursive: true });
        fs.writeFileSync(path.join(dp, 'item.enc'), 'synthetic');
        fs.utimesSync(dp, dt, dt);
      };

      // Unrelated files & folders MUST survive!
      writeAged('personal-notes.enc', oldDate);
      writeAged('random-backup.json.enc', oldDate);
      writeAged('tax-2026.pdf', oldDate);
      mkAgedDir('files-family-vacation', oldDate);

      // Superseded old exact MediNexora backups (should be deleted)
      writeAged('medinexora-db-2026-12-01T00-00-00-000Z.json.enc', oldDate);
      writeAged('files-2026-12-01T00-00-00-000Z.manifest.json.enc', oldDate);
      mkAgedDir('files-2026-12-01T00-00-00-000Z', oldDate);

      // Newest exact MediNexora backups (older than 14 days, MUST be preserved!)
      writeAged('medinexora-db-2026-12-05T00-00-00-000Z.json.enc', newestOldDate);
      writeAged('files-2026-12-05T00-00-00-000Z.manifest.json.enc', newestOldDate);
      mkAgedDir('files-2026-12-05T00-00-00-000Z', newestOldDate);

      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(REPO_ROOT, 'scripts/run-scheduled-backup.ps1'), '-PruneOnly', '-RetentionDays', '14'],
        { env: { ...process.env, BACKUP_PRUNE_DIR: tempDir }, stdio: 'pipe' },
      );

      // Unrelated files/folders untouched
      assert.equal(fs.existsSync(path.join(tempDir, 'personal-notes.enc')), true);
      assert.equal(fs.existsSync(path.join(tempDir, 'random-backup.json.enc')), true);
      assert.equal(fs.existsSync(path.join(tempDir, 'tax-2026.pdf')), true);
      assert.equal(fs.existsSync(path.join(tempDir, 'files-family-vacation')), true);
      // Old superseded deleted
      assert.equal(fs.existsSync(path.join(tempDir, 'medinexora-db-2026-12-01T00-00-00-000Z.json.enc')), false);
      assert.equal(fs.existsSync(path.join(tempDir, 'files-2026-12-01T00-00-00-000Z.manifest.json.enc')), false);
      assert.equal(fs.existsSync(path.join(tempDir, 'files-2026-12-01T00-00-00-000Z')), false);
      // Newest ALWAYS preserved
      assert.equal(fs.existsSync(path.join(tempDir, 'medinexora-db-2026-12-05T00-00-00-000Z.json.enc')), true);
      assert.equal(fs.existsSync(path.join(tempDir, 'files-2026-12-05T00-00-00-000Z.manifest.json.enc')), true);
      assert.equal(fs.existsSync(path.join(tempDir, 'files-2026-12-05T00-00-00-000Z')), true);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  await test('Fix #4: login & forgot-password show neutral expired-link messages and exact MediNexora text', async () => {
    const loginSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/(auth)/login/page.tsx'), 'utf8');
    const forgotSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/(auth)/forgot-password/page.tsx'), 'utf8');
    assert.ok(loginSrc.includes('Email verified! You can now log in to MediNexora.'));
    assert.ok(loginSrc.includes('link_expired_or_invalid'));
    assert.ok(loginSrc.includes('another browser or device'));
    assert.ok(forgotSrc.includes('link_expired_or_invalid'));
  });

  await test('Fix #5: ephemeral-auth requires SUPABASE_SERVICE_ROLE_KEY (fails closed without it)', async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevSvc = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    try {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-only';
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const res = await realEphemeral.verifyPasswordWithoutMutatingSession('a@example.invalid', 'Pw12345678');
      assert.equal(res.ok, false);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevSvc === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSvc;
      if (prevAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    }
  });

  console.log(`\nPhase 4 hardening suite: ${passed} passed, 0 failed.`);
} finally {
  if (pgHarness) await pgHarness.stop();
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
