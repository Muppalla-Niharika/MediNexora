import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { cookies } from 'next/headers';
import { createServerSupabase, extractJwtSessionId } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseUserAgent, PENDING_SWAP_COOKIE } from '@/lib/security/device-session';
import { generateOpaqueToken, hashToken, verifySecret } from '@/lib/security/crypto';
import { consumeRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const MFA_PENDING_COOKIE = 'mnx_mfa_pending';

const verifySchema = z.object({
  factorId: z.string().uuid().optional(),
  code: z.string().trim().min(6).max(20),
  mode: z.enum(['enroll', 'login', 'recovery']).default('login'),
});

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

    const ip = getClientIpFromHeaders(request.headers);
    const allowed = await consumeRateLimit(`mfa:${ip}`, 15, 300);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many verification attempts. Wait a few minutes.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Enter a valid 6-digit code or recovery code.' }, { status: 400 });
    }

    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();

    if (userErr || !user) {
      return NextResponse.json({ error: 'Session expired. Please log in again.' }, { status: 401 });
    }

    const admin = createAdminClient();
    const cookieStore = await cookies();

    // Per-account rate limit in addition to per-IP limit
    const acctAllowed = await consumeRateLimit(`mfa:user:${hashToken(user.id).slice(0, 16)}`, 10, 300);
    if (!acctAllowed) {
      return NextResponse.json({ error: 'Too many verification attempts for this account. Wait a few minutes.' }, { status: 429 });
    }

    let remainingCodes: number | undefined;
    let lowRecoveryCodesWarning = false;

    if (parsed.data.mode === 'recovery') {
      // F7 fix: Actually verify and consume a single-use hashed recovery code!
      const normalized = parsed.data.code.toUpperCase();
      const { data: codes } = await admin
        .from('recovery_codes')
        .select('id, code_hash')
        .eq('user_id', user.id)
        .is('used_at', null);

      const matched = (codes ?? []).find((c) => verifySecret(normalized, c.code_hash));
      if (!matched) {
        return NextResponse.json({ error: 'Invalid or already-used recovery code.' }, { status: 403 });
      }

      // F7 fix: Atomically consume the single-use recovery code via DB RPC
      const { data: consumed, error: consumeErr } = await admin.rpc('consume_recovery_code', {
        p_user_id: user.id,
        p_code_id: matched.id,
      });
      if (consumeErr || consumed !== true) {
        return NextResponse.json({ error: 'Invalid or already-used recovery code.' }, { status: 403 });
      }

      const { count: remCount } = await admin
        .from('recovery_codes')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .is('used_at', null);
      remainingCodes = remCount ?? 0;
      lowRecoveryCodesWarning = remainingCodes <= 2;

      await logAuditEvent({
        userId: user.id,
        eventType: 'recovery_code_used',
        entityType: 'recovery_code',
        entityId: matched.id,
      });
    } else {
      let targetFactorId = parsed.data.factorId;
      if (!targetFactorId) {
        const { data: listed, error: listErr } = await supabase.auth.mfa.listFactors();
        if (listErr || !listed) {
          return NextResponse.json({ error: 'Could not verify two-step factor status. Please retry.' }, { status: 503 });
        }
        targetFactorId = (listed.totp ?? []).find((f) => f.status === 'verified')?.id;
      }
      if (!targetFactorId) {
        return NextResponse.json({ error: 'No authenticator factor found.' }, { status: 400 });
      }

      const challenge = await supabase.auth.mfa.challenge({ factorId: targetFactorId });
      if (challenge.error || !challenge.data) {
        return NextResponse.json({ error: 'Could not start verification challenge.' }, { status: 400 });
      }

      const verify = await supabase.auth.mfa.verify({
        factorId: targetFactorId,
        challengeId: challenge.data.id,
        code: parsed.data.code.replace(/\s+/g, ''),
      });
      if (verify.error) {
        return NextResponse.json({ error: 'Incorrect 6-digit authenticator code.' }, { status: 403 });
      }

      if (parsed.data.mode === 'enroll') {
        await logAuditEvent({
          userId: user.id,
          eventType: 'mfa_enrolled',
          entityType: 'account',
          entityId: user.id,
        });
        return NextResponse.json({ ok: true, enrolled: true });
      }
    }

    // Clear MFA pending cookie and now complete device-session registration!
    cookieStore.set(MFA_PENDING_COOKIE, '', { maxAge: 0, path: '/' });

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const authSessionId = extractJwtSessionId(session?.access_token);
    if (!authSessionId) {
      return NextResponse.json({ error: 'Could not finalize authenticated session.' }, { status: 500 });
    }

    const deviceInfo = parseUserAgent(request.headers.get('user-agent'));
    const { data: regResult, error: regErr } = await admin.rpc('register_device_session', {
      p_user_id: user.id,
      p_auth_session_id: authSessionId,
      p_device_label: deviceInfo.deviceLabel,
      p_device_type: deviceInfo.deviceType,
      p_browser_family: deviceInfo.browserFamily,
      p_os_family: deviceInfo.osFamily,
    });

    if (regErr || !regResult) {
      return NextResponse.json({ error: 'Could not verify device limit.' }, { status: 500 });
    }

    if ((regResult as { status: string }).status === 'limit_reached') {
      const swapToken = generateOpaqueToken(32);
      await admin.from('pending_device_swaps').insert({
        user_id: user.id,
        token_hash: hashToken(swapToken),
        new_auth_session_id: authSessionId,
        new_device_label: deviceInfo.deviceLabel,
        new_device_type: deviceInfo.deviceType,
        new_browser_family: deviceInfo.browserFamily,
        new_os_family: deviceInfo.osFamily,
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
      cookieStore.set(PENDING_SWAP_COOKIE, swapToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 300,
      });
      return NextResponse.json({ ok: true, status: 'limit_reached' });
    }

    const { data: account } = await admin
      .from('accounts')
      .select('onboarding_completed_at')
      .eq('user_id', user.id)
      .maybeSingle();

    return NextResponse.json({
      ok: true,
      status: 'authenticated',
      redirectTo: account?.onboarding_completed_at ? '/dashboard' : '/onboarding',
      ...(remainingCodes !== undefined ? { remainingCodes, lowRecoveryCodesWarning } : {}),
    });
  } catch {
    return NextResponse.json({ error: 'Could not verify code right now.' }, { status: 500 });
  }
}
