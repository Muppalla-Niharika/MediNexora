import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase, extractJwtSessionId } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { loginSchema } from '@/lib/domain/validation';
import { prepareTurnstileForAuth } from '@/lib/security/turnstile';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { beginLoginAttempt, cancelLoginAttempt, clearLoginLockout } from '@/lib/security/login-lockout';
import { parseUserAgent, PENDING_SWAP_COOKIE } from '@/lib/security/device-session';
import { generateOpaqueToken, hashToken } from '@/lib/security/crypto';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

function lockedResponse(lockedUntil: string | null, blocked: boolean) {
  return NextResponse.json(
    {
      status: blocked ? 'blocked' : 'locked',
      lockedUntil: blocked ? null : lockedUntil,
      error: blocked
        ? 'Password login is turned off for this email after too many wrong passwords. Reset your password by email to open it again.'
        : 'Too many wrong passwords. Password login is locked for 24 hours. You can reset your password by email now.',
    },
    { status: 423 },
  );
}

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const ip = getClientIpFromHeaders(request.headers);
    const ipLimit = await checkRateLimit(`login:ip:${ip}`, 20, 300);
    if (ipLimit === 'unavailable') {
      return NextResponse.json(
        {
          error:
            'Authentication service is not configured or temporarily unavailable. If running locally, add your Supabase settings in .env.local and restart the server.',
        },
        { status: 503 },
      );
    }
    if (ipLimit === 'limited') {
      return NextResponse.json(
        { error: 'Too many login attempts. Please wait a few minutes and try again.' },
        { status: 429 },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Enter a valid email and password.' },
        { status: 400 },
      );
    }

    const emailLimit = await checkRateLimit(`login:email:${hashToken(parsed.data.email).slice(0, 16)}`, 10, 300);
    if (emailLimit === 'unavailable') {
      return NextResponse.json(
        {
          error:
            'Authentication service is temporarily unavailable. Please try again in a moment.',
        },
        { status: 503 },
      );
    }
    if (emailLimit === 'limited') {
      return NextResponse.json(
        { error: 'Too many attempts for this account. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const captcha = await prepareTurnstileForAuth(parsed.data.turnstileToken, ip);
    if (!captcha.ok) {
      return NextResponse.json(
        { error: 'Security verification failed. Please try again.' },
        { status: 400 },
      );
    }

    // Reserve one of the 5 daily tries before the password is checked
    const attempt = await beginLoginAttempt(parsed.data.email);
    if (attempt.status === 'unavailable') {
      return NextResponse.json(
        { error: 'Authentication service is temporarily unavailable. Please try again in a moment.' },
        { status: 503 },
      );
    }
    if (attempt.status === 'blocked') return lockedResponse(null, true);
    if (attempt.status === 'locked') return lockedResponse(attempt.lockedUntil, false);

    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
      ...(captcha.supabaseCaptchaToken
        ? { options: { captchaToken: captcha.supabaseCaptchaToken } }
        : {}),
    });

    if (error || !data.user || !data.session) {
      const msg = error?.message ?? '';
      const wrongPassword =
        error?.code === 'invalid_credentials' || /invalid login credentials/i.test(msg);
      // Only a wrong password uses up a try; give it back for anything else.
      if (!wrongPassword) await cancelLoginAttempt(parsed.data.email);
      if (/captcha/i.test(msg)) {
        return NextResponse.json(
          { error: 'Security verification failed. Please complete the check and try again.' },
          { status: 400 },
        );
      }
      if (/email not confirmed/i.test(msg)) {
        return NextResponse.json(
          { error: 'Please verify your email address before logging in. Check your inbox and spam folder.' },
          { status: 403 },
        );
      }
      if (error?.status === 429 || /rate limit|over_request_rate_limit/i.test(msg)) {
        return NextResponse.json(
          { error: 'The authentication service temporarily paused requests. Please wait a moment and try again.' },
          { status: 429 },
        );
      }
      if (!wrongPassword) {
        return NextResponse.json(
          { error: 'Could not log in right now. Please try again in a moment.' },
          { status: 503 },
        );
      }
      if (attempt.triesLeft <= 0) return lockedResponse(attempt.lockedUntil, attempt.blocks);
      return NextResponse.json(
        {
          error: `Invalid email or password. ${attempt.triesLeft} ${attempt.triesLeft === 1 ? 'try' : 'tries'} left before password login is locked for 24 hours.`,
          triesLeft: attempt.triesLeft,
        },
        { status: 401 },
      );
    }

    // Correct password: forget all earlier wrong tries and locks
    await clearLoginLockout(parsed.data.email);

    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    // Ensure accounts & notification_preferences rows exist
    const { error: acctUpsertErr } = await admin.from('accounts').upsert(
      {
        user_id: data.user.id,
        email: data.user.email ?? parsed.data.email,
        timezone: 'Asia/Kolkata',
      },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );
    const { error: prefUpsertErr } = await admin.from('notification_preferences').upsert(
      { user_id: data.user.id },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );
    if (acctUpsertErr || prefUpsertErr) {
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json(
        { error: 'Could not initialize your account settings. Please try again.' },
        { status: 500 },
      );
    }

    const authSessionId = extractJwtSessionId(data.session.access_token);
    if (!authSessionId) {
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json({ error: 'Could not initialize a secure session.' }, { status: 500 });
    }

    // F4 fix: Fail CLOSED if MFA assurance level or factor lookup fails!
    // Never treat an error as "MFA disabled".
    const { data: aalData, error: aalErr } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const { data: factorsData, error: factorsErr } = await supabase.auth.mfa.listFactors();
    if (aalErr || factorsErr || !aalData || !factorsData) {
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json(
        { error: 'Unable to verify two-step authentication status. Please try again.' },
        { status: 503 },
      );
    }
    const verifiedTotp = (factorsData.totp ?? []).filter((f) => f.status === 'verified');
    if (verifiedTotp.length > 0 && aalData.currentLevel !== 'aal2') {
      const cookieStore = await cookies();
      cookieStore.set('mnx_mfa_pending', '1', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 300,
      });
      return NextResponse.json({
        ok: true,
        status: 'mfa_required',
        factorId: verifiedTotp[0]?.id,
      });
    }

    const deviceInfo = parseUserAgent(request.headers.get('user-agent'));

    const { data: regResult, error: regErr } = await admin.rpc('register_device_session', {
      p_user_id: data.user.id,
      p_auth_session_id: authSessionId,
      p_device_label: deviceInfo.deviceLabel,
      p_device_type: deviceInfo.deviceType,
      p_browser_family: deviceInfo.browserFamily,
      p_os_family: deviceInfo.osFamily,
    });

    if (regErr || !regResult) {
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json({ error: 'Could not verify device limit right now.' }, { status: 500 });
    }

    const status = (regResult as { status: string }).status;

    if (status === 'limit_reached') {
      // Do NOT keep the active cookies for this 3rd device!
      // Instead, issue a short-lived pending-swap cookie carrying zero data access.
      const swapToken = generateOpaqueToken(32);
      const tokenHash = hashToken(swapToken);
      const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

      const { error: swapInsertErr } = await admin.from('pending_device_swaps').insert({
        user_id: data.user.id,
        token_hash: tokenHash,
        new_auth_session_id: authSessionId,
        new_device_label: deviceInfo.deviceLabel,
        new_device_type: deviceInfo.deviceType,
        new_browser_family: deviceInfo.browserFamily,
        new_os_family: deviceInfo.osFamily,
        expires_at: expiresAt,
      });
      if (swapInsertErr) {
        await supabase.auth.signOut({ scope: 'local' });
        return NextResponse.json(
          { error: 'Could not prepare device switch right now. Please try again.' },
          { status: 500 },
        );
      }

      // Do NOT add this 3rd session to device_sessions yet.
      // Middleware, getActiveAuthContext(), and Postgres RLS `is_active_device_session()`
      // all reject EVERY request until the user explicitly chooses an old device to disconnect
      // on /device-limit. Once swapped, this exact session activates immediately!
      const cookieStore = await cookies();
      cookieStore.set(PENDING_SWAP_COOKIE, swapToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 300,
      });

      await logAuditEvent({
        userId: data.user.id,
        eventType: 'device_limit_prompted',
        entityType: 'device_session',
        metadata: { new_device_type: deviceInfo.deviceType, at: nowIso },
      });

      const devices = (regResult as { devices: unknown[] }).devices ?? [];
      return NextResponse.json({
        ok: true,
        status: 'limit_reached',
        devices,
        newDeviceLabel: deviceInfo.deviceLabel,
      });
    }

    // Check onboarding status
    const { data: account } = await admin
      .from('accounts')
      .select('onboarding_completed_at')
      .eq('user_id', data.user.id)
      .maybeSingle();

    await logAuditEvent({
      userId: data.user.id,
      eventType: 'login_success',
      entityType: 'device_session',
      metadata: { device_type: deviceInfo.deviceType },
    });

    return NextResponse.json({
      ok: true,
      status: 'authenticated',
      redirectTo: account?.onboarding_completed_at ? '/dashboard' : '/onboarding',
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to log in right now. Please try again.' },
      { status: 500 },
    );
  }
}
