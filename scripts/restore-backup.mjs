// Full encrypted backup verification & restore script (G11).
// Supports:
//   1. DB verify/dry-run:
//      BACKUP_ENCRYPTION_KEY=... node scripts/restore-backup.mjs --file backups/db.sql.enc --dry-run
//   2. DB actual restore (to a target Postgres URL via psql):
//      BACKUP_ENCRYPTION_KEY=... RESTORE_DATABASE_URL=... node scripts/restore-backup.mjs --file backups/db.sql.enc --restore-db
//   3. Storage files verify/dry-run (validates manifest & SHA-256 of EVERY file!):
//      BACKUP_ENCRYPTION_KEY=... node scripts/restore-backup.mjs --manifest backups/files-STAMP.manifest.json.enc --files-dir backups/files-STAMP --dry-run
//   4. Storage files actual restore (uploads verified files to Supabase Storage):
//      BACKUP_ENCRYPTION_KEY=... NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore-backup.mjs --manifest ... --files-dir ... --restore-files

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : null;
}

const dryRun = process.argv.includes('--dry-run');
const doRestoreDb = process.argv.includes('--restore-db');
const doRestoreFiles = process.argv.includes('--restore-files');
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;

if (!passphrase) {
  console.error('Missing BACKUP_ENCRYPTION_KEY.');
  process.exit(1);
}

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
  console.error('Provide --file <db.sql.enc> and/or --manifest <files.manifest.json.enc> --files-dir <dir>.');
  process.exit(1);
}

let hasFailure = false;

// --- 1. Database backup verification / restore ---
if (dbEncPath) {
  let plainSql;
  try {
    plainSql = decryptFile(dbEncPath);
  } catch {
    console.error(`FAIL DB: Could not decrypt ${dbEncPath} (wrong passphrase or corrupted file).`);
    process.exit(1);
  }
  const sha = crypto.createHash('sha256').update(plainSql).digest('hex');

  if (doRestoreDb && !dryRun) {
    const dbUrl = process.env.RESTORE_DATABASE_URL;
    if (!dbUrl) {
      console.error('Set RESTORE_DATABASE_URL before using --restore-db.');
      process.exit(1);
    }
    const res = spawnSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1'], {
      input: plainSql,
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    if (res.status !== 0) {
      console.error('FAIL DB: psql restore exited with error.');
      process.exit(1);
    }
    console.log(`RESTORED DB: ${dbEncPath} (${plainSql.length} bytes, sha256=${sha}).`);
  } else {
    console.log(`VERIFIED DB: ${dbEncPath} (${plainSql.length} bytes, sha256=${sha}).`);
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

  let admin = null;
  if (doRestoreFiles && !dryRun) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for --restore-files.');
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
