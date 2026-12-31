import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { hashToken } from '@/lib/security/crypto';

/**
 * Login lockout (rules live in migration 013):
 * 5 wrong passwords lock password login for 24 hours; 5 locks without a correct
 * login turn it off until the password is reset by email.
 */
export type LoginAttempt =
  | { status: 'allowed'; triesLeft: number; lockedUntil: string | null; blocks: boolean }
  | { status: 'locked'; lockedUntil: string | null }
  | { status: 'blocked' }
  | { status: 'unavailable' };

function emailKey(email: string): string {
  return hashToken(`login:${email.trim().toLowerCase()}`);
}

/** Reserves one try before the password is checked. Callers MUST reject everything except 'allowed'. */
export async function beginLoginAttempt(email: string): Promise<LoginAttempt> {
  try {
    const { data, error } = await createAdminClient().rpc('begin_login_attempt', { p_email_key: emailKey(email) });
    const row = data as {
      status?: string;
      tries_left?: number;
      locked_until?: string | null;
      blocks?: boolean;
    } | null;
    if (error || !row) return { status: 'unavailable' };
    if (row.status === 'blocked') return { status: 'blocked' };
    if (row.status === 'locked') return { status: 'locked', lockedUntil: row.locked_until ?? null };
    if (row.status !== 'allowed') return { status: 'unavailable' };
    return {
      status: 'allowed',
      triesLeft: row.tries_left ?? 0,
      lockedUntil: row.locked_until ?? null,
      blocks: row.blocks === true,
    };
  } catch {
    return { status: 'unavailable' };
  }
}

async function callQuietly(fn: 'cancel_login_attempt' | 'clear_login_lockout', email: string): Promise<void> {
  // One retry: a missed clear could lock out someone who typed the right password.
  for (let i = 0; i < 2; i += 1) {
    try {
      const { error } = await createAdminClient().rpc(fn, { p_email_key: emailKey(email) });
      if (!error) return;
    } catch {
      // retry once
    }
  }
  console.error(`[MediNexora] Login lockout update failed: ${fn}`);
}

/** Gives the try back when the password was not judged wrong. */
export const cancelLoginAttempt = (email: string) => callQuietly('cancel_login_attempt', email);

/** Correct password or completed password reset: forget all wrong tries and locks. */
export const clearLoginLockout = (email: string) => callQuietly('clear_login_lockout', email);
