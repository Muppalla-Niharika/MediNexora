/**
 * Behavioural tests for Section 3 (Login, 2FA, Resumable Lost-Phone Recovery, Share PIN).
 * Loads the REAL TypeScript source files (`recovery-ops.ts`, `login/route.ts`, `callback/route.ts`,
 * `reset-password/route.ts`, `mfa/verify/route.ts`, `shares/public/[token]/route.ts`).
 * The fake Supabase client strictly refuses `updateUser({ password })` below `aal2`
 * when verified TOTP 2FA is enabled, matching real Supabase GoTrue behaviour.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import Module from 'node:module';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-routes-test-'));

// Transpile real TS files cleanly via a temporary tsconfig extending project tsconfig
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
      path.join(REPO_ROOT, 'src/lib/security/recovery-ops.ts'),
      path.join(REPO_ROOT, 'src/lib/security/crypto.ts'),
      path.join(REPO_ROOT, 'src/lib/security/origin.ts'),
      path.join(REPO_ROOT, 'src/lib/security/device-session.ts'),
      path.join(REPO_ROOT, 'src/lib/security/storage-path.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/login/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/callback/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/reset-password/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/mfa/verify/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/shares/public/[token]/route.ts'),
    ],
  }),
);
execSync(`npx.cmd tsc -p "${tempTsconfigPath}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

// Controllable in-memory mock state
const mockState = {
  cookies: new Map(),
  mfaEnabled: true,
  aalLevel: 'aal1',
  mfaLookupError: false,
  recoveryTokenSaveError: false,
  rateLimitAllowed: true,
  updateUserByIdCalls: 0,
  deleteFactorCalls: 0,
  failNextPwUpdate: false,
  failNextDeleteFactor: false,
  sessionsRevoked: false,
  pushDeactivated: false,
  auditEvents: [],
  inAppNotices: [],
  signOutCalls: 0,
  user: { id: '11111111-1111-1111-1111-111111111111', email: 'test@example.invalid' },
  factors: [{ id: 'f1111111-1111-1111-1111-111111111111', status: 'verified', friendly_name: 'Phone' }],
  recoveryOps: new Map(),
  recoveryTokens: new Map(),
  recoveryCodes: new Map(),
  shareLinks: new Map(),
  deviceSessions: [],
};

const origResolve = Module._resolveFilename;
const MOCK_NAMES = new Set([
  'server-only',
  'next/headers',
  'next/server',
  '@/lib/supabase/server',
  '@/lib/supabase/admin',
  '@/lib/security/ephemeral-auth',
  '@/lib/security/rate-limit',
  '@/lib/security/turnstile',
  '@/lib/security/audit',
  '@/lib/storage',
]);
Module._resolveFilename = function (request, parent, isMain, options) {
  if (MOCK_NAMES.has(request)) return request;
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT_DIR, 'src', request.slice(2)), parent, isMain, options);
  }
  try {
    return origResolve.call(this, request, parent, isMain, options);
  } catch (err) {
    if (err?.code === 'MODULE_NOT_FOUND' && !request.startsWith('.') && !path.isAbsolute(request)) {
      return origResolve.call(this, request, parent, isMain, {
        ...options,
        paths: [path.join(REPO_ROOT, 'node_modules')],
      });
    }
    throw err;
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  if (request === 'next/headers') {
    return {
      cookies: async () => ({
        get: (k) => (mockState.cookies.has(k) ? { value: mockState.cookies.get(k) } : undefined),
        set: (k, v, opts) => {
          if (opts?.maxAge === 0) mockState.cookies.delete(k);
          else mockState.cookies.set(k, v);
        },
        getAll: () => [],
      }),
    };
  }
  if (request === 'next/server') {
    return {
      NextResponse: {
        json: (body, init = {}) => ({
          status: init.status ?? 200,
          json: async () => body,
          headers: new Map(),
        }),
        redirect: (url) => ({ status: 302, redirectUrl: String(url), headers: new Map() }),
      },
    };
  }
  if (request === '@/lib/security/rate-limit') {
    return {
      consumeRateLimit: async () => mockState.rateLimitAllowed,
      getClientIpFromHeaders: () => '127.0.0.1',
    };
  }
  if (request === '@/lib/security/turnstile') {
    return { verifyTurnstileToken: async () => true };
  }
  if (request === '@/lib/security/ephemeral-auth') {
    return {
      verifyPasswordWithoutMutatingSession: async (_email, pw) =>
        pw === 'CorrectPass1' ? { ok: true } : { ok: false, errorMessage: 'Current password is incorrect.' },
    };
  }
  if (request === '@/lib/security/audit') {
    return {
      logAuditEvent: async (ev) => {
        mockState.auditEvents.push(ev);
      },
    };
  }
  if (request === '@/lib/storage') {
    return {
      getStorageProvider: () => ({
        createSignedReadUrl: async (_b, key) => `https://signed.example.invalid/${key}`,
      }),
    };
  }
  if (request === '@/lib/supabase/server') {
    return {
      extractJwtSessionId: () => 'sess-123',
      createServerSupabase: async () => ({
        auth: {
          signInWithPassword: async ({ password }) =>
            password === 'CorrectPass1'
              ? {
                  data: {
                    user: mockState.user,
                    session: { access_token: 'a.b.c' },
                  },
                  error: null,
                }
              : { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } },
          signOut: async () => {
            mockState.signOutCalls += 1;
            return { error: null };
          },
          getUser: async () => ({ data: { user: mockState.user }, error: null }),
          getSession: async () => ({ data: { session: { access_token: 'a.b.c' } }, error: null }),
          exchangeCodeForSession: async () => ({ data: { user: mockState.user }, error: null }),
          updateUser: async ({ password }) => {
            // Match real Supabase: refuse password change below aal2 when verified MFA exists!
            if (mockState.mfaEnabled && mockState.aalLevel !== 'aal2') {
              return { error: { message: 'AAL2 session is required to update password' } };
            }
            return { data: { user: mockState.user, passwordLen: password.length }, error: null };
          },
          mfa: {
            getAuthenticatorAssuranceLevel: async () =>
              mockState.mfaLookupError
                ? { data: null, error: { message: 'MFA service down' } }
                : { data: { currentLevel: mockState.aalLevel }, error: null },
            listFactors: async () =>
              mockState.mfaLookupError
                ? { data: null, error: { message: 'MFA service down' } }
                : {
                    data: { totp: mockState.mfaEnabled ? mockState.factors : [] },
                    error: null,
                  },
            challenge: async () => ({ data: { id: 'chal-1' }, error: null }),
            verify: async ({ code }) =>
              code === '654321'
                ? ((mockState.aalLevel = 'aal2'), { data: { ok: true }, error: null })
                : { data: null, error: { message: 'Invalid TOTP' } },
          },
        },
      }),
    };
  }
  if (request === '@/lib/supabase/admin') {
    return { createAdminClient: () => makeFakeAdmin() };
  }
  return origLoad.call(this, request, parent, isMain);
};

function makeFakeAdmin() {
  return {
    auth: {
      admin: {
        updateUserById: async () => {
          mockState.updateUserByIdCalls += 1;
          if (mockState.failNextPwUpdate) {
            mockState.failNextPwUpdate = false;
            return { error: { message: 'transient auth error' } };
          }
          return { error: null };
        },
        mfa: {
          listFactors: async () => ({ data: { factors: mockState.factors }, error: null }),
          deleteFactor: async ({ id }) => {
            mockState.deleteFactorCalls += 1;
            if (mockState.failNextDeleteFactor) {
              mockState.failNextDeleteFactor = false;
              return { error: { message: 'transient delete error' } };
            }
            mockState.factors = mockState.factors.filter((f) => f.id !== id);
            return { error: null };
          },
        },
      },
    },
    rpc: async (name, args) => {
      if (name === 'start_recovery_operation') {
        const opId = 'op-' + (mockState.recoveryOps.size + 1);
        const code = [...mockState.recoveryCodes.values()].find((c) => c.id === args.p_recovery_code_id && !c.used_at);
        if (!code) return { data: { ok: false, reason: 'invalid_recovery_code' }, error: null };
        if (args.p_recovery_token_hash) {
          const tok = [...mockState.recoveryTokens.values()].find((t) => t.token_hash === args.p_recovery_token_hash && !t.consumed_at);
          if (!tok) return { data: { ok: false, reason: 'invalid_recovery_token' }, error: null };
          tok.consumed_at = new Date().toISOString();
        }
        code.used_at = new Date().toISOString();
        mockState.recoveryOps.set(opId, {
          id: opId,
          user_id: args.p_user_id,
          token_hash: args.p_operation_token_hash,
          purpose: args.p_purpose,
          password_change_requested: args.p_password_change_requested,
          password_changed_at: null,
          factors_removed_at: null,
          sessions_revoked_at: null,
          completed_at: null,
          last_error: null,
          expires_at: new Date(Date.now() + 900_000).toISOString(),
        });
        const remaining = [...mockState.recoveryCodes.values()].filter((c) => !c.used_at).length;
        return { data: { ok: true, operation_id: opId, remaining_codes: remaining }, error: null };
      }
      if (name === 'reserve_share_pin_attempt') {
        const s = mockState.shareLinks.get(args.p_share_id);
        if (!s || s.revoked_at || s.locked_at || s.failed_pin_attempts >= args.p_max_attempts) {
          return { data: { allowed: false, locked: true, remaining_attempts: 0 }, error: null };
        }
        s.failed_pin_attempts += 1;
        if (s.failed_pin_attempts >= args.p_max_attempts) s.locked_at = new Date().toISOString();
        return {
          data: {
            allowed: true,
            attempt_number: s.failed_pin_attempts,
            locked: Boolean(s.locked_at),
            remaining_attempts: Math.max(0, args.p_max_attempts - s.failed_pin_attempts),
          },
          error: null,
        };
      }
      if (name === 'reset_share_pin_attempts') {
        const s = mockState.shareLinks.get(args.p_share_id);
        if (s) {
          s.failed_pin_attempts = 0;
          s.locked_at = null;
        }
        return { data: null, error: null };
      }
      if (name === 'record_share_view') {
        const s = mockState.shareLinks.get(args.p_share_id);
        if (!s || s.view_count >= s.max_views) return { data: { allowed: false }, error: null };
        s.view_count += 1;
        return { data: { allowed: true, view_count: s.view_count, remaining_views: s.max_views - s.view_count }, error: null };
      }
      return { data: { status: 'registered', session_id: 'ds-1' }, error: null };
    },
    from: (table) => makeQuery(table),
  };
}

function makeQuery(table) {
  const filters = [];
  let mode = 'select';
  let payload = null;
  const q = {
    select: () => q,
    upsert: async () => ({ error: null }),
    insert: (row) => {
      mode = 'insert';
      payload = row;
      if (table === 'recovery_tokens' && mockState.recoveryTokenSaveError) {
        return { error: { message: 'db write failed' } };
      }
      if (table === 'recovery_tokens') mockState.recoveryTokens.set(row.token_hash, { ...row, id: 'rt-1', consumed_at: null });
      if (table === 'in_app_notifications') mockState.inAppNotices.push(row);
      return { error: null };
    },
    update: (row) => {
      mode = 'update';
      payload = row;
      return q;
    },
    eq: (k, v) => {
      filters.push([k, v]);
      return q;
    },
    is: (k, v) => {
      filters.push([k, v]);
      return q;
    },
    in: () => q,
    maybeSingle: async () => {
      if (table === 'recovery_operations') {
        for (const op of mockState.recoveryOps.values()) {
          if (filters.every(([k, v]) => op[k] === v)) return { data: op, error: null };
        }
        return { data: null, error: null };
      }
      if (table === 'recovery_tokens') {
        for (const t of mockState.recoveryTokens.values()) {
          if (filters.every(([k, v]) => t[k] === v)) return { data: t, error: null };
        }
        return { data: null, error: null };
      }
      if (table === 'share_links') {
        for (const s of mockState.shareLinks.values()) {
          if (filters.every(([k, v]) => s[k] === v)) return { data: s, error: null };
        }
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
    then: (resolve) => {
      if (mode === 'update') {
        if (table === 'recovery_operations') {
          const id = filters.find(([k]) => k === 'id')?.[1];
          const op = mockState.recoveryOps.get(id);
          if (op) Object.assign(op, payload);
        }
        if (table === 'device_sessions') mockState.sessionsRevoked = true;
        if (table === 'push_subscriptions') mockState.pushDeactivated = true;
        return Promise.resolve({ error: null }).then(resolve);
      }
      if (table === 'recovery_codes') {
        return Promise.resolve({
          data: [...mockState.recoveryCodes.values()].filter((c) => !c.used_at),
          error: null,
        }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return q;
}

const req = Module.createRequire(import.meta.url);
const cryptoMod = req(path.join(OUT_DIR, 'src/lib/security/crypto.js'));
const recoveryOps = req(path.join(OUT_DIR, 'src/lib/security/recovery-ops.js'));
const loginRoute = req(path.join(OUT_DIR, 'src/app/api/auth/login/route.js'));
const callbackRoute = req(path.join(OUT_DIR, 'src/app/api/auth/callback/route.js'));
const resetPwRoute = req(path.join(OUT_DIR, 'src/app/api/auth/reset-password/route.js'));
const shareRoute = req(path.join(OUT_DIR, 'src/app/api/shares/public/[token]/route.js'));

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

async function run() {
  // 1. F4: Login requires MFA when verified TOTP exists and fails closed on lookup error
  await test('F4: login route returns mfa_required on aal1 with verified TOTP', async () => {
    mockState.mfaEnabled = true;
    mockState.aalLevel = 'aal1';
    mockState.mfaLookupError = false;
    const res = await loginRoute.POST(makeReq('http://localhost:3000/api/auth/login', { email: 'test@example.invalid', password: 'CorrectPass1' }));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.status, 'mfa_required');
  });

  await test('F4: login route fails CLOSED (503) when MFA lookup fails', async () => {
    mockState.mfaLookupError = true;
    const before = mockState.signOutCalls;
    const res = await loginRoute.POST(makeReq('http://localhost:3000/api/auth/login', { email: 'test@example.invalid', password: 'CorrectPass1' }));
    assert.equal(res.status, 503);
    assert.equal(mockState.signOutCalls, before + 1);
    mockState.mfaLookupError = false;
  });

  // 2. Callback redirects to retry banner when saving recovery_tokens fails
  await test('Callback: failed recovery_tokens save redirects to /forgot-password?error=recovery_save_failed', async () => {
    mockState.recoveryTokenSaveError = true;
    const res = await callbackRoute.GET(makeReq('http://localhost:3000/api/auth/callback?code=abc&next=/reset-password'));
    assert.equal(res.status, 302);
    assert.ok(res.redirectUrl.includes('/forgot-password?error=recovery_save_failed'));
    mockState.recoveryTokenSaveError = false;
  });

  // 3. Section 3.1 / F7 / N4 / R2: Resumable lost-phone recovery succeeds even when fake Supabase blocks AAL1 updateUser
  await test('Resumable lost-phone recovery continues from failed factor removal without burning new proofs', async () => {
    mockState.cookies.clear();
    mockState.mfaEnabled = true;
    mockState.aalLevel = 'aal1';
    mockState.updateUserByIdCalls = 0;
    mockState.deleteFactorCalls = 0;
    mockState.failNextDeleteFactor = true;
    mockState.factors = [{ id: 'f1111111-1111-1111-1111-111111111111', status: 'verified', friendly_name: 'Phone' }];

    const rawTok = 'tok-email-link-1';
    mockState.recoveryTokens.set(cryptoMod.hashToken(rawTok), {
      id: 'rt-1',
      user_id: mockState.user.id,
      token_hash: cryptoMod.hashToken(rawTok),
      purpose: 'password_reset',
      consumed_at: null,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    mockState.cookies.set('mnx_recovery_token', rawTok);

    const codeHash = cryptoMod.hashSecret('ALPHA-12345');
    mockState.recoveryCodes.set('rc-1', { id: 'rc-1', user_id: mockState.user.id, code_hash: codeHash, used_at: null });
    mockState.recoveryCodes.set('rc-2', { id: 'rc-2', user_id: mockState.user.id, code_hash: cryptoMod.hashSecret('BETA-67890'), used_at: null });

    // Attempt 1: password change succeeds via admin API, factor deletion fails -> resumable 503 + lowCodesWarning
    const res1 = await resetPwRoute.POST(
      makeReq('http://localhost:3000/api/auth/reset-password', {
        password: 'NewStrongPassword1',
        confirmPassword: 'NewStrongPassword1',
        mfaCode: 'ALPHA-12345',
        useRecoveryCode: true,
      }),
    );
    const d1 = await res1.json();
    assert.equal(res1.status, 503);
    assert.equal(d1.resumable, true);
    assert.equal(d1.lowRecoveryCodesWarning, true);
    assert.equal(mockState.updateUserByIdCalls, 1);

    // Attempt 2: resume with NO email token and NO recovery code -> skips password change, completes factor removal + revocation!
    const res2 = await resetPwRoute.POST(
      makeReq('http://localhost:3000/api/auth/reset-password', {
        password: 'NewStrongPassword1',
        confirmPassword: 'NewStrongPassword1',
        resumeRecovery: true,
      }),
    );
    const d2 = await res2.json();
    assert.equal(res2.status, 200);
    assert.equal(d2.ok, true);
    assert.equal(mockState.updateUserByIdCalls, 1, 'Password update must NOT run twice on resume');
    assert.equal(mockState.factors.length, 0, 'Lost authenticator factor must be deleted');
    assert.equal(mockState.sessionsRevoked, true, 'All device sessions must be revoked');
    assert.equal(mockState.pushDeactivated, true, 'All push subscriptions must be deactivated');
    assert.ok(mockState.inAppNotices.length >= 1, 'In-app security notice must be written');
    assert.ok(recoveryOps.RECOVERY_OP_COOKIE);
  });

  // 4. F8: Password reset rejects unsigned legacy cookie / missing proof
  await test('F8: reset-password rejects missing recovery proof & unsigned legacy cookie', async () => {
    mockState.cookies.clear();
    mockState.cookies.set('mnx_recovery_ok', '1');
    const res = await resetPwRoute.POST(
      makeReq('http://localhost:3000/api/auth/reset-password', {
        password: 'NewStrongPassword1',
        confirmPassword: 'NewStrongPassword1',
      }),
    );
    assert.equal(res.status, 403);
  });

  // 5. F9: Share PIN pre-check reserves attempt BEFORE checking PIN & resets on correct PIN
  await test('F9: share route reserves PIN attempts atomically before verify & resets on correct PIN', async () => {
    const rawToken = 'share-tok-123';
    const hash = cryptoMod.hashToken(rawToken);
    const pinHash = cryptoMod.hashSecret('2468');
    mockState.shareLinks.set('share-1', {
      id: 'share-1',
      owner_user_id: mockState.user.id,
      patient_profile_id: 'prof-1',
      token_hash: hash,
      label: 'Doctor Visit',
      file_ids: [],
      pin_hash: pinHash,
      max_views: 5,
      view_count: 0,
      failed_pin_attempts: 0,
      locked_at: null,
      revoked_at: null,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });

    // 4 wrong guesses
    for (let i = 0; i < 4; i++) {
      const r = await shareRoute.POST(makeReq(`http://localhost:3000/api/shares/public/${rawToken}`, { pin: '0000' }), {
        params: Promise.resolve({ token: rawToken }),
      });
      assert.equal(r.status, 403);
    }
    // 5th attempt is CORRECT -> succeeds and resets failed_pin_attempts to 0!
    const okRes = await shareRoute.POST(makeReq(`http://localhost:3000/api/shares/public/${rawToken}`, { pin: '2468' }), {
      params: Promise.resolve({ token: rawToken }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(mockState.shareLinks.get('share-1').failed_pin_attempts, 0);
  });

  console.log(`\nAuth & recovery behavioural suite: ${passed} passed, 0 failed.`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}

run().catch((err) => {
  console.error('FAIL:', err);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  process.exit(1);
});
