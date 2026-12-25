// Decrypt & verify (or restore) Medinexora encrypted AES-256-GCM backups.
// Usage:
//   node scripts/restore-backup.mjs --file backups/medinexora-XXX.sql.enc --dry-run
//   node scripts/restore-backup.mjs --file backups/medinexora-XXX.sql.enc --out backups/restored.sql

import crypto from 'node:crypto';
import fs from 'node:fs';

const args = process.argv.slice(2);
const fileIdx = args.indexOf('--file');
const outIdx = args.indexOf('--out');
const dryRun = args.includes('--dry-run');

const encPath = fileIdx >= 0 ? args[fileIdx + 1] : null;
const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
const passphrase = process.env.BACKUP_ENCRYPTION_KEY;

if (!encPath || !passphrase) {
  console.error('Usage: BACKUP_ENCRYPTION_KEY=... node scripts/restore-backup.mjs --file <path.enc> [--dry-run | --out <path>]');
  process.exit(1);
}

const blob = fs.readFileSync(encPath);
if (blob.length < 44) {
  console.error('Invalid encrypted backup file (too small).');
  process.exit(1);
}

// Layout matches backup-db.mjs & backup-files.mjs: [16-byte salt][12-byte iv][16-byte authTag][ciphertext]
const salt = blob.subarray(0, 16);
const iv = blob.subarray(16, 28);
const tag = blob.subarray(28, 44);
const ciphertext = blob.subarray(44);

const key = crypto.scryptSync(passphrase, salt, 32);
const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(tag);

let plain;
try {
  plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
} catch {
  console.error('Decryption failed: wrong passphrase or corrupted backup file.');
  process.exit(1);
}

const sha256 = crypto.createHash('sha256').update(plain).digest('hex');

if (dryRun || !outPath) {
  console.log(`VERIFIED: ${encPath} decrypted cleanly (${plain.length} bytes plaintext, sha256=${sha256}).`);
  process.exit(0);
}

fs.writeFileSync(outPath, plain);
console.log(`RESTORED: wrote ${plain.length} bytes to ${outPath} (sha256=${sha256}). Delete plaintext copy immediately after restoring to Postgres!`);
