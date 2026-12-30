// Backup connections: remote databases always use TLS and secrets never reach error text.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { pgConnectionConfig } from './pg-connection.mjs';

const quiet = { caFile: undefined, warn: () => {} };
const remote = 'postgresql://u:p%40ss@db.example.invalid:5432/postgres';

for (const h of ['localhost', '127.0.0.1', '[::1]']) {
  assert.equal(pgConnectionConfig(`postgresql://u:p@${h}:5432/x`, quiet).ssl, undefined);
}
for (const suffix of ['', '?sslmode=disable', '?ssl=false', '?ssl=0&sslmode=disable']) {
  const client = new pg.Client(pgConnectionConfig(remote + suffix, quiet));
  assert.ok(client.ssl, `TLS must stay on for "${suffix}"`);
  assert.equal(client.password, 'p@ss');
}
let warned = 0;
pgConnectionConfig(remote, { caFile: undefined, warn: () => { warned += 1; } });
assert.equal(warned, 1);

const ca = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mnx-ca-')), 'ca.crt');
fs.writeFileSync(ca, 'TEST-CA');
const verified = pgConnectionConfig(remote, { caFile: ca, warn: () => assert.fail('no warning expected') });
assert.deepEqual(verified.ssl, { rejectUnauthorized: true, ca: 'TEST-CA' });
fs.rmSync(path.dirname(ca), { recursive: true, force: true });

assert.throws(() => pgConnectionConfig('not a uri SECRETPW', quiet), (e) => !e.message.includes('SECRETPW'));
assert.throws(() => pgConnectionConfig(`${remote}?host=localhost`, quiet), /must not override/);

for (const f of ['backup-db.mjs', 'restore-backup.mjs']) {
  const src = fs.readFileSync(path.join(process.cwd(), 'scripts', f), 'utf8');
  assert.ok(!/new pg\.Client\(\{\s*connectionString/.test(src), `${f} must use pgConnectionConfig`);
}
console.log('PASS: Backup and restore use TLS for every remote database.');
