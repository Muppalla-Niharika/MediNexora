/**
 * Behavioural tests for Section 3 + L2 + L11 + L8 missing auth tests:
 *  - L2: Resume every interrupted recovery step when getUser() returns null!
 *  - L11: Weak / mismatched password on resume returns 400 and is NEVER forwarded!
 *  - Real signup route handler
 *  - Real `verifyPasswordWithoutMutatingSession` (NOT mocked!)
 *  - Real `login/route.ts`, `callback/route.ts`, `reset-password/route.ts`, `recovery/route.ts`, `shares/public/[token]/route.ts`
 * Fake Supabase refuses updateUser({ password }) below aal2 when verified TOTP exists.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import Module from 'node:module';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-routes-v3-'));
const TSC_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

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
      path.join(REPO_ROOT, 'src/lib/security/ephemeral-auth.ts'),
      path.join(REPO_ROOT, 'src/lib/security/crypto.ts'),
      path.join(REPO_ROOT, 'src/lib/security/origin.ts'),
      path.join(REPO_ROOT, 'src/lib/security/device-session.ts'),
      path.join(REPO_ROOT, 'src/lib/security/storage-path.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/signup/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/login/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/callback/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/reset-password/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/recovery/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/shares/public/[token]/route.ts'),
    ],
  }),
);
execSync(`"${TSC_BIN}" -p "${tempTsconfigPath}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

const mockState = {
  cookies: new Map(),
  signedOutUser: false,
  mfaEnabled: true,
  aalLevel: 'aal1',
  mfaLookupError: false,
  recoveryTokenSaveError: false,
  updateUserByIdCalls: 0,
  deleteFactorCalls: 0,
  failNextPwUpdate: false,
  failNextDeleteFactor: false,
  failNextMarkStep: null,
  failNextSessionRevoke: false,
  failNextFinalize: false,
  sessionsRevoked: false,
  pushDeactivated: false,
  auditEvents: [],
  inAppNotices: [],
  signOutCalls: 0,
  signupUpsertedAccount: null,
  ephemeralCreatedOptions: null,
  ephemeralSignOutCalled: false,
  user: { id: '11111111-1111-1111-1111-111111111111', email: 'test@example.invalid' },
  factors: [{ id: 'f1111111-1111-1111-1111-111111111111', status: 'verified', friendly_name: 'Phone' }],
  recoveryOps: new Map(),
  recoveryTokens: new Map(),
  recoveryCodes: new Map(),
  shareLinks: new Map(),
};

const origResolve = Module._resolveFilename;
const MOCK_NAMES = new Set([
  'server-only',
  'next/headers',
  'next/server',
  '@/lib/supabase/server',
  '@/lib/supabase/admin',
  '@/lib/security/rate-limit',
  '@/lib/security/turnstile',
  '@/lib/security/audit',
  '@/lib/storage',
  '@supabase/supabase-js',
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
  if (request === '@supabase/supabase-js') {
    return {
      createClient: (_url, _key, opts) => {
        mockState.ephemeralCreatedOptions = opts;
        return {
          auth: {
            signInWithPassword: async ({ password }) =>
              password === 'CorrectPass1'
                ? { data: { user: mockState.user }, error: null }
                : { data: { user: null }, error: { message: 'Invalid login credentials' } },
            signOut: async () => {
              mockState.ephemeralSignOutCalled = true;
              return { error: null };
            },
          },
        };
      },
    };
  }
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
        json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body, headers: new Map() }),
        redirect: (url) => ({ status: 302, redirectUrl: String(url), headers: new Map() }),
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
  if (request === '@/lib/security/audit') {
    return { logAuditEvent: async (ev) => mockState.auditEvents.push(ev) };
  }
  if (request === '@/lib/storage') {
    return { getStorageProvider: () => ({ createSignedReadUrl: async (_b, k) => `https://signed.example.invalid/${k}` }) };
  }
  if (request === '@/lib/supabase/server') {
    return {
      extractJwtSessionId: () => 'sess-123',
      createServerSupabase: async () => ({
        auth: {
          signUp: async ({ email }) => ({
            data: { user: { id: mockState.user.id, email, identities: mockState.emailAlreadyRegistered ? [] : [{ id: 'i1' }] } },
            error: null,
          }),
          signInWithPassword: async ({ password }) =>
            password === 'CorrectPass1'
              ? { data: { user: mockState.user, session: { access_token: 'a.b.c' } }, error: null }
              : { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } },
          signOut: async () => { mockState.signOutCalls += 1; return { error: null }; },
          getUser: async () =>
            mockState.signedOutUser
              ? { data: { user: null }, error: { message: 'Signed out' } }
              : { data: { user: mockState.user }, error: null },
          getSession: async () => ({ data: { session: { access_token: 'a.b.c' } }, error: null }),
          exchangeCodeForSession: async () => ({ data: { user: mockState.user }, error: null }),
          updateUser: async () =>
            mockState.mfaEnabled && mockState.aalLevel !== 'aal2'
              ? { error: { message: 'AAL2 required' } }
              : { data: { user: mockState.user }, error: null },
          mfa: {
            getAuthenticatorAssuranceLevel: async () =>
              mockState.mfaLookupError
                ? { data: null, error: { message: 'MFA down' } }
                : { data: { currentLevel: mockState.aalLevel }, error: null },
            listFactors: async () =>
              mockState.mfaLookupError
                ? { data: null, error: { message: 'MFA down' } }
                : { data: { totp: mockState.mfaEnabled ? mockState.factors : [] }, error: null },
            challenge: async () => ({ data: { id: 'c-1' }, error: null }),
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
            return { error: { message: 'transient pw error' } };
          }
          return { data: { user: mockState.user }, error: null };
        },
        mfa: {
          listFactors: async () => ({ data: { factors: mockState.factors }, error: null }),
          deleteFactor: async ({ id }) => {
            mockState.deleteFactorCalls += 1;
            if (mockState.failNextDeleteFactor) {
              mockState.failNextDeleteFactor = false;
              return { error: { message: 'transient factor error' } };
            }
            mockState.factors = mockState.factors.filter((f) => f.id !== id);
            return { error: null };
          },
        },
      },
    },
    rpc: async (name, args) => {
      if (name === 'begin_login_attempt') {
        return { data: { status: 'allowed', tries_left: 4, locked_until: null, blocks: false }, error: null };
      }
      if (name === 'cancel_login_attempt' || name === 'clear_login_lockout') {
        mockState.lockoutCalls = [...(mockState.lockoutCalls ?? []), [name, args.p_email_key]];
        return { data: null, error: null };
      }
      if (name === 'start_recovery_operation') {
        const opId = 'op-' + (mockState.recoveryOps.size + 1);
        const code = [...mockState.recoveryCodes.values()].find((c) => c.id === args.p_recovery_code_id && !c.used_at);
        if (!code) return { data: { ok: false }, error: null };
        if (args.p_recovery_token_hash) {
          const tok = [...mockState.recoveryTokens.values()].find((t) => t.token_hash === args.p_recovery_token_hash && !t.consumed_at);
          if (!tok) return { data: { ok: false }, error: null };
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
        return {
          data: { ok: true, operation_id: opId, remaining_codes: [...mockState.recoveryCodes.values()].filter((c) => !c.used_at).length },
          error: null,
        };
      }
      if (name === 'reserve_share_pin_attempt') {
        const s = mockState.shareLinks.get(args.p_share_id);
        if (!s || s.revoked_at || s.locked_at || s.failed_pin_attempts >= args.p_max_attempts) {
          return { data: { allowed: false, locked: true, remaining_attempts: 0 }, error: null };
        }
        s.failed_pin_attempts += 1;
        if (s.failed_pin_attempts >= args.p_max_attempts) s.locked_at = new Date().toISOString();
        return { data: { allowed: true, locked: Boolean(s.locked_at), remaining_attempts: Math.max(0, args.p_max_attempts - s.failed_pin_attempts) }, error: null };
      }
      if (name === 'reset_share_pin_attempts') {
        const s = mockState.shareLinks.get(args.p_share_id);
        if (s) { s.failed_pin_attempts = 0; s.locked_at = null; }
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
    upsert: async (row) => {
      if (table === 'accounts') mockState.signupUpsertedAccount = row;
      return { error: null };
    },
    insert: (row) => {
      if (table === 'recovery_tokens' && mockState.recoveryTokenSaveError) return { error: { message: 'db down' } };
      if (table === 'recovery_tokens') mockState.recoveryTokens.set(row.token_hash, { ...row, id: 'rt-1', consumed_at: null });
      if (table === 'in_app_notifications') mockState.inAppNotices.push(row);
      return { error: null };
    },
    update: (row) => { mode = 'update'; payload = row; return q; },
    eq: (k, v) => { filters.push([k, v]); return q; },
    is: (k, v) => { filters.push([k, v]); return q; },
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
          if (mockState.failNextMarkStep && payload && mockState.failNextMarkStep in payload) {
            mockState.failNextMarkStep = null;
            return Promise.resolve({ error: { message: 'mark failed' } }).then(resolve);
          }
          if (mockState.failNextFinalize && payload && 'completed_at' in payload) {
            mockState.failNextFinalize = false;
            return Promise.resolve({ error: { message: 'finalize failed' } }).then(resolve);
          }
          const id = filters.find(([k]) => k === 'id')?.[1];
          const op = mockState.recoveryOps.get(id);
          if (op) Object.assign(op, payload);
        }
        if (table === 'device_sessions') {
          if (mockState.failNextSessionRevoke) {
            mockState.failNextSessionRevoke = false;
            return Promise.resolve({ error: { message: 'revoke failed' } }).then(resolve);
          }
          mockState.sessionsRevoked = true;
        }
        if (table === 'push_subscriptions') mockState.pushDeactivated = true;
        return Promise.resolve({ error: null }).then(resolve);
      }
      if (table === 'recovery_codes') {
        return Promise.resolve({ data: [...mockState.recoveryCodes.values()].filter((c) => !c.used_at), error: null }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return q;
}

const req = Module.createRequire(import.meta.url);
const cryptoMod = req(path.join(OUT_DIR, 'src/lib/security/crypto.js'));
const ephemeralMod = req(path.join(OUT_DIR, 'src/lib/security/ephemeral-auth.js'));
const signupRoute = req(path.join(OUT_DIR, 'src/app/api/auth/signup/route.js'));
const loginRoute = req(path.join(OUT_DIR, 'src/app/api/auth/login/route.js'));
const callbackRoute = req(path.join(OUT_DIR, 'src/app/api/auth/callback/route.js'));
const resetPwRoute = req(path.join(OUT_DIR, 'src/app/api/auth/reset-password/route.js'));
const recoveryRoute = req(path.join(OUT_DIR, 'src/app/api/auth/recovery/route.js'));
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
  // 1. Real verifyPasswordWithoutMutatingSession (NOT mocked!)
  await test('Real verifyPasswordWithoutMutatingSession creates non-persisting client and signs out locally', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-key';
    const bad = await ephemeralMod.verifyPasswordWithoutMutatingSession('test@example.invalid', 'WrongPw');
    assert.equal(bad.ok, false);
    assert.equal(mockState.ephemeralCreatedOptions?.auth?.persistSession, false);
    assert.equal(mockState.ephemeralCreatedOptions?.auth?.autoRefreshToken, false);
    const ok = await ephemeralMod.verifyPasswordWithoutMutatingSession('test@example.invalid', 'CorrectPass1');
    assert.equal(ok.ok, true);
    assert.equal(mockState.ephemeralSignOutCalled, true);
  });

  // 2. Real signup route saves chosen timezone
  await test('Signup route persists confirmed timezone', async () => {
    const res = await signupRoute.POST(
      makeReq('http://localhost:3000/api/auth/signup', {
        email: 'new-user@example.invalid',
        password: 'ValidPassword@1',
        confirmPassword: 'ValidPassword@1',
        adultConfirmed: true,
        dpdpConsent: true,
        timezone: 'America/New_York',
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(mockState.signupUpsertedAccount?.timezone, 'America/New_York');
  });

  // Supabase answers a repeat signup with a placeholder user that has no identities
  await test('Signup with a registered email gives the same answer as a new one and writes nothing', async () => {
    const body = { email: 'a@example.invalid', password: 'ValidPassword@1', confirmPassword: 'ValidPassword@1', adultConfirmed: true, dpdpConsent: true };
    const fresh = await signupRoute.POST(makeReq('http://localhost:3000/api/auth/signup', body));
    mockState.signupUpsertedAccount = null;
    mockState.emailAlreadyRegistered = true;
    const repeat = await signupRoute.POST(makeReq('http://localhost:3000/api/auth/signup', body));
    mockState.emailAlreadyRegistered = false;
    assert.equal(repeat.status, fresh.status);
    assert.deepEqual(await repeat.json(), await fresh.json());
    assert.equal(mockState.signupUpsertedAccount, null);
  });

  await test('Expired email links are never reported as verified', async () => {
    const base = 'http://localhost:3000/api/auth/callback';
    const signup = await callbackRoute.GET(makeReq(`${base}?next=/login?verified=1&error=access_denied&error_code=otp_expired`));
    assert.ok(signup.redirectUrl.endsWith('/login?error=link_expired_or_invalid'), signup.redirectUrl);
    const reset = await callbackRoute.GET(makeReq(`${base}?next=/reset-password&error=access_denied`));
    assert.ok(reset.redirectUrl.endsWith('/forgot-password?error=link_expired_or_invalid'), reset.redirectUrl);
  });

  // 3. F4 login + fail-closed MFA lookup
  await test('F4: login requires MFA on aal1 and fails closed (503) on lookup error', async () => {
    mockState.mfaEnabled = true;
    mockState.aalLevel = 'aal1';
    mockState.mfaLookupError = false;
    const r1 = await loginRoute.POST(makeReq('http://localhost:3000/api/auth/login', { email: 'test@example.invalid', password: 'CorrectPass1' }));
    assert.equal((await r1.json()).status, 'mfa_required');
    mockState.mfaLookupError = true;
    const r2 = await loginRoute.POST(makeReq('http://localhost:3000/api/auth/login', { email: 'test@example.invalid', password: 'CorrectPass1' }));
    assert.equal(r2.status, 503);
    mockState.mfaLookupError = false;
  });

  // 4. Callback failed token save redirect
  await test('Callback redirects to /forgot-password?error=recovery_save_failed when token insert fails', async () => {
    mockState.recoveryTokenSaveError = true;
    const res = await callbackRoute.GET(makeReq('http://localhost:3000/api/auth/callback?code=abc&next=/reset-password'));
    assert.equal(res.status, 302);
    assert.ok(res.redirectUrl.includes('/forgot-password?error=recovery_save_failed'));
    mockState.recoveryTokenSaveError = false;
  });

  // 5. L2: Resume every interrupted step when getUser() returns null!
  await test('L2: Resumable recovery resumes EVERY interrupted step with getUser() returning null', async () => {
    mockState.cookies.clear();
    mockState.signedOutUser = false;
    mockState.mfaEnabled = true;
    mockState.aalLevel = 'aal1';
    mockState.updateUserByIdCalls = 0;
    mockState.deleteFactorCalls = 0;
    mockState.sessionsRevoked = false;
    mockState.factors = [{ id: 'f1111111-1111-1111-1111-111111111111', status: 'verified', friendly_name: 'Phone' }];

    const rawTok = 'tok-email-link-l2';
    mockState.recoveryTokens.set(cryptoMod.hashToken(rawTok), {
      id: 'rt-l2',
      user_id: mockState.user.id,
      token_hash: cryptoMod.hashToken(rawTok),
      purpose: 'password_reset',
      consumed_at: null,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    mockState.cookies.set('mnx_recovery_token', rawTok);
    mockState.recoveryCodes.set('rc-l2', { id: 'rc-l2', user_id: mockState.user.id, code_hash: cryptoMod.hashSecret('GAMMA-11111'), used_at: null });

    // Interrupt 1: password change fails
    mockState.failNextPwUpdate = true;
    const s1 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      mfaCode: 'GAMMA-11111',
      useRecoveryCode: true,
    }));
    assert.equal(s1.status, 503);
    assert.equal((await s1.json()).failedStep, 'password_change');

    // Now simulate user signed out (getUser() -> null!) for ALL subsequent resumes!
    mockState.signedOutUser = true;
    const getRes = await resetPwRoute.GET();
    assert.equal((await getRes.json()).resumable, true, 'GET /reset-password must report resumable=true while signed out');

    // L11: Weak / mismatched password on /api/auth/recovery resumeOnly returns 400 and does NOT forward!
    const beforePwCalls = mockState.updateUserByIdCalls;
    const weakRes = await recoveryRoute.POST(makeReq('http://localhost:3000/api/auth/recovery', {
      resumeOnly: true,
      newPassword: 'short',
      confirmPassword: 'short',
    }));
    assert.equal(weakRes.status, 400, 'L11: Weak password on resume must return 400');
    assert.equal(mockState.updateUserByIdCalls, beforePwCalls, 'L11: Weak password must never reach admin.updateUserById');

    // Interrupt 2: password succeeds, factor removal fails
    mockState.failNextDeleteFactor = true;
    const s2 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      resumeRecovery: true,
    }));
    assert.equal(s2.status, 503);
    assert.equal((await s2.json()).failedStep, 'factor_removal');

    // Interrupt 3: progress save after factor removal fails
    mockState.failNextMarkStep = 'factors_removed_at';
    const s3 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      resumeRecovery: true,
    }));
    assert.equal(s3.status, 503);
    assert.equal((await s3.json()).failedStep, 'factor_removal');

    // Interrupt 4: session revocation fails
    mockState.failNextSessionRevoke = true;
    const s4 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      resumeRecovery: true,
    }));
    assert.equal(s4.status, 503);
    assert.equal((await s4.json()).failedStep, 'session_revocation');

    // Interrupt 5: final save fails
    mockState.failNextFinalize = true;
    const s5 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      resumeRecovery: true,
    }));
    assert.equal(s5.status, 503);
    assert.equal((await s5.json()).failedStep, 'finalize');

    // Final resume completes cleanly while STILL signed out!
    const s6 = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', {
      password: 'NewStrongPassword@1',
      confirmPassword: 'NewStrongPassword@1',
      resumeRecovery: true,
    }));
    assert.equal(s6.status, 200);
    assert.equal((await s6.json()).ok, true);
    assert.equal(mockState.updateUserByIdCalls, 2, 'Password changed only once after initial failure');
    assert.equal(mockState.sessionsRevoked, true);
    mockState.signedOutUser = false;
  });

  // 6. F8 unsigned cookie rejected & F9 share PIN reset
  await test('A completed recovery reset opens a locked password login', async () => {
    const clears = (mockState.lockoutCalls ?? []).filter(([fn]) => fn === 'clear_login_lockout');
    const key = cryptoMod.hashToken(`login:${mockState.user.email.toLowerCase()}`);
    // One clear per correct login in the F4 test (2), then at least one from the recovery reset
    assert.ok(clears.length >= 3, `expected a clear after the reset, saw ${clears.length}`);
    assert.ok(clears.every(([, k]) => k === key));
  });

  await test('F8 & F9: unsigned legacy cookie rejected and share PIN resets on valid PIN', async () => {
    mockState.cookies.clear();
    mockState.cookies.set('mnx_recovery_ok', '1');
    const r = await resetPwRoute.POST(makeReq('http://localhost:3000/api/auth/reset-password', { password: 'NewStrongPassword@1', confirmPassword: 'NewStrongPassword@1' }));
    assert.equal(r.status, 403);

    const rawToken = 'share-tok-v3';
    mockState.shareLinks.set('share-v3', {
      id: 'share-v3', owner_user_id: mockState.user.id, patient_profile_id: 'prof-1',
      token_hash: cryptoMod.hashToken(rawToken), label: 'Visit', file_ids: [],
      pin_hash: cryptoMod.hashSecret('2468'), max_views: 5, view_count: 0,
      failed_pin_attempts: 0, locked_at: null, revoked_at: null,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
    for (let i = 0; i < 4; i++) {
      assert.equal((await shareRoute.POST(makeReq(`http://localhost:3000/api/shares/public/${rawToken}`, { pin: '0000' }), { params: Promise.resolve({ token: rawToken }) })).status, 403);
    }
    assert.equal((await shareRoute.POST(makeReq(`http://localhost:3000/api/shares/public/${rawToken}`, { pin: '2468' }), { params: Promise.resolve({ token: rawToken }) })).status, 200);
    assert.equal(mockState.shareLinks.get('share-v3').failed_pin_attempts, 0);
  });

  console.log(`\nAuth, recovery & L2/L11 behavioural suite: ${passed} passed, 0 failed.`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}

run().catch((err) => {
  console.error('FAIL:', err);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  process.exit(1);
});
