/**
 * Logging in again on the same browser must replace its own device entry, never use up a
 * second place in the two-device limit, and never touch another user's device.
 * Runs the real helper against the real register_device_session function on local PG17.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { execSync } from 'node:child_process';
import { startLocalPostgres, readMigrationFiles, applyMigrationInTx } from './pg-local-harness.mjs';

const ROOT = process.cwd();
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-same-browser-'));
fs.writeFileSync(path.join(OUT, 'tsconfig.json'), JSON.stringify({
  extends: path.join(ROOT, 'tsconfig.json'),
  compilerOptions: { outDir: OUT, rootDir: ROOT, module: 'commonjs', moduleResolution: 'node', target: 'es2022', esModuleInterop: true, skipLibCheck: true, noEmit: false, incremental: false },
  include: [path.join(ROOT, 'src/lib/security/browser-session.ts')],
}));
execSync(`npx tsc -p "${path.join(OUT, 'tsconfig.json')}"`, { stdio: 'inherit', cwd: ROOT });
const originalLoad = Module._load;
const alerted = [];
Module._load = (request, ...rest) => {
  if (request === 'server-only') return {};
  if (request === '@/lib/security/login-alert') return { alertOwnerOfNewLogin: async (userId, id) => alerted.push(`${userId}:${id}`) };
  return originalLoad(request, ...rest);
};
const { registerBrowserDevice, BROWSER_DEVICE_COOKIE } = Module.createRequire(import.meta.url)(path.join(OUT, 'src/lib/security/browser-session.js'));

const server = await startLocalPostgres();
try {
  const db = await server.createDisposableDb('same_browser');
  await db.withClient(async (c) => {
    for (const m of readMigrationFiles(ROOT)) await applyMigrationInTx(c, m.sql);
    const addUser = async (email) => {
      const id = crypto.randomUUID();
      await c.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      await c.query('insert into public.accounts (user_id, email) values ($1, $2)', [id, email]);
      return id;
    };
    // Only the query shapes the helper uses.
    const from = (table) => {
      const where = [];
      const vals = [];
      let set = null;
      const q = {
        select: () => q,
        update: (v) => { set = v; return q; },
        eq: (k, v) => { vals.push(v); where.push(`${k} = $${vals.length}`); return q; },
        neq: (k, v) => { vals.push(v); where.push(`${k} <> $${vals.length}`); return q; },
        in: (k, v) => { vals.push(v); where.push(`${k} = any($${vals.length}::uuid[])`); return q; },
        is: (k) => { where.push(`${k} is null`); return q; },
        maybeSingle: async () => { const { data } = await q; return { data: data[0] ?? null, error: null }; },
        then: async (resolve) => {
          const assign = set && Object.entries(set).map(([k, v]) => { vals.push(v); return `${k} = $${vals.length}`; }).join(', ');
          const r = await c.query(set
            ? `update public.${table} set ${assign} where ${where.join(' and ')}`
            : `select id from public.${table} where ${where.join(' and ')}`, vals);
          resolve({ data: r.rows, error: null });
        },
      };
      return q;
    };
    const admin = {
      from,
      rpc: async (fn, a) => {
        const names = Object.keys(a);
        const r = await c.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) v`, Object.values(a));
        return { data: r.rows[0].v, error: null };
      },
    };
    const browser = () => {
      const jar = new Map();
      return { get: (n) => (jar.has(n) ? { value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v) };
    };
    const device = { deviceLabel: 'Test (Browser)', deviceType: 'desktop', browserFamily: 'Edge', osFamily: 'Windows' };
    const login = async (cookieStore, userId) =>
      (await registerBrowserDevice({ admin, cookieStore, userId, authSessionId: crypto.randomUUID(), device })).data.status;
    const active = async (userId) =>
      (await c.query('select id from public.device_sessions where user_id = $1 and revoked_at is null order by created_at', [userId])).rows.map((r) => r.id);

    const a = await addUser('a@example.invalid');
    const b = await addUser('b@example.invalid');
    const phone = browser();
    const laptop = browser();
    assert.equal(await login(phone, a), 'registered');
    assert.equal(await login(laptop, a), 'registered');
    const phoneId = phone.get(BROWSER_DEVICE_COOKIE).value;
    for (let i = 0; i < 3; i += 1) assert.equal(await login(laptop, a), 'registered');
    let ids = await active(a);
    assert.equal(ids.length, 2);
    assert.ok(ids.includes(phoneId), 'the phone must stay signed in');
    console.log('PASS: logging in again on the same browser keeps two devices and leaves the phone signed in');
    assert.equal(alerted.length, 2, 'one alert per new browser, none for repeat logins');
    const copied = browser();
    copied.set(BROWSER_DEVICE_COOKIE, crypto.randomUUID());
    const c2 = await addUser('c@example.invalid');
    assert.equal(await login(copied, c2), 'registered');
    assert.equal(alerted.length, 3, 'an invented browser id must not silence the alert');
    console.log('PASS: the owner is alerted for every new browser, and an invented browser id cannot silence it');

    assert.equal(await login(browser(), a), 'limit_reached');
    console.log('PASS: a real third device still has to choose which device to remove');

    const other = browser();
    other.set(BROWSER_DEVICE_COOKIE, phoneId);
    assert.equal(await login(other, b), 'registered');
    ids = await active(a);
    assert.ok(ids.includes(phoneId));
    console.log("PASS: a copied cookie cannot remove another user's device");

    await c.query("insert into public.push_subscriptions (user_id, device_session_id, endpoint, p256dh, auth) values ($1, $2, 'https://push.example', 'x', 'y')", [a, phoneId]);
    await login(phone, a);
    const sub = (await c.query('select device_session_id, is_active from public.push_subscriptions')).rows[0];
    assert.equal(sub.device_session_id, phone.get(BROWSER_DEVICE_COOKIE).value);
    assert.equal(sub.is_active, true);
    console.log('PASS: reminders keep working after logging in again');
  });
} finally {
  await server.stop();
  fs.rmSync(OUT, { recursive: true, force: true });
}
process.exit(0);
