// Encrypted PostgreSQL backup script for Medinexora (AES-256-GCM).
// Requires `pg_dump` in PATH plus BACKUP_DATABASE_URL and BACKUP_ENCRYPTION_KEY.
// NEVER commits or writes unencrypted SQL dumps to disk.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const dbUrl = process.env.BACKUP_DATABASE_URL;
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;

if (!dbUrl || !passphrase || passphrase.length < 16) {
  console.error(
    'Set BACKUP_DATABASE_URL and BACKUP_ENCRYPTION_KEY (16+ chars) before running backup:db.',
  );
  process.exit(1);
}

const outDir = path.resolve(process.cwd(), 'backups');
fs.mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outPath = path.join(outDir, `medinexora-${stamp}.sql.enc`);

const dump = spawnSync('pg_dump', ['--no-owner', '--no-acl', dbUrl], {
  maxBuffer: 256 * 1024 * 1024,
});

if (dump.status !== 0 || !dump.stdout) {
  console.error('pg_dump failed:', dump.stderr?.toString() || 'unknown error');
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const iv = crypto.randomBytes(12);
const key = crypto.scryptSync(passphrase, salt, 32);
const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
const encrypted = Buffer.concat([cipher.update(dump.stdout), cipher.final()]);
const tag = cipher.getAuthTag();

// File layout: [16-byte salt][12-byte iv][16-byte authTag][ciphertext]
fs.writeFileSync(outPath, Buffer.concat([salt, iv, tag, encrypted]));
console.log(`Encrypted backup written to ${outPath} (${encrypted.length} bytes ciphertext).`);
