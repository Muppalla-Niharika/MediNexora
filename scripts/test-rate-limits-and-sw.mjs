/**
 * Behavioural tests for authenticated API rate limits (Task 1) and
 * public/sw.js push/notificationclick URL sanitization (Task 2).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execSync } from 'node:child_process';
import Module from 'node:module';

const REPO_ROOT = process.cwd();
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-rl-sw-'));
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
      path.join(REPO_ROOT, 'src/app/api/shares/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/summary/pdf/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/files/upload-init/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/emergency-card/route.ts'),
      path.join(REPO_ROOT, 'src/app/api/auth/swap-device/route.ts'),
      path.join(REPO_ROOT, 'src/lib/security/crypto.ts'),
      path.join(REPO_ROOT, 'src/lib/security/origin.ts'),
      path.join(REPO_ROOT, 'src/lib/security/device-session.ts'),
      path.join(REPO_ROOT, 'src/lib/security/file-validation.ts'),
      path.join(REPO_ROOT, 'src/lib/security/storage-path.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/validation.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/age.ts'),
      path.join(REPO_ROOT, 'src/lib/domain/schedule.ts'),
    ],
  }),
);
execSync(`${NPX_BIN} tsc -p "${tempTsconfigPath}"`, { cwd: REPO_ROOT, stdio: 'pipe' });

const UID = '11111111-1111-4111-8111-111111111111';
const PID = '22222222-2222-4222-8222-222222222222';
const RAW_SWAP = 'swap-secret-token-value-for-test-only';

const mock = {
  authenticated: true,
  swapCookie: RAW_SWAP,
  rateStatus: 'allowed',
  failKeyPrefix: null,
  rateCalls: [],
  dbCalls: 0,
};

const origResolve = Module._resolveFilename;
const MOCKS = new Set([
  'server-only',
  'next/server',
  'next/headers',
  '@/lib/supabase/server',
  '@/lib/supabase/admin',
  '@/lib/storage',
  '@/lib/security/rate-limit',
  '@/lib/security/audit',
  '@/lib/pdf/doctor-summary-pdf',
  '@/lib/i18n/server',
]);

Module._resolveFilename = function (request, parent, isMain, options) {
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
  if (request === 'next/headers') {
    return {
      cookies: async () => ({
        get: (name) => (name === 'mnx_pending_swap' && mock.swapCookie ? { value: mock.swapCookie } : undefined),
        set: () => {},
      }),
    };
  }
  if (request === 'next/server') {
    return {
      NextResponse: {
        json: (body, init = {}) => ({ status: init.status ?? 200, json: async () => body }),
      },
    };
  }
  if (request === '@/lib/security/rate-limit') {
    return {
      checkRateLimit: async (key, maxHits, windowSeconds) => {
        mock.rateCalls.push({ key, maxHits, windowSeconds });
        if (mock.failKeyPrefix && key.startsWith(mock.failKeyPrefix)) {
          return mock.rateStatus;
        }
        return mock.failKeyPrefix ? 'allowed' : mock.rateStatus;
      },
      getClientIpFromHeaders: () => '127.0.0.1',
    };
  }
  if (request === '@/lib/security/audit') return { logAuditEvent: async () => {} };
  if (request === '@/lib/pdf/doctor-summary-pdf') return { buildDoctorSummaryPdf: async () => new Uint8Array([37, 80, 68, 70]) };
  if (request === '@/lib/i18n/server') return { getServerI18n: async () => ({ locale: 'en-IN' }) };
  if (request === '@/lib/storage') return { buildStorageObjectKey: () => 'k', getStorageProvider: () => ({}) };
  if (request === '@/lib/supabase/server') {
    return {
      getActiveAuthContext: async () =>
        mock.authenticated
          ? {
              userId: UID,
              email: 'rl@example.invalid',
              authSessionId: 's-1',
              deviceSessionId: 'ds-1',
              activeProfileId: PID,
              timezone: 'Asia/Kolkata',
            }
          : null,
      createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
    };
  }
  if (request === '@/lib/supabase/admin') {
    return {
      createAdminClient: () => ({
        from: () => {
          mock.dbCalls += 1;
          const q = {
            select: () => q,
            eq: () => q,
            is: () => q,
            gt: () => q,
            in: () => q,
            order: () => q,
            update: () => q,
            maybeSingle: async () => ({ data: null, error: null }),
            then: (resolve) => Promise.resolve({ data: [], error: null }).then(resolve),
          };
          return q;
        },
        rpc: async () => {
          mock.dbCalls += 1;
          return { data: null, error: null };
        },
      }),
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

function makeReq(url, body = {}) {
  return {
    url,
    nextUrl: new URL(url),
    headers: new Headers({
      'content-type': 'application/json',
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
    }),
    json: async () => body,
  };
}

function reset(overrides = {}) {
  mock.authenticated = true;
  mock.swapCookie = RAW_SWAP;
  mock.rateStatus = 'allowed';
  mock.failKeyPrefix = null;
  mock.rateCalls = [];
  mock.dbCalls = 0;
  Object.assign(mock, overrides);
}

const req = Module.createRequire(import.meta.url);
const cryptoMod = req(path.join(OUT_DIR, 'src/lib/security/crypto.js'));
const sharesRoute = req(path.join(OUT_DIR, 'src/app/api/shares/route.js'));
const summaryPdfRoute = req(path.join(OUT_DIR, 'src/app/api/summary/pdf/route.js'));
const uploadInitRoute = req(path.join(OUT_DIR, 'src/app/api/files/upload-init/route.js'));
const emergencyCardRoute = req(path.join(OUT_DIR, 'src/app/api/emergency-card/route.js'));
const swapDeviceRoute = req(path.join(OUT_DIR, 'src/app/api/auth/swap-device/route.js'));

const userHash = cryptoMod.hashToken(UID).slice(0, 16);
const swapHash = cryptoMod.hashToken(RAW_SWAP).slice(0, 16);

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed += 1;
}

try {
  const authedCases = [
    { name: 'POST /api/shares', fn: (r) => sharesRoute.POST(r), url: 'http://localhost:3000/api/shares', prefix: `share-create:user:${userHash}`, max: 20, win: 3600 },
    { name: 'POST /api/summary/pdf', fn: (r) => summaryPdfRoute.POST(r), url: 'http://localhost:3000/api/summary/pdf', prefix: `summary-pdf:user:${userHash}`, max: 20, win: 3600 },
    { name: 'POST /api/files/upload-init', fn: (r) => uploadInitRoute.POST(r), url: 'http://localhost:3000/api/files/upload-init', prefix: `upload-init:user:${userHash}`, max: 60, win: 3600 },
    { name: 'POST /api/emergency-card', fn: (r) => emergencyCardRoute.POST(r), url: 'http://localhost:3000/api/emergency-card', prefix: `emergency-card:user:${userHash}`, max: 20, win: 3600 },
  ];

  for (const c of authedCases) {
    await test(`${c.name}: unauth returns 401 before rate limit; hashed user limit returns 429/503 before DB`, async () => {
      reset({ authenticated: false });
      const unauth = await c.fn(makeReq(c.url));
      assert.equal(unauth.status, 401);
      assert.equal(mock.rateCalls.length, 0);

      reset({ rateStatus: 'limited' });
      const limited = await c.fn(makeReq(c.url));
      assert.equal(limited.status, 429);
      assert.equal(mock.dbCalls, 0);
      assert.equal(mock.rateCalls[0].key, c.prefix);
      assert.equal(mock.rateCalls[0].key.includes(UID), false);
      assert.equal(mock.rateCalls[0].maxHits, c.max);
      assert.equal(mock.rateCalls[0].windowSeconds, c.win);

      reset({ rateStatus: 'unavailable' });
      const unavail = await c.fn(makeReq(c.url));
      assert.equal(unavail.status, 503);
      assert.equal(mock.dbCalls, 0);
    });
  }

  await test('GET /api/shares, GET/DELETE /api/emergency-card remain unthrottled (POST only)', async () => {
    reset({ rateStatus: 'limited' });
    await sharesRoute.GET(makeReq('http://localhost:3000/api/shares'));
    await emergencyCardRoute.GET();
    await emergencyCardRoute.DELETE(makeReq('http://localhost:3000/api/emergency-card'));
    assert.equal(mock.rateCalls.length, 0);
  });

  await test('GET & POST /api/auth/swap-device: 401 without cookie; IP 60/15m + token-hash 10/15m return 429/503 before DB', async () => {
    for (const [label, call] of [
      ['GET', () => swapDeviceRoute.GET(makeReq('http://localhost:3000/api/auth/swap-device'))],
      ['POST', () => swapDeviceRoute.POST(makeReq('http://localhost:3000/api/auth/swap-device', { revokeDeviceId: PID }))],
    ]) {
      reset({ swapCookie: null });
      const noCookie = await call();
      assert.equal(noCookie.status, 401, `${label} missing cookie`);
      assert.equal(mock.rateCalls.length, 0);

      reset({ rateStatus: 'limited', failKeyPrefix: 'swap-device:ip:' });
      const ipLim = await call();
      assert.equal(ipLim.status, 429, `${label} ip limited`);
      assert.equal(mock.dbCalls, 0);
      assert.equal(mock.rateCalls[0].key, 'swap-device:ip:127.0.0.1');
      assert.equal(mock.rateCalls[0].maxHits, 60);
      assert.equal(mock.rateCalls[0].windowSeconds, 900);

      reset({ rateStatus: 'unavailable', failKeyPrefix: 'swap-device:ip:' });
      const ipUnavail = await call();
      assert.equal(ipUnavail.status, 503, `${label} ip unavailable`);
      assert.equal(mock.dbCalls, 0);

      reset({ rateStatus: 'limited', failKeyPrefix: 'swap-device:tok:' });
      const tokLim = await call();
      assert.equal(tokLim.status, 429, `${label} tok limited`);
      assert.equal(mock.dbCalls, 0);
      assert.equal(mock.rateCalls[1].key, `swap-device:tok:${swapHash}`);
      assert.equal(mock.rateCalls[1].key.includes(RAW_SWAP), false);
      assert.equal(mock.rateCalls[1].maxHits, 10);
      assert.equal(mock.rateCalls[1].windowSeconds, 900);

      reset({ rateStatus: 'unavailable', failKeyPrefix: 'swap-device:tok:' });
      const tokUnavail = await call();
      assert.equal(tokUnavail.status, 503, `${label} tok unavailable`);
      assert.equal(mock.dbCalls, 0);
    }
  });

  await test('public/sw.js blocks /\\, //, https://, javascript: and allows /medicines in push & notificationclick', async () => {
    const swCode = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
    const listeners = {};
    const shown = [];
    const opened = [];
    const sandbox = {
      URL,
      Response,
      caches: { open: async () => ({ addAll: async () => {}, put: async () => {} }), keys: async () => [], delete: async () => {}, match: async () => null },
      self: {
        location: { origin: 'https://medinexora.xyz' },
        addEventListener: (evt, fn) => { listeners[evt] = fn; },
        skipWaiting: () => {},
        registration: {
          showNotification: async (title, opts) => { shown.push({ title, opts }); },
        },
        clients: {
          claim: () => {},
          matchAll: async () => [],
          openWindow: async (url) => { opened.push(url); },
        },
      },
    };
    vm.runInNewContext(swCode, sandbox);

    const cases = [
      ['/\\evil.com', '/dashboard'],
      ['//evil.com', '/dashboard'],
      ['/\t/evil.com', '/dashboard'],
      ['/\n/evil.com', '/dashboard'],
      ['/a\\b', '/dashboard'],
      ['https://evil.com/phish', '/dashboard'],
      ['javascript:alert(1)', '/dashboard'],
      ['/medicines', '/medicines'],
    ];

    for (const [input, expected] of cases) {
      shown.length = 0;
      let pending;
      listeners.push({
        data: { json: () => ({ title: 'T', body: 'B', url: input }), text: () => '' },
        waitUntil: (p) => { pending = p; },
      });
      await pending;
      assert.equal(shown[0].opts.data.url, expected, `push URL mismatch for ${input}`);

      opened.length = 0;
      listeners.notificationclick({
        notification: { close: () => {}, data: { url: input } },
        waitUntil: (p) => { pending = p; },
      });
      await pending;
      assert.equal(opened[0], expected, `notificationclick URL mismatch for ${input}`);
    }
  });

  console.log(`\nRate limits & sw.js behavioural suite: ${passed} passed, 0 failed.`);
} finally {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
