/**
 * Login lockout: the real login route and helper running against migration 013 on local PG17.
 * Time is moved by editing the stored timestamps.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { execSync } from 'node:child_process';
import { startLocalPostgres, readMigrationFiles, applyMigrationInTx } from './pg-local-harness.mjs';

const ROOT = process.cwd();
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-lockout-'));
fs.writeFileSync(path.join(OUT, 'tsconfig.json'), JSON.stringify({
  extends: path.join(ROOT, 'tsconfig.json'),
  compilerOptions: { outDir: OUT, rootDir: ROOT, module: 'commonjs', moduleResolution: 'node', target: 'es2022', esModuleInterop: true, skipLibCheck: true, noEmit: false, incremental: false },
  include: [path.join(ROOT, 'src/app/api/auth/login/route.ts'), path.join(ROOT, 'src/lib/security/login-lockout.ts')],
}));
execSync(`npx tsc -p "${path.join(OUT, 'tsconfig.json')}"`, { stdio: 'inherit', cwd: ROOT });

let pool;
let signIn = 'normal';
let passwordChecks = 0;
let rpcDown = false;
const admin = {
  rpc: async (fn, args) => {
    if (rpcDown) return { data: null, error: { message: 'down' } };
    const names = Object.keys(args);
    try {
      const r = await pool.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as v`, Object.values(args));
      return { data: r.rows[0].v, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  },
  // Login stops here with a 500 after the password was accepted: enough to prove it was correct.
  from: () => ({ upsert: async () => ({ error: { message: 'stop here' } }) }),
};
const mocks = {
  'server-only': {},
  'next/headers': { cookies: async () => ({ get: () => undefined, set() {} }) },
  '@/lib/supabase/admin': { createAdminClient: () => admin },
  '@/lib/supabase/server': {
    extractJwtSessionId: () => 's',
    createServerSupabase: async () => ({
      auth: {
        signInWithPassword: async ({ password }) => {
          passwordChecks += 1;
          await new Promise((r) => setTimeout(r, 5));
          if (signIn === 'down') return { data: {}, error: { status: 503, message: 'upstream down' } };
          if (signIn === 'unconfirmed') return { data: {}, error: { status: 400, message: 'Email not confirmed' } };
          return password === 'Right-pass-1'
            ? { data: { user: { id: 'u', email: 'a@example.invalid' }, session: { access_token: 'a.b.c' } }, error: null }
            : { data: {}, error: { status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' } };
        },
        signOut: async () => ({ error: null }),
      },
    }),
  },
  '@/lib/security/turnstile': { prepareTurnstileForAuth: async () => ({ ok: true }) },
  '@/lib/security/rate-limit': { checkRateLimit: async () => 'allowed', getClientIpFromHeaders: () => '203.0.113.1' },
  '@/lib/security/audit': { logAuditEvent: async () => {} },
};
const resolve = Module._resolveFilename;
Module._resolveFilename = function patched(request, ...rest) {
  if (mocks[request]) return request;
  const r = request.startsWith('@/') ? path.join(OUT, 'src', request.slice(2)) : request;
  try {
    return resolve.call(this, r, ...rest);
  } catch {
    return resolve.call(this, r, rest[0], rest[1], { paths: [path.join(ROOT, 'node_modules')] });
  }
};
const load = Module._load;
Module._load = function patched(request, ...rest) {
  return mocks[request] ?? load.call(this, request, ...rest);
};
const req = Module.createRequire(import.meta.url);
const { POST } = req(path.join(OUT, 'src/app/api/auth/login/route.js'));
const { clearLoginLockout } = req(path.join(OUT, 'src/lib/security/login-lockout.js'));

const login = async (password, email = 'a@example.invalid') => {
  const res = await POST({
    url: 'http://localhost:3000/api/auth/login',
    headers: new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000' }),
    json: async () => ({ email, password }),
  });
  return { http: res.status, ...(await res.json()) };
};
const wrong = async (n, email) => {
  let last;
  for (let i = 0; i < n; i += 1) last = await login('wrong', email);
  return last;
};
const nextDay = () => pool.query(`update public.login_lockouts set locked_until = locked_until - interval '24 hours 1 second', window_started_at = window_started_at - interval '24 hours 1 second'`);
const row = async () => (await pool.query('select * from public.login_lockouts')).rows[0];
const reset = async () => { await pool.query('delete from public.login_lockouts'); signIn = 'normal'; passwordChecks = 0; };
let passed = 0;
const test = async (name, fn) => { await reset(); await fn(); passed += 1; console.log('PASS:', name); };

const pgServer = await startLocalPostgres();
const error = console.error;
try {
  const db = await pgServer.createDisposableDb('mnx_lockout');
  pool = await db.pool(12);
  const c = await pool.connect();
  const migrations = readMigrationFiles(ROOT);
  for (const m of migrations) await applyMigrationInTx(c, m.sql);
  await applyMigrationInTx(c, migrations.find((m) => m.file.includes('login_lockout')).sql);

  await test('5th wrong password locks for exactly 24 hours, then opens with 5 new tries', async () => {
    for (const left of [4, 3, 2, 1]) {
      const r = await login('wrong');
      assert.equal(r.http, 401);
      assert.equal(r.triesLeft, left);
    }
    const fifth = await login('wrong');
    assert.equal(fifth.http, 423);
    assert.equal(fifth.status, 'locked');
    assert.ok(Math.abs(new Date(fifth.lockedUntil) - Date.now() - 86_400_000) < 5000);
    assert.equal((await login('Right-pass-1')).http, 423, 'even the right password waits');
    assert.equal(passwordChecks, 5, 'a locked account never reaches the password check');
    await pool.query(`update public.login_lockouts set locked_until = now() + interval '2 seconds'`);
    assert.equal((await login('wrong')).http, 423);
    await nextDay();
    assert.equal((await login('wrong')).triesLeft, 4);
  });

  await test("Worked example: 5 wrong, 5 wrong, right on the 3rd try, then 2 wrong leaves 3", async () => {
    await wrong(5); await nextDay();
    await wrong(5); await nextDay();
    await wrong(2);
    assert.equal((await row()).lock_count, 2);
    assert.equal((await login('Right-pass-1')).http, 500);
    assert.equal(await row(), undefined, 'a correct password clears everything');
    assert.equal((await wrong(2)).triesLeft, 3);
    assert.equal((await row()).lock_count, 0);
  });

  await test('The right password on the 5th try works and clears the count', async () => {
    await wrong(4);
    assert.equal((await login('Right-pass-1')).http, 500);
    assert.equal(await row(), undefined);
  });

  await test('5 locks (25 wrong tries) block until a password reset', async () => {
    for (let day = 1; day <= 5; day += 1) {
      const r = await wrong(5);
      assert.equal(r.status, day === 5 ? 'blocked' : 'locked', `day ${day}`);
      await nextDay();
    }
    assert.equal(passwordChecks, 25);
    assert.equal((await login('Right-pass-1')).status, 'blocked');
    await clearLoginLockout(' A@Example.invalid ');
    assert.equal((await login('Right-pass-1')).http, 500, 'open again after the reset');
  });

  await test('30 guesses at the same moment still get only 5 password checks', async () => {
    const all = await Promise.all(Array.from({ length: 30 }, () => login('wrong')));
    assert.equal(passwordChecks, 5);
    assert.equal(all.filter((r) => r.http === 423).length, 26);
    assert.equal((await row()).lock_count, 1);
  });

  await test('Outages and unverified emails do not use up tries', async () => {
    await wrong(4);
    signIn = 'down';
    for (let i = 0; i < 6; i += 1) assert.equal((await login('wrong')).http, 503);
    signIn = 'unconfirmed';
    assert.equal((await login('wrong')).http, 403);
    signIn = 'normal';
    const r = await row();
    assert.deepEqual([r.fail_count, r.lock_count, r.locked_until], [4, 0, null]);
  });

  await test('Unknown emails look the same, and accounts do not affect each other', async () => {
    await wrong(5);
    const other = await wrong(5, 'nobody@example.invalid');
    assert.equal(other.status, 'locked');
    assert.equal((await wrong(1, 'third@example.invalid')).triesLeft, 4);
    const keys = (await pool.query('select email_key from public.login_lockouts')).rows.map((r) => r.email_key).join();
    assert.ok(!keys.includes('@'), 'emails are never stored');
  });

  await test('Database outage refuses login instead of skipping the limit', async () => {
    rpcDown = true;
    assert.equal((await login('Right-pass-1')).http, 503);
    rpcDown = false;
    assert.equal(passwordChecks, 0);
  });

  await test('Browsers cannot read or change lockouts', async () => {
    for (const role of ['anon', 'authenticated']) {
      const r = (await c.query(`select has_table_privilege($1,'public.login_lockouts','select,insert,update,delete') t,
        has_function_privilege($1,'public.begin_login_attempt(text)','execute') or has_function_privilege($1,'public.cancel_login_attempt(text)','execute')
        or has_function_privilege($1,'public.clear_login_lockout(text)','execute') or has_function_privilege($1,'public.purge_login_lockouts()','execute') f`, [role])).rows[0];
      assert.deepEqual(r, { t: false, f: false });
    }
    assert.equal((await c.query(`select relrowsecurity from pg_class where oid='public.login_lockouts'::regclass`)).rows[0].relrowsecurity, true);
  });

  await test('Housekeeping keeps blocks and removes only old rows', async () => {
    await pool.query(`insert into public.login_lockouts(email_key,fail_count,lock_count,blocked_at,updated_at) values
      (repeat('a',64),1,0,null,now()-interval '3 days'),(repeat('b',64),5,2,null,now()-interval '3 days'),
      (repeat('c',64),5,2,null,now()-interval '91 days'),(repeat('d',64),5,5,now(),now()-interval '400 days')`);
    assert.equal((await pool.query('select public.purge_login_lockouts() n')).rows[0].n, 2);
    assert.deepEqual((await pool.query('select left(email_key,1) k from public.login_lockouts order by 1')).rows.map((r) => r.k), ['b', 'd']);
  });

  c.release();
  console.log(`\n=== ${passed} login lockout tests passed ===`);
} finally {
  console.error = error;
  await pool?.end();
  await pgServer.stop();
  fs.rmSync(OUT, { recursive: true, force: true });
}
