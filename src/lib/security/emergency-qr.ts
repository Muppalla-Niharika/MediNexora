import 'server-only';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { hashToken, timingSafeEqualHex } from '@/lib/security/crypto';

/**
 * The QR secret is worked out from a server-only key, the card and the moment the QR
 * was issued, so the owner can open the same QR again. The database still stores only
 * a hash, which cannot be turned back into the QR.
 */
export function deriveEmergencyCardToken(cardId: string, issuedAt: string): string | null {
  const pepper = process.env.TOMBSTONE_PEPPER;
  const issuedMs = new Date(issuedAt).getTime();
  if (!pepper || Number.isNaN(issuedMs)) return null;
  const key = crypto.createHmac('sha256', pepper).update('emergency-card-qr-v1').digest();
  return crypto.createHmac('sha256', key).update(`${cardId}|${issuedMs}`).digest('base64url');
}

export async function renderEmergencyQr(token: string): Promise<{ cardUrl: string; qrDataUrl: string }> {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const cardUrl = `${appUrl}/card/${token}`;
  const qrDataUrl = await QRCode.toDataURL(cardUrl, {
    margin: 1,
    width: 520,
    color: { dark: '#102a43', light: '#ffffff' },
  });
  return { cardUrl, qrDataUrl };
}

/** Returns the owner's current QR, or null if it is off, expired, or from before this existed. */
export async function currentEmergencyQr(card: {
  id: string;
  created_at: string;
  token_hash: string;
  revoked_at: string | null;
  expires_at: string | null;
}): Promise<{ cardUrl: string; qrDataUrl: string } | null> {
  if (card.revoked_at) return null;
  if (card.expires_at && new Date(card.expires_at).getTime() <= Date.now()) return null;
  const token = deriveEmergencyCardToken(card.id, card.created_at);
  if (!token || !timingSafeEqualHex(hashToken(token), card.token_hash)) return null;
  return renderEmergencyQr(token);
}
