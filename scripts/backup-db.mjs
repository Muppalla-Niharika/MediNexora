// Encrypted PostgreSQL data-only backup script for Medinexora (AES-256-GCM).
// L13: Uses ONE `REPEATABLE READ, READ ONLY` transaction across all tables.
// Captures ALL `public` application tables PLUS `auth` login records needed to
// sign in again (`auth.users`, `auth.identities`, `auth.mfa_factors`).
// Does NOT use plain full `pg_dump --no-acl` (preserves tracked migration schema & ACLs).
// Writes SHA-256 checksums, row counts, generated-column metadata, policies & function privs.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { pgConnectionConfig } from './pg-connection.mjs';

// Preserve DATE (1082), TIMESTAMP (1114), and TIMESTAMPTZ (1184) verbatim!
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1114, (v) => v);
pg.types.setTypeParser(1184, (v) => v);

const dbUrl = process.env.BACKUP_DATABASE_URL;
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
const outArgIdx = process.argv.indexOf('--out');
const explicitOut = outArgIdx >= 0 ? process.argv[outArgIdx + 1] : null;
const testPauseMs = Number(process.env.BACKUP_TEST_PAUSE_MS || '0');

if (!dbUrl || !passphrase || passphrase.length < 16) {
  console.error(
    'Set BACKUP_DATABASE_URL and BACKUP_ENCRYPTION_KEY (16+ chars) before running backup:db.',
  );
  process.exit(1);
}

const AUTH_TABLES = ['auth.users', 'auth.identities', 'auth.mfa_factors'];
const PUBLIC_TABLES = [
  'public.system_settings',
  'public.accounts',
  'public.patient_profiles',
  'public.emergency_contacts',
  'public.allergies',
  'public.folders',
  'public.medical_files',
  'public.medicines',
  'public.dose_logs',
  'public.appointments',
  'public.device_sessions',
  'public.pending_device_swaps',
  'public.push_subscriptions',
  'public.notification_preferences',
  'public.in_app_notifications',
  'public.share_links',
  'public.share_access_events',
  'public.caregiver_grants',
  'public.caregiver_escalation_events',
  'public.emergency_cards',
  'public.recovery_codes',
  'public.recovery_tokens',
  'public.recovery_operations',
  'public.audit_logs',
  'public.rate_limits',
  'public.login_lockouts',
  'public.deletion_tombstones',
  'public.scheduled_job_runs',
  'public.migration_repair_runs',
  'public.medicine_schedule_repairs',
  'public.storage_deletion_queue',
];

function canonicalRowsHash(rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function projectRows(rows, cols) {
  return rows.map((r) => {
    const out = {};
    for (const c of cols) out[c] = r[c];
    return out;
  });
}

const client = new pg.Client(pgConnectionConfig(dbUrl));
await client.connect();

const tables = {};
const checksums = {};
const counts = {};
const generatedChecksums = {};
const generatedColumns = {};
const regularColumns = {};
let policies = [];
let funcPrivs = [];

try {
  // L13: Single REPEATABLE READ, READ ONLY snapshot across ALL tables!
  await client.query('begin isolation level repeatable read, read only');

  for (const fullName of [...AUTH_TABLES, ...PUBLIC_TABLES]) {
    const [schema, tbl] = fullName.split('.');
    const existsRes = await client.query(
      `select 1 from information_schema.tables where table_schema = $1 and table_name = $2`,
      [schema, tbl],
    );
    if (existsRes.rows.length === 0) {
      if (schema === 'public') {
        throw new Error(`Required public table missing during backup: ${fullName}`);
      }
      continue;
    }

    const colRes = await client.query(
      `select column_name, is_generated
       from information_schema.columns
       where table_schema = $1 and table_name = $2
       order by ordinal_position`,
      [schema, tbl],
    );
    const regCols = colRes.rows.filter((c) => c.is_generated !== 'ALWAYS').map((c) => c.column_name);
    const genCols = colRes.rows.filter((c) => c.is_generated === 'ALWAYS').map((c) => c.column_name);

    const res = await client.query(`select * from ${fullName} order by 1`);
    regularColumns[fullName] = regCols;
    generatedColumns[fullName] = genCols;

    const regRows = projectRows(res.rows, regCols);
    tables[fullName] = regRows;
    counts[fullName] = regRows.length;
    checksums[fullName] = canonicalRowsHash(regRows);

    if (genCols.length > 0) {
      generatedChecksums[fullName] = canonicalRowsHash(projectRows(res.rows, genCols));
    }

    // Optional hook ONLY for L13 concurrency consistency test
    if (testPauseMs > 0 && fullName === 'public.accounts') {
      if (process.env.BACKUP_TEST_READY_FILE) {
        fs.writeFileSync(process.env.BACKUP_TEST_READY_FILE, 'ready');
      }
      await new Promise((r) => setTimeout(r, testPauseMs));
    }
  }

  policies = (
    await client.query(`
      select schemaname, tablename, policyname, cmd, roles::text[] as roles
      from pg_policies
      where schemaname in ('public', 'storage')
      order by 1, 2, 3
    `)
  ).rows;

  funcPrivs = (
    await client.query(`
      select
        p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as srv_exec
      from pg_proc p
      where p.pronamespace = 'public'::regnamespace
      order by 1
    `)
  ).rows;

  await client.query('commit');
} catch (err) {
  await client.query('rollback').catch(() => {});
  console.error('Database backup failed:', err.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}

const payload = Buffer.from(
  JSON.stringify({
    format: 'medinexora-data-backup-v2',
    isolation: 'REPEATABLE READ, READ ONLY',
    createdAt: new Date().toISOString(),
    counts,
    checksums,
    generatedColumns,
    generatedChecksums,
    regularColumns,
    policies,
    funcPrivs,
    tables,
  }),
  'utf8',
);

const salt = crypto.randomBytes(16);
const iv = crypto.randomBytes(12);
const key = crypto.scryptSync(passphrase, salt, 32);
const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
const tag = cipher.getAuthTag();

const outDir = path.resolve(process.cwd(), 'backups');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outPath = explicitOut || path.join(outDir, `medinexora-db-${stamp}.json.enc`);
fs.writeFileSync(outPath, Buffer.concat([salt, iv, tag, encrypted]));

console.log(
  `Encrypted REPEATABLE READ data-only DB backup written to ${outPath} (${Object.keys(tables).length} tables, ${encrypted.length} bytes ciphertext).`,
);
