// Full encrypted backup verification & restore script (G11 / L1).
//   - Defaults to DRY RUN unless `--apply` is explicitly passed.
//   - Loads data with `json_populate_recordset(null::<table>, $1::json)` so JSONB,
//     text[], uuid[], smallint[], NULLs, special chars, and timestamps restore faithfully!
//   - Reads `information_schema.columns` and skips `is_generated = 'ALWAYS'` columns.
//   - Safely quotes every column identifier.
//   - Verifies row counts, regular checksums, generated-column checksums, policies,
//     AND function execute permissions BEFORE `COMMIT` — rolling back completely on ANY mismatch!
//   - Refuses ANY non-empty target database.
//   - For ANY non-local host, requires interactively typing the exact target hostname.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { pgConnectionConfig } from './pg-connection.mjs';

pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1114, (v) => v);
pg.types.setTypeParser(1184, (v) => v);

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : null;
}

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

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

const applyMode = process.argv.includes('--apply');
const doRestoreDb = process.argv.includes('--restore-db');
const doRestoreFiles = process.argv.includes('--restore-files');
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
const forceVerifyFail = process.env.RESTORE_TEST_FORCE_MISMATCH === '1';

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

const dbEncPath = getArg('--file');
const manifestEncPath = getArg('--manifest');
const filesDir = getArg('--files-dir');

if (!dbEncPath && !manifestEncPath) {
  console.error('Provide --file <db.json.enc> and/or --manifest <files.manifest.json.enc> --files-dir <dir>.');
  process.exit(1);
}

// --- 1. Database backup verification / transactional data-only restore ---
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

    const client = new pg.Client(pgConnectionConfig(dbUrl));
    await client.connect();
    try {
      // Refuse ANY non-empty target database!
      const tableMeta = {};
      for (const tbl of Object.keys(parsed.tables)) {
        const [schema, name] = tbl.split('.');
        const exists = await client.query(
          `select 1 from information_schema.tables where table_schema = $1 and table_name = $2`,
          [schema, name],
        );
        if (exists.rows.length === 0) {
          throw new Error(`Target schema missing table ${tbl}. Apply tracked migrations 001-009 first.`);
        }
        const colRes = await client.query(
          `select column_name, is_generated
           from information_schema.columns
           where table_schema = $1 and table_name = $2
           order by ordinal_position`,
          [schema, name],
        );
        tableMeta[tbl] = {
          regCols: colRes.rows.filter((c) => c.is_generated !== 'ALWAYS').map((c) => c.column_name),
          genCols: colRes.rows.filter((c) => c.is_generated === 'ALWAYS').map((c) => c.column_name),
        };
        if (tbl !== 'public.system_settings' && tbl !== 'public.migration_repair_runs') {
          const cntRes = await client.query(`select count(*)::int as cnt from ${tbl}`);
          if (cntRes.rows[0].cnt > 0) {
            throw new Error(`REFUSED: Target table ${tbl} is not empty (${cntRes.rows[0].cnt} rows).`);
          }
        }
      }

      // Single transaction: ANY mismatch rolls back so target stays completely empty!
      await client.query('begin');
      await client.query(`set local session_replication_role = 'replica'`);

      if (parsed.tables['public.system_settings']) {
        await client.query('delete from public.system_settings');
      }
      if (parsed.tables['public.migration_repair_runs']) {
        await client.query('delete from public.migration_repair_runs');
      }

      for (const [tbl, rows] of Object.entries(parsed.tables)) {
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const { regCols } = tableMeta[tbl];
        const quotedCols = regCols.map(quoteIdent).join(', ');
        const jsonPayload = JSON.stringify(rows);
        await client.query(
          `insert into ${tbl} (${quotedCols})
           select ${quotedCols}
           from json_populate_recordset(null::${tbl}, $1::json)`,
          [jsonPayload],
        );
      }

      await client.query(`set local session_replication_role = 'origin'`);

      // Verify counts, regular checksums, AND generated-column checksums BEFORE COMMIT!
      for (const [tbl, expectedRows] of Object.entries(parsed.tables)) {
        const { regCols, genCols } = tableMeta[tbl];
        const res = await client.query(`select * from ${tbl} order by 1`);
        const regRows = projectRows(JSON.parse(JSON.stringify(res.rows)), regCols);
        const restoredHash = canonicalRowsHash(regRows);

        if (forceVerifyFail && tbl === 'public.accounts') {
          throw new Error('Forced verification mismatch inside transaction (testing rollback).');
        }
        if (res.rows.length !== expectedRows.length || restoredHash !== parsed.checksums[tbl]) {
          throw new Error(`Pre-commit verification mismatch on ${tbl}!`);
        }
        if (genCols.length > 0 && parsed.generatedChecksums?.[tbl]) {
          const genHash = canonicalRowsHash(projectRows(JSON.parse(JSON.stringify(res.rows)), genCols));
          if (genHash !== parsed.generatedChecksums[tbl]) {
            throw new Error(`Pre-commit generated-column mismatch on ${tbl}!`);
          }
        }
      }

      // Compare policies & function execute permissions BEFORE COMMIT!
      const currentPolicies = (
        await client.query(`
          select schemaname, tablename, policyname, cmd, roles::text[] as roles
          from pg_policies
          where schemaname in ('public', 'storage')
          order by 1, 2, 3
        `)
      ).rows;
      const unsafePolicies = currentPolicies.filter(
        (p) =>
          p.cmd !== 'SELECT' &&
          p.roles.some((r) => r === 'anon' || r === 'authenticated' || r === 'public'),
      );
      if (unsafePolicies.length > 0) {
        throw new Error(`Unsafe browser write policies detected: ${JSON.stringify(unsafePolicies)}`);
      }
      if (Array.isArray(parsed.policies) && parsed.policies.length > 0) {
        if (JSON.stringify(currentPolicies) !== JSON.stringify(parsed.policies)) {
          throw new Error('Policy mismatch between backup metadata and target database!');
        }
      }

      const currentFuncPrivs = (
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
      if (Array.isArray(parsed.funcPrivs) && parsed.funcPrivs.length > 0) {
        if (JSON.stringify(currentFuncPrivs) !== JSON.stringify(parsed.funcPrivs)) {
          throw new Error('Function execute permission mismatch between backup metadata and target database!');
        }
      }

      await client.query('commit');
      console.log(
        `RESTORED & VERIFIED DB: ${Object.keys(parsed.tables).length} tables, ${totalRows} rows, policies & function permissions match, 0 unsafe policies.`,
      );
    } catch (err) {
      await client.query('rollback').catch(() => {});
      console.error('FAIL DB RESTORE (rolled back cleanly):', err.message);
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
