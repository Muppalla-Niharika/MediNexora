// Encrypted PostgreSQL data-only backup script for Medinexora (AES-256-GCM).
// Captures ALL `public` application tables PLUS `auth` login records needed to
// sign in again (`auth.users`, `auth.identities`, `auth.mfa_factors`).
// Does NOT use plain full `pg_dump --no-acl` (preserves tracked migration schema & ACLs).
// Writes SHA-256 checksums and row counts inside the encrypted payload.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

// Preserve DATE (1082), TIMESTAMP (1114), and TIMESTAMPTZ (1184) verbatim as ISO/text
// strings so backup/restore NEVER shifts birthdays or truncates microseconds!
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1114, (v) => v);
pg.types.setTypeParser(1184, (v) => v);

const dbUrl = process.env.BACKUP_DATABASE_URL;
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
const outArgIdx = process.argv.indexOf('--out');
const explicitOut = outArgIdx >= 0 ? process.argv[outArgIdx + 1] : null;

if (!dbUrl || !passphrase || passphrase.length < 16) {
  console.error(
    'Set BACKUP_DATABASE_URL and BACKUP_ENCRYPTION_KEY (16+ chars) before running backup:db.',
  );
  process.exit(1);
}

// Explicit table list ordered parent-before-child for deterministic data-only restore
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
  'public.recovery_codes',
  'public.recovery_tokens',
  'public.recovery_operations',
  'public.audit_logs',
  'public.rate_limits',
  'public.deletion_tombstones',
  'public.scheduled_job_runs',
  'public.migration_repair_runs',
  'public.medicine_schedule_repairs',
  'public.storage_deletion_queue',
];

function canonicalRowsHash(rows) {
  const sorted = JSON.stringify(rows);
  return crypto.createHash('sha256').update(sorted).digest('hex');
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

const tables = {};
const checksums = {};
const counts = {};

try {
  await client.query('begin read only');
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
      continue; // optional auth table (e.g., auth.identities in stand-in)
    }

    const res = await client.query(`select * from ${fullName} order by 1`);
    tables[fullName] = res.rows;
    counts[fullName] = res.rows.length;
    checksums[fullName] = canonicalRowsHash(res.rows);
  }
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
    createdAt: new Date().toISOString(),
    counts,
    checksums,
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

console.log(`Encrypted data-only DB backup written to ${outPath} (${Object.keys(tables).length} tables, ${encrypted.length} bytes ciphertext).`);
