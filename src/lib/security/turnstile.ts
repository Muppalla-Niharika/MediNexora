import 'server-only';

/**
 * True only after Turnstile CAPTCHA protection is enabled in Supabase Auth.
 * Turnstile tokens are single-use: verify EITHER in Next.js OR in Supabase Auth,
 * never both with the same token.
 */
export function isSupabaseCaptchaEnabled(): boolean {
  return process.env.SUPABASE_CAPTCHA_ENABLED === 'true';
}

export type TurnstileAuthResult =
  | { ok: true; supabaseCaptchaToken?: string }
  | { ok: false };

/**
 * Prepares Turnstile verification for login, signup, and password-reset routes:
 *  - When SUPABASE_CAPTCHA_ENABLED=true: requires a non-empty token and forwards
 *    it to Supabase Auth (`options.captchaToken`) without double-spending it.
 *  - Otherwise (default): verifies directly against Cloudflare siteverify
 *    (fails closed in production if TURNSTILE_SECRET_KEY is missing or invalid).
 */
export async function prepareTurnstileForAuth(
  token: string | undefined,
  remoteIp?: string,
): Promise<TurnstileAuthResult> {
  const trimmed = token?.trim() ?? '';
  if (isSupabaseCaptchaEnabled()) {
    if (!trimmed) return { ok: false };
    return { ok: true, supabaseCaptchaToken: trimmed };
  }
  const verified = await verifyTurnstileToken(trimmed, remoteIp);
  return verified ? { ok: true } : { ok: false };
}

/**
 * Verifies Cloudflare Turnstile bot-protection tokens server-side.
 * In local development with no TURNSTILE_SECRET_KEY set, returns true so
 * local testing works cleanly. In production, missing secret fails closed.
 */
export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    return process.env.NODE_ENV !== 'production';
  }
  if (!token || token.trim().length === 0) {
    return false;
  }

  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (remoteIp) form.set('remoteip', remoteIp);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
