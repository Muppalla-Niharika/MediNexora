// Turnstile failures stay blocked, log Cloudflare's reason code, and never log secrets or tokens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import ts from 'typescript';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-turnstile-'));
const out = path.join(dir, 'turnstile.cjs');
const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/security/turnstile.ts'), 'utf8');
fs.writeFileSync(out, ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
const load = Module._load;
Module._load = (r, ...a) => (r === 'server-only' ? {} : load(r, ...a));
const { verifyTurnstileToken } = createRequire(import.meta.url)(out);

const logs = [];
console.error = (...a) => logs.push(a.join(' '));
process.env.NODE_ENV = 'production';
process.env.TURNSTILE_SECRET_KEY = 'SECRET-VALUE';
const run = async (fetchImpl, token = 'TOKEN-VALUE') => {
  logs.length = 0;
  globalThis.fetch = fetchImpl;
  return verifyTurnstileToken(token, '203.0.113.7');
};
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

assert.equal(await run(reply(200, { success: true })), true);
assert.equal(logs.length, 0);
for (const status of [200, 400]) {
  assert.equal(await run(reply(status, { success: false, 'error-codes': ['invalid-input-secret'] })), false);
  assert.match(logs[0], /invalid-input-secret/);
}
assert.equal(await run(reply(500, { success: true })), false, 'an error status never passes');
assert.equal(await run(async () => new Response('<html>', { status: 502 })), false);
assert.match(logs[0], /http-502/);
assert.equal(await run(async () => { throw new Error('SECRET-VALUE'); }), false);
assert.match(logs[0], /request-failed/);
assert.ok(!/SECRET-VALUE|TOKEN-VALUE|203\.0\.113/.test(logs.join()), 'no secrets in logs');
assert.equal(await run(reply(200, { success: true }), ''), false, 'empty token is refused');
delete process.env.TURNSTILE_SECRET_KEY;
assert.equal(await run(reply(200, { success: true })), false);
assert.match(logs[0], /secret-not-configured/);
fs.rmSync(dir, { recursive: true, force: true });
console.log('PASS: Turnstile failures are blocked and logged without secrets.');
