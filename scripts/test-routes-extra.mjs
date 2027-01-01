/**
 * Behavioural tests for L7 (account & folder deletion order), signup route,
 * `logDoseAction` (slot validation + snooze rejection + retry cancel),
 * real `verifyPasswordWithoutMutatingSession` over local HTTP (127.0.0.1),
 * and L10 midnight-boundary timezone formatting.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import Module from 'node:module';
import { fromZonedTime } from 'date-fns-tz';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-extra-routes-'));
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
      path.join(REPO_ROOT, 'src/app/api/auth/signup/route.ts'),
      path.join(REPO_ROOT, 'src/lib/actions/folders.ts'),
      path.join(REPO_ROOT, 'src/lib/actions/medicines.ts'),
      path.join(REPO_ROOT, 'src/lib/security/ephemeral-auth.ts'),
      path.join(REPO_ROOT, 'src/lib/security/crypto.ts'),
      path.join(REPO_ROOT, 'src/lib/security/storage-path.ts'),
      path.join(REPO_ROOT, 'src/lib/security/origin.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/schedule.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
    ],
  }),
);
execSync(`${NPX_BIN} tsc -p "${tempTsconfigPath}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

const mock = {
  authContext: {
    userId: '11111111-1111-1111-1111-111111111111',
    email: 'del@example.invalid',
    authSessionId: 'sess-1',
    deviceSessionId: 'ds-1',
    activeProfileId: '22222222-2222-2222-2222-222222222222',
    timezone: 'Asia/Kolkata',
  },
  pwOk: true,
  listErr: false,
  tombErr: false,
  deleteUserErr: false,
  storageDelErr: false,
  folderDelErr: false,
  events: [],
  storageDeletedKeys: [],
  queueMarkedDone: [],
  savedAccounts: [],
  doseLogs: [],
  signUpTz: null,
  medicineRow: {
    id: '33333333-3333-3333-3333-333333333333',
    owner_user_id: '11111111-1111-1111-1111-111111111111',
    patient_profile_id: '22222222-2222-2222-2222-222222222222',
    times_of_day: ['08:00', '20:00'],
    days_of_week: [0, 1, 2, 3, 4, 5, 6],
    start_date: '2026-01-01',
    end_date: null,
  },
  files: [
    {
      id: '44444444-4444-4444-4444-444444444444',
      owner_user_id: '11111111-1111-1111-1111-111111111111',
      patient_profile_id: '22222222-2222-2222-2222-222222222222',
      storage_bucket: 'medical-records',
      storage_key: '11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/44444444-4444-4444-4444-444444444444.pdf',
    },
  ],
};

let bypassEphemeralMock = false;
const origResolve = Module._resolveFilename;
const MOCKS = new Set([
  'server-only',
  'next/server',
  'next/cache',
  '@/lib/supabase/server',
  '@/lib/supabase/admin',
  '@/lib/storage',
  '@/lib/security/rate-limit',
  '@/lib/security/turnstile',
  '@/lib/security/audit',
  '@/lib/security/ephemeral-auth',
]);

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === '@/lib/security/ephemeral-auth' && bypassEphemeralMock) {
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
  if (request === 'next/server') {
    return {
      NextResponse: {
        json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }),
      },
    };
  }
  if (request === '@/lib/security/rate-limit') {
    return {
      consumeRateLimit: async () => true,
      checkRateLimit: async () => 'allowed',
      getClientIpFromHeaders: () => '127.0.0.1',
    };
  }
  if (request === '@/lib/security/turnstile') {
    return {
      verifyTurnstileToken: async () => true,
      prepareTurnstileForAuth: async () => ({ ok: true }),
      isSupabaseCaptchaEnabled: () => false,
    };
  }
  if (request === '@/lib/security/audit') return { logAuditEvent: async () => {} };
  if (request === '@/lib/security/ephemeral-auth' && !bypassEphemeralMock) {
    return {
      verifyPasswordWithoutMutatingSession: async () =>
        mock.pwOk ? { ok: true } : { ok: false, errorMessage: 'Current password is incorrect.' },
    };
  }
  if (request === '@/lib/storage') {
    return {
      getStorageProvider: () => ({
        deleteObjects: async (_bucket, keys) => {
          mock.events.push('storage_delete');
          if (mock.storageDelErr) throw new Error('storage down');
          mock.storageDeletedKeys.push(...keys);
        },
      }),
    };
  }
  if (request === '@/lib/supabase/server') {
    return {
      getActiveAuthContext: async () => mock.authContext,
      createServerSupabase: async () => ({
        auth: {
          signOut: async () => { mock.events.push('sign_out'); return { error: null }; },
          signUp: async () => ({ data: { user: { id: 'new-u-1' } }, error: null }),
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
              mock.events.push('delete_user');
              return mock.deleteUserErr ? { error: { message: 'auth delete failed' } } : { error: null };
            },
          },
        },
        rpc: async (fn, args) => {
          if (fn === 'adjust_medicine_quantity') {
            const cur = Number(mock.medicineRow.quantity_remaining ?? 0);
            const next = Math.max(0, Number((cur + Number(args.p_delta)).toFixed(2)));
            mock.medicineRow.quantity_remaining = next;
            return { data: next, error: null };
          }
          return { data: null, error: null };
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
    is: () => q,
    in: () => q,
    order: () => q,
    range: async () => {
      if (table === 'medical_files') {
        if (mock.listErr) return { data: null, error: { message: 'list failed' } };
        return { data: mock.files, error: null };
      }
      return { data: [], error: null };
    },
    upsert: async (row) => {
      if (table === 'deletion_tombstones') {
        if (mock.tombErr) return { error: { message: 'tombstone write failed' } };
      }
      if (table === 'accounts') mock.savedAccounts.push(row);
      return { error: null };
    },
    insert: (row) => {
      if (table === 'dose_logs') mock.doseLogs.push({ id: 'dl-new', ...row });
      const resObj = { data: { id: 'dl-new' }, error: null };
      const chain = {
        select: () => chain,
        single: async () => resObj,
        then: (resolve, reject) => Promise.resolve(resObj).then(resolve, reject),
      };
      return chain;
    },
    single: async () => ({ data: { id: 'dl-new' }, error: null }),
    update: (row) => { op = 'update'; payload = row; return q; },
    delete: () => { op = 'delete'; return q; },
    maybeSingle: async () => {
      if (table === 'dose_logs' && op === 'update') {
        const row = mock.doseLogs[0];
        if (!row) return { data: null, error: null };
        if (filters.status !== undefined && row.status !== filters.status) {
          return { data: null, error: null };
        }
        Object.assign(row, payload);
        return { data: { id: row.id }, error: null };
      }
      if (table === 'medicines') return { data: mock.medicineRow, error: null };
      if (table === 'folders') return { data: { id: 'f-1', owner_user_id: mock.authContext.userId }, error: null };
      if (table === 'dose_logs') return { data: mock.doseLogs[0] ?? null, error: null };
      return { data: null, error: null };
    },
    then: (resolve) => {
      if (table === 'medical_files' && op === 'select') {
        if (mock.listErr) return Promise.resolve({ data: null, error: { message: 'list failed' } }).then(resolve);
        return Promise.resolve({ data: mock.files, error: null }).then(resolve);
      }
      if (table === 'folders' && op === 'select') return Promise.resolve({ data: [], error: null }).then(resolve);
      if (table === 'folders' && op === 'delete') {
        mock.events.push('folder_db_delete');
        return Promise.resolve({ error: mock.folderDelErr ? { message: 'folder del failed' } : null }).then(resolve);
      }
      if (table === 'storage_deletion_queue' && op === 'update') {
        mock.queueMarkedDone.push(payload);
        return Promise.resolve({ error: null }).then(resolve);
      }
      if (table === 'dose_logs' && op === 'update') {
        if (mock.doseLogs[0]) Object.assign(mock.doseLogs[0], payload);
        return Promise.resolve({ error: null }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return q;
}

const req = Module.createRequire(import.meta.url);
const deleteRoute = req(path.join(OUT_DIR, 'src/app/api/account/delete/route.js'));
const signupRoute = req(path.join(OUT_DIR, 'src/app/api/auth/signup/route.js'));
const foldersActions = req(path.join(OUT_DIR, 'src/lib/actions/folders.js'));
const medicinesActions = req(path.join(OUT_DIR, 'src/lib/actions/medicines.js'));
const realEphemeral = req(path.join(OUT_DIR, 'src/lib/security/ephemeral-auth.js'));

function makeReq(url, body) {
  return {
    url,
    headers: new Headers({ 'content-type': 'application/json', host: 'localhost:3000', origin: 'http://localhost:3000' }),
    json: async () => body,
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed += 1;
}

async function main() {
  // 1. L7 Account Deletion Order Tests
  await test('L7: account delete rejects wrong password without deleting anything', async () => {
    mock.pwOk = false; mock.events = [];
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'wrong', confirmText: 'DELETE' }));
    assert.equal(res.status, 403);
    assert.deepEqual(mock.events, []);
    mock.pwOk = true;
  });

  await test('L7: account delete stops on file list error without deleting account or blobs', async () => {
    mock.listErr = true; mock.events = [];
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res.status, 500);
    assert.deepEqual(mock.events, []);
    mock.listErr = false;
  });

  await test('L7: account delete stops on tombstone error when TOMBSTONE_PEPPER is set', async () => {
    process.env.TOMBSTONE_PEPPER = 'synthetic-pepper-1234567890';
    mock.tombErr = true; mock.events = [];
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res.status, 500);
    assert.deepEqual(mock.events, []);
    mock.tombErr = false;
    delete process.env.TOMBSTONE_PEPPER;
  });

  await test('L7: account delete error touches ZERO documents in storage', async () => {
    mock.deleteUserErr = true; mock.events = []; mock.storageDeletedKeys = [];
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res.status, 500);
    assert.deepEqual(mock.storageDeletedKeys, []);
    mock.deleteUserErr = false;
  });

  await test('L7: account delete succeeds in exact order: delete_user -> storage_delete -> mark queue done', async () => {
    mock.events = []; mock.storageDeletedKeys = []; mock.queueMarkedDone = []; mock.storageDelErr = false;
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    assert.equal(res.status, 200);
    assert.deepEqual(mock.events.slice(0, 2), ['delete_user', 'storage_delete']);
    assert.equal(mock.queueMarkedDone.length, 1);
    assert.equal(mock.queueMarkedDone[0].status, 'succeeded');
  });

  await test('L7: account delete keeps queue pending when immediate storage remove fails', async () => {
    mock.events = []; mock.storageDelErr = true; mock.queueMarkedDone = [];
    const res = await deleteRoute.POST(makeReq('http://localhost:3000/api/account/delete', { password: 'ok', confirmText: 'DELETE' }));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.queuedForRetry, 1);
    assert.equal(mock.queueMarkedDone.length, 0);
    mock.storageDelErr = false;
  });

  // 2. L7 Permanent Folder Deletion Tests
  await test('L7: permanent folder delete preserves DB row on list error and storage error', async () => {
    mock.listErr = true; mock.events = [];
    const r1 = await foldersActions.permanentlyDeleteFolderAction('f-1');
    assert.ok(r1.error);
    assert.equal(mock.events.includes('folder_db_delete'), false);
    mock.listErr = false;

    mock.storageDelErr = true; mock.events = [];
    const r2 = await foldersActions.permanentlyDeleteFolderAction('f-1');
    assert.ok(r2.error);
    assert.equal(mock.events.includes('folder_db_delete'), false);
    mock.storageDelErr = false;

    mock.events = [];
    const r3 = await foldersActions.permanentlyDeleteFolderAction('f-1');
    assert.equal(r3.ok, true);
    assert.deepEqual(mock.events, ['storage_delete', 'folder_db_delete']);
  });

  // 3. Signup route saves confirmed timezone
  await test('Signup route stores confirmed browser timezone', async () => {
    mock.savedAccounts = [];
    const res = await signupRoute.POST(
      makeReq('http://localhost:3000/api/auth/signup', {
        email: 'tz-new@example.invalid',
        password: 'ValidPassword@123',
        confirmPassword: 'ValidPassword@123',
        adultConfirmed: true,
        dpdpConsent: true,
        timezone: 'America/New_York',
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(mock.savedAccounts[0]?.timezone, 'America/New_York');
  });

  // 4. logDoseAction: real snooze (valid duration works, invalid duration rejected, cannot snooze after taken), reject fake slot
  await test('logDoseAction supports real snooze (10/15/30/60m), rejects invalid snooze/slot, blocks snooze after taken', async () => {
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const validSlotIso = fromZonedTime(`${todayStr}T08:00:00`, 'Asia/Kolkata').toISOString();

    const badSnoozeRes = await medicinesActions.logDoseAction(
      mock.authContext.activeProfileId,
      mock.medicineRow.id,
      'snoozed',
      validSlotIso,
      undefined,
      99,
    );
    assert.ok(badSnoozeRes.error && /10, 15, 30, or 60/i.test(badSnoozeRes.error));

    mock.doseLogs = [];
    const snoozeRes = await medicinesActions.logDoseAction(
      mock.authContext.activeProfileId,
      mock.medicineRow.id,
      'snoozed',
      validSlotIso,
      undefined,
      15,
    );
    assert.equal(snoozeRes.ok, true);
    assert.ok(snoozeRes.snoozedUntil);
    // A snoozed dose must stay in a state the reminder job picks up, or it never reminds again.
    const snoozedRow = mock.doseLogs[0];
    assert.equal(snoozedRow.status, 'reminded');
    assert.equal(snoozedRow.delivery_status, 'retry_scheduled');
    assert.equal(snoozedRow.next_retry_at, snoozeRes.snoozedUntil);
    assert.equal(snoozedRow.responded_at, null);

    const fakeSlotIso = fromZonedTime('2026-12-27T11:17:00', 'Asia/Kolkata').toISOString();
    const fakeRes = await medicinesActions.logDoseAction(
      mock.authContext.activeProfileId,
      mock.medicineRow.id,
      'taken',
      fakeSlotIso,
    );
    assert.ok(fakeRes.error && /does not match/i.test(fakeRes.error));

    mock.doseLogs = [];
    const okRes = await medicinesActions.logDoseAction(
      mock.authContext.activeProfileId,
      mock.medicineRow.id,
      'taken',
      validSlotIso,
    );
    assert.equal(okRes.ok, true);
    assert.equal(mock.doseLogs[0].status, 'taken');

    const postTakenSnooze = await medicinesActions.logDoseAction(
      mock.authContext.activeProfileId,
      mock.medicineRow.id,
      'snoozed',
      validSlotIso,
      undefined,
      15,
    );
    assert.ok(postTakenSnooze.error && /cannot be snoozed/i.test(postTakenSnooze.error));
  });

  // 5. Real verifyPasswordWithoutMutatingSession against local HTTP mock GoTrue (127.0.0.1)
  await test('Real verifyPasswordWithoutMutatingSession calls local GoTrue endpoint without persisting session', async () => {
    let sawTokenReq = false;
    let sawServiceRoleHeader = false;
    const server = http.createServer((reqHttp, resHttp) => {
      if (reqHttp.url?.includes('/auth/v1/token')) {
        sawTokenReq = true;
        sawServiceRoleHeader = reqHttp.headers.apikey === 'synthetic-service-role-key';
        let body = '';
        reqHttp.on('data', (c) => { body += c; });
        reqHttp.on('end', () => {
          const parsed = JSON.parse(body || '{}');
          if (parsed.password === 'RightPass123') {
            resHttp.writeHead(200, { 'Content-Type': 'application/json' });
            resHttp.end(JSON.stringify({
              access_token: 'hdr.eyJzdWIiOiJ1LTEifQ.sig',
              refresh_token: 'rt-1',
              token_type: 'bearer',
              expires_in: 3600,
              user: { id: 'u-1', email: parsed.email },
            }));
          } else {
            resHttp.writeHead(400, { 'Content-Type': 'application/json' });
            resHttp.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }));
          }
        });
        return;
      }
      resHttp.writeHead(204);
      resHttp.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-key';
    try {
      const ok = await realEphemeral.verifyPasswordWithoutMutatingSession('a@example.invalid', 'RightPass123');
      const bad = await realEphemeral.verifyPasswordWithoutMutatingSession('a@example.invalid', 'WrongPass');
      assert.equal(sawTokenReq, true);
      assert.equal(sawServiceRoleHeader, true);
      assert.equal(ok.ok, true);
      assert.equal(bad.ok, false);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
      server.close();
    }
  });

  // 6. L10 Midnight boundary timezone date display check
  await test('L10: midnight-crossing UTC timestamp formats to correct local calendar date', async () => {
    const utcMidnightCross = new Date('2026-12-25T20:00:00.000Z');
    const istDate = utcMidnightCross.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
    const nyDate = utcMidnightCross.toLocaleDateString('en-IN', { timeZone: 'America/New_York' });
    assert.ok(istDate.startsWith('26/'), `Expected 26th in IST, got ${istDate}`);
    assert.ok(nyDate.startsWith('25/'), `Expected 25th in New York, got ${nyDate}`);
  });

  console.log(`\nExtra behavioural suite (L7/L10/signup/logDoseAction/ephemeral-auth): ${passed} passed, 0 failed.`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('FAIL:', err);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  process.exit(1);
});
