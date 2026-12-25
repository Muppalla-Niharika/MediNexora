import crypto from 'node:crypto';

const PATIENT_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generates a random, non-sequential Patient ID like MNX-7K9P-3M2X */
export function generatePatientId(): string {
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    const b = bytes[i] ?? 0;
    chars += PATIENT_ID_ALPHABET[b % PATIENT_ID_ALPHABET.length];
  }
  return `MNX-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/** Generates a URL-safe random opaque token (e.g., for share links or swap cookies) */
export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/** SHA-256 hex digest for indexing opaque tokens (never store raw tokens in DB) */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/** Constant-time string comparison */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Salted scrypt hash for optional share-link PINs (4-8 digits) */
export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(secret, salt, 32).toString('hex');
  return timingSafeEqualHex(derived, expectedHex);
}

/** Generates 8 human-readable one-time account recovery codes */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

/** Irreversible HMAC hash for deletion tombstones (prevents backup resurrection) */
export function computeDeletionTombstoneHash(userId: string): string {
  const pepper = process.env.TOMBSTONE_PEPPER;
  if (!pepper) {
    throw new Error('TOMBSTONE_PEPPER environment variable is not configured.');
  }
  return crypto.createHmac('sha256', pepper).update(userId).digest('hex');
}
