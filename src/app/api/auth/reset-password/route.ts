import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { passwordSchema } from '@/lib/domain/validation';
import { hashToken, verifySecret } from '@/lib/security/crypto';
import { consumeRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const RECOVERY_TOKEN_COOKIE = 'mnx_recovery_token';

/** Safely tells /reset-password whether an MFA challenge is required */
export async function GET() {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ authenticated: false, mfaRequired: false });

    const { data: factorsData, error: factorsErr } = await supabase.auth.mfa.listFactors();
    if (factorsErr || !factorsData) {
      return NextResponse.json({ authenticated: true, mfaRequired: true, lookupError: true }, { status: 503 });
    }
    const hasTotp = (factorsData.totp ?? []).some((f) => f.status === 'verified');
    return NextResponse.json({ authenticated: true, mfaRequired: hasTotp });
  } catch {
    return NextResponse.json({ authenticated: false, mfaRequired: true }, { status: 503 });
  }
}

/**
 * N4 / F8 / F7 fix:
 *  - NO unsigned cookies accepted!
 *  - Recovery email flow MUST present a valid, unconsumed, unexpired, user-bound
 *    DB token from `public.recovery_tokens` (consumed atomically via RPC).
 *  - If NOT from a recovery token, MUST verify `currentPassword`.
 *  - If the account has verified TOTP 2FA enabled, resetting/changing the password
 *    ALSO requires a valid 6-digit TOTP code OR a single-use recovery code
 *    (consumed atomically via `consume_recovery_code` RPC).
 */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

    const ip = getClientIpFromHeaders(request.headers);
    const allowed = await consumeRateLimit(`reset-pw:${ip}`, 10, 300);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many password-reset attempts. Wait a few minutes.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const pw = passwordSchema.safeParse(body?.password);
    if (!pw.success) {
      return NextResponse.json(
        { error: pw.error.issues[0]?.message ?? 'Invalid password.' },
        { status: 400 },
      );
    }
    if (body?.password !== body?.confirmPassword) {
      return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
    }

    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user || !user.email) {
      return NextResponse.json(
        { error: 'Reset link is invalid or expired. Request a new password reset email.' },
        { status: 401 },
      );
    }

    const admin = createAdminClient();
    const cookieStore = await cookies();
    const rawRecoveryToken = cookieStore.get(RECOVERY_TOKEN_COOKIE)?.value;

    // Step 1: Verify primary authorization (DB recovery token OR currentPassword)
    let authorizedByRecoveryToken = false;
    if (rawRecoveryToken) {
      const tokenHash = hashToken(rawRecoveryToken);
      // Peek first without consuming yet so a typo in TOTP doesn't burn the email link
      const { data: tok } = await admin
        .from('recovery_tokens')
        .select('id, expires_at, consumed_at')
        .eq('user_id', user.id)
        .eq('token_hash', tokenHash)
        .eq('purpose', 'password_reset')
        .maybeSingle();

      if (tok && !tok.consumed_at && tok.expires_at > new Date().toISOString()) {
        authorizedByRecoveryToken = true;
      }
    }

    if (!authorizedByRecoveryToken) {
      const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
      if (!currentPassword) {
        return NextResponse.json(
          { error: 'For security, enter your current password or open a fresh password-reset link from your email.' },
          { status: 403 },
        );
      }
      const { error: reauthErr } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (reauthErr) {
        return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 403 });
      }
    }

    // Step 2: Check MFA policy — fail CLOSED if lookup errors!
    const { data: factorsData, error: factorsErr } = await supabase.auth.mfa.listFactors();
    if (factorsErr || !factorsData) {
      return NextResponse.json(
        { error: 'Could not verify two-step authentication status. Please retry.' },
        { status: 503 },
      );
    }
    const verifiedTotp = (factorsData.totp ?? []).filter((f) => f.status === 'verified');
    let usedRecoveryCodeId: string | null = null;

    if (verifiedTotp.length > 0) {
      const mfaCode = typeof body?.mfaCode === 'string' ? body.mfaCode.trim() : '';
      const useRecoveryCode = body?.useRecoveryCode === true;

      if (!mfaCode) {
        return NextResponse.json(
          { error: 'Two-step verification code (or a recovery code) is required for this account.', mfaRequired: true },
          { status: 403 },
        );
      }

      if (useRecoveryCode) {
        const normalized = mfaCode.toUpperCase();
        const { data: codes } = await admin
          .from('recovery_codes')
          .select('id, code_hash')
          .eq('user_id', user.id)
          .is('used_at', null);

        const matched = (codes ?? []).find((c) => verifySecret(normalized, c.code_hash));
        if (!matched) {
          return NextResponse.json({ error: 'Invalid or already-used recovery code.', mfaRequired: true }, { status: 403 });
        }
        usedRecoveryCodeId = matched.id;
      } else {
        const factorId = verifiedTotp[0]?.id;
        if (!factorId) {
          return NextResponse.json({ error: 'Two-step factor unavailable.' }, { status: 503 });
        }
        const challenge = await supabase.auth.mfa.challenge({ factorId });
        if (challenge.error || !challenge.data) {
          return NextResponse.json({ error: 'Could not start two-step challenge.' }, { status: 400 });
        }
        const verified = await supabase.auth.mfa.verify({
          factorId,
          challengeId: challenge.data.id,
          code: mfaCode.replace(/\s+/g, ''),
        });
        if (verified.error) {
          return NextResponse.json({ error: 'Incorrect 6-digit authenticator code.', mfaRequired: true }, { status: 403 });
        }
      }
    }

    // Step 3: Atomically consume recovery token &/or recovery code BEFORE updating password
    if (authorizedByRecoveryToken && rawRecoveryToken) {
      const { data: consumed, error: consumeErr } = await admin.rpc('consume_recovery_token', {
        p_user_id: user.id,
        p_token_hash: hashToken(rawRecoveryToken),
        p_purpose: 'password_reset',
      });
      if (consumeErr || consumed !== true) {
        return NextResponse.json(
          { error: 'Reset link was already used or expired. Request a new password-reset email.' },
          { status: 401 },
        );
      }
    }

    if (usedRecoveryCodeId) {
      const { data: codeConsumed, error: rcErr } = await admin.rpc('consume_recovery_code', {
        p_user_id: user.id,
        p_code_id: usedRecoveryCodeId,
      });
      if (rcErr || codeConsumed !== true) {
        return NextResponse.json({ error: 'Recovery code was already used.' }, { status: 403 });
      }
    }

    const { error } = await supabase.auth.updateUser({ password: pw.data });
    if (error) {
      return NextResponse.json({ error: 'Could not update your password.' }, { status: 400 });
    }

    cookieStore.set(RECOVERY_TOKEN_COOKIE, '', { maxAge: 0, path: '/' });

    // Revoke ALL active device sessions & push subscriptions on password reset
    await admin
      .from('device_sessions')
      .update({ revoked_at: new Date().toISOString(), revoke_reason: 'password_reset' })
      .eq('user_id', user.id)
      .is('revoked_at', null);

    await admin.from('push_subscriptions').update({ is_active: false }).eq('user_id', user.id);

    await supabase.auth.signOut({ scope: 'global' });

    await logAuditEvent({
      userId: user.id,
      eventType: 'password_reset_completed',
      entityType: 'account',
      entityId: user.id,
      metadata: { used_recovery_code: Boolean(usedRecoveryCodeId) },
    });

    return NextResponse.json({
      ok: true,
      message: 'Password updated and all previous devices disconnected. Please log in with your new password.',
    });
  } catch {
    return NextResponse.json({ error: 'Could not reset password right now.' }, { status: 500 });
  }
}
