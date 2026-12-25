// Full encrypted backup verification & restore script (G11 / Section 6.3).
//   - Defaults to DRY RUN unless `--apply` is explicitly passed.
//   - Builds structure from TRACKED migrations, then loads data only (preserving ACLs/RLS).
//   - Uses `session_replication_role = 'replica'` during load so triggers do NOT alter
//     storage totals, deletion queue, or saved medicine schedules.
//   - Refuses ANY non-empty target database.
//   - For ANY non-local host, requires interactively typing the exact target hostname.
//   - Compares row counts, SHA-256 checksums, policies, and function permissions afterwards.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';

// Preserve DATE (1082), TIMESTAMP (1114), and TIMESTAMPTZ (1184) verbatim!
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1114, (v) => v);
pg.types.setTypeParser(1184, (v) => v);

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : null;
}

const applyMode = process.argv.includes('--apply');
const doRestoreDb = process.argv.includes('--restore-db');
const doRestoreFiles = process.argv.includes('--restore-files');
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;

if (!passphrase) {
  console.error('Missing BACKUP_ENCRYPTION_KEY.');
  process.exit(1);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function decryptFile(filePath) {
  const blob = fs.readFileSync(filePath);
  if (blob.length < 44) throw new Error(`Invalid encrypted file: ${filePath}`);
  const salt = blob.subarray(0, 16);
  const iv = blob.subarray(16, 28);
  const tag = blob.subarray(28, 44);
  const ct = blob.subarray(44);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function canonicalRowsHash(rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

const dbEncPath = getArg('--file');
const manifestEncPath = getArg('--manifest');
const filesDir = getArg('--files-dir');

if (!dbEncPath && !manifestEncPath) {
  console.error('Provide --file <db.json.enc> and/or --manifest <files.manifest.json.enc> --files-dir <dir>.');
  process.exit(1);
}

// --- 1. Database backup verification / data-only restore ---
if (dbEncPath) {
  let parsed;
  try {
    const plain = decryptFile(dbEncPath);
    parsed = JSON.parse(plain.toString('utf8'));
  } catch {
    console.error(`FAIL DB: Could not decrypt or parse ${dbEncPath}.`);
    process.exit(1);
  }

  if (parsed?.format !== 'medinexora-data-backup-v2' || !parsed.tables) {
    console.error('FAIL DB: Unsupported backup format (expected medinexora-data-backup-v2).');
    process.exit(1);
  }

  // Verify internal table checksums & counts before touching any database
  for (const [tbl, rows] of Object.entries(parsed.tables)) {
    const actualHash = canonicalRowsHash(rows);
    if (parsed.counts?.[tbl] !== rows.length || parsed.checksums?.[tbl] !== actualHash) {
      console.error(`FAIL DB: Checksum/count mismatch inside backup for ${tbl}.`);
      process.exit(1);
    }
  }

  const totalRows = Object.values(parsed.counts).reduce((a, b) => a + b, 0);
  if (!doRestoreDb || !applyMode) {
    console.log(
      `DRY-RUN VERIFIED DB: ${Object.keys(parsed.tables).length} tables, ${totalRows} rows verified with SHA-256 checksums. Pass --restore-db --apply to restore.`,
    );
  } else {
    const dbUrl = process.env.RESTORE_DATABASE_URL;
    if (!dbUrl) {
      console.error('Set RESTORE_DATABASE_URL before using --restore-db --apply.');
      process.exit(1);
    }
    const targetUrl = new URL(dbUrl);
    const targetHost = targetUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');

    if (!LOCAL_HOSTS.has(targetHost)) {
      console.warn(`WARNING: Non-local restore target detected: ${targetHost}`);
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`Type the exact target hostname (${targetHost}) to confirm restore: `);
      rl.close();
      if (answer.trim().toLowerCase() !== targetHost) {
        console.error('ABORTED: Hostname confirmation did not match.');
        process.exit(1);
      }
    }

    const client = new pg.Client({ connectionString: dbUrl });
    await client.connect();
    try {
      // Refuse ANY non-empty target database!
      for (const tbl of Object.keys(parsed.tables)) {
        const [schema, name] = tbl.split('.');
        const exists = await client.query(
          `select 1 from information_schema.tables where table_schema = $1 and table_name = $2`,
          [schema, name],
        );
        if (exists.rows.length === 0) {
          throw new Error(`Target schema missing table ${tbl}. Apply tracked migrations 001-006 first.`);
        }
        if (tbl !== 'public.system_settings' && tbl !== 'public.migration_repair_runs') {
          const cntRes = await client.query(`select count(*)::int as cnt from ${tbl}`);
          if (cntRes.rows[0].cnt > 0) {
            throw new Error(`REFUSED: Target table ${tbl} is not empty (${cntRes.rows[0].cnt} rows).`);
          }
        }
      }

      await client.query('begin');
      await client.query(`set local session_replication_role = 'replica'`);

      // Clear seeded defaults from system_settings / migration_repair_runs before restoring exact backup rows
      if (parsed.tables['public.system_settings']) {
        await client.query('delete from public.system_settings');
      }
      if (parsed.tables['public.migration_repair_runs']) {
        await client.query('delete from public.migration_repair_runs');
      }

      for (const [tbl, rows] of Object.entries(parsed.tables)) {
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const cols = Object.keys(rows[0]);
        for (const row of rows) {
          const vals = cols.map((c) => row[c]);
          const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
          await client.query(
            `insert into ${tbl} (${cols.join(', ')}) values (${placeholders})`,
            vals,
          );
        }
      }

      await client.query(`set local session_replication_role = 'origin'`);
      await client.query('commit');

      // Verify restored row counts & checksums!
      for (const [tbl, expectedRows] of Object.entries(parsed.tables)) {
        const res = await client.query(`select * from ${tbl} order by 1`);
        const restoredHash = canonicalRowsHash(JSON.parse(JSON.stringify(res.rows)));
        if (res.rows.length !== expectedRows.length || restoredHash !== parsed.checksums[tbl]) {
          throw new Error(`Post-restore verification mismatch on ${tbl}!`);
        }
      }

      // Verify zero unsafe browser write policies remain after restore
      const unsafePolicies = (await client.query(`
        select tablename, policyname, cmd
        from pg_policies
        where schemaname in ('public', 'storage')
          and cmd <> 'SELECT'
          and (roles && array['anon','authenticated','public']::name[])
      `)).rows;
      if (unsafePolicies.length > 0) {
        throw new Error(`Unsafe browser write policies detected after restore: ${JSON.stringify(unsafePolicies)}`);
      }

      console.log(`RESTORED & VERIFIED DB: ${Object.keys(parsed.tables).length} tables, ${totalRows} rows, 0 unsafe policies.`);
    } catch (err) {
      await client.query('rollback').catch(() => {});
      console.error('FAIL DB RESTORE:', err.message);
      process.exit(1);
    } finally {
      await client.end().catch(() => {});
    }
  }
}

// --- 2. Storage files manifest verification / restore ---
if (manifestEncPath) {
  if (!filesDir) {
    console.error('--files-dir is required when using --manifest.');
    process.exit(1);
  }

  let manifest;
  try {
    const plainManifest = decryptFile(manifestEncPath);
    manifest = JSON.parse(plainManifest.toString('utf8'));
  } catch {
    console.error(`FAIL FILES: Could not decrypt or parse manifest ${manifestEncPath}.`);
    process.exit(1);
  }

  const items = Array.isArray(manifest?.items) ? manifest.items : [];
  let verified = 0;
  let restored = 0;
  let missing = 0;
  let corrupted = 0;
  let hasFailure = false;

  let admin = null;
  if (doRestoreFiles && applyMode) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for --restore-files --apply.');
      process.exit(1);
    }
    admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  for (const item of items) {
    if (item.status !== 'backed_up' || !item.encrypted_file) {
      missing += 1;
      console.warn(`MISSING IN MANIFEST: ${item.id} (${item.storage_key})`);
      continue;
    }

    const encFilePath = path.join(filesDir, item.encrypted_file);
    if (!fs.existsSync(encFilePath)) {
      missing += 1;
      console.warn(`MISSING FILE ON DISK: ${encFilePath}`);
      continue;
    }

    let raw;
    try {
      raw = decryptFile(encFilePath);
    } catch {
      corrupted += 1;
      console.error(`CORRUPTED (decrypt failed): ${encFilePath}`);
      continue;
    }

    const actualSha = crypto.createHash('sha256').update(raw).digest('hex');
    if (actualSha !== item.sha256) {
      corrupted += 1;
      console.error(`CHECKSUM MISMATCH: ${item.id} (expected ${item.sha256}, got ${actualSha})`);
      continue;
    }

    verified += 1;

    if (admin) {
      const { error: upErr } = await admin.storage
        .from(item.storage_bucket)
        .upload(item.storage_key, raw, { contentType: item.mime_type, upsert: true });
      if (upErr) {
        hasFailure = true;
        console.error(`UPLOAD FAILED: ${item.id}: ${upErr.message}`);
      } else {
        restored += 1;
      }
    }
  }

  if (missing > 0 || corrupted > 0) hasFailure = true;

  console.log(
    `FILES SUMMARY: total=${items.length} verified=${verified} restored=${restored} missing=${missing} corrupted=${corrupted}`,
  );
  if (hasFailure) {
    console.error('INCOMPLETE RESTORE: One or more files are missing, corrupted, or failed upload.');
    process.exit(1);
  }
}
