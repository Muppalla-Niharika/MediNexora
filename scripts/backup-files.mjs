// Encrypted medical document file backup script (AES-256-GCM + SHA-256 manifest).
// Downloads private storage objects using service_role into an encrypted local archive.
// NEVER stores plaintext medical files on disk.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;

if (!url || !serviceRoleKey || !passphrase || passphrase.length < 16) {
  console.error(
    'Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and BACKUP_ENCRYPTION_KEY (16+ chars).',
  );
  process.exit(1);
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const outDir = path.resolve(process.cwd(), 'backups');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const { data: files, error } = await admin
  .from('medical_files')
  .select('id, owner_user_id, patient_profile_id, display_name, storage_bucket, storage_key, size_bytes, mime_type, upload_state')
  .in('upload_state', ['active', 'trashed']);

if (error) {
  console.error('Failed to list medical_files:', error.message);
  process.exit(1);
}

function encryptBuffer(plainBuf) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, tag, ct]);
}

const manifest = [];
let backedUp = 0;
let missing = 0;

for (const f of files ?? []) {
  const { data: blob, error: dlErr } = await admin.storage
    .from(f.storage_bucket)
    .download(f.storage_key);

  if (dlErr || !blob) {
    console.warn(`MISSING: ${f.id} (${f.storage_key})`);
    missing += 1;
    manifest.push({ id: f.id, storage_key: f.storage_key, status: 'missing' });
    continue;
  }

  const rawBuf = Buffer.from(await blob.arrayBuffer());
  const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
  const encBuf = encryptBuffer(rawBuf);
  const encName = `${f.id}.enc`;
  const targetDir = path.join(outDir, `files-${stamp}`);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, encName), encBuf);
  backedUp += 1;

  manifest.push({
    id: f.id,
    owner_user_id: f.owner_user_id,
    patient_profile_id: f.patient_profile_id,
    display_name: f.display_name,
    storage_bucket: f.storage_bucket,
    storage_key: f.storage_key,
    mime_type: f.mime_type,
    size_bytes: rawBuf.length,
    sha256,
    encrypted_file: encName,
    status: 'backed_up',
  });
}

const encManifest = encryptBuffer(Buffer.from(JSON.stringify({ createdAt: new Date().toISOString(), items: manifest }, null, 2)));
fs.writeFileSync(path.join(outDir, `files-${stamp}.manifest.json.enc`), encManifest);

console.log(`Encrypted file backup complete: ${backedUp} backed up, ${missing} missing.`);
