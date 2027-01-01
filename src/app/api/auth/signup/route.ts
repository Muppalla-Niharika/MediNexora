import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { signupSchema } from '@/lib/domain/validation';
import { isValidTimeZone } from '@/lib/domain/schedule';
import { prepareTurnstileForAuth } from '@/lib/security/turnstile';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const SIGNUP_MESSAGE =
  'Almost done. If this is a new account, we sent a confirmation link to your email. Check your inbox and spam folder, then press “Yes, it’s me”. Already have an account? Log in or reset your password.';

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const ip = getClientIpFromHeaders(request.headers);
    const limitStatus = await checkRateLimit(`signup:${ip}`, 8, 900);
    if (limitStatus === 'unavailable') {
      return NextResponse.json(
        {
          error:
            'Account creation is not configured or temporarily unavailable. If running locally, add your Supabase settings in .env.local and restart the server.',
        },
        { status: 503 },
      );
    }
    if (limitStatus === 'limited') {
      return NextResponse.json(
        { error: 'Too many signup attempts. Please wait a few minutes and try again.' },
        { status: 429 },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid signup details.' },
        { status: 400 },
      );
    }

    const captcha = await prepareTurnstileForAuth(parsed.data.turnstileToken, ip);
    if (!captcha.ok) {
      return NextResponse.json(
        { error: 'Security verification failed. Please complete the check and try again.' },
        { status: 400 },
      );
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: `${appUrl}/api/auth/callback?next=/login?verified=1`,
        data: { name: parsed.data.name || 'there' },
        ...(captcha.supabaseCaptchaToken ? { captchaToken: captcha.supabaseCaptchaToken } : {}),
      },
    });

    if (error) {
      if (/captcha/i.test(error.message)) {
        return NextResponse.json(
          { error: 'Security verification failed. Please complete the check and try again.' },
          { status: 400 },
        );
      }
      // Do not reveal whether the email already exists in sensitive phrasing
      if (/already registered|already exists/i.test(error.message)) {
        return NextResponse.json({
          ok: true,
          message: SIGNUP_MESSAGE,
        });
      }
      if (error.status === 429 || /rate limit|over_email_send_rate_limit/i.test(error.message)) {
        return NextResponse.json(
          { error: 'Verification email sending is temporarily rate-limited. Please wait a few minutes and try again.' },
          { status: 429 },
        );
      }
      if (/signups not allowed|signup.*disabled/i.test(error.message)) {
        return NextResponse.json(
          { error: 'New account signups are currently paused. Please try again later.' },
          { status: 503 },
        );
      }
      if (/password/i.test(error.message)) {
        return NextResponse.json(
          { error: 'Password does not meet security requirements. Use at least 8 characters with a letter, a number and a symbol.' },
          { status: 400 },
        );
      }
      return NextResponse.json(
        { error: 'Could not create your account right now. Please check your details and try again.' },
        { status: 400 },
      );
    }

    // Supabase returns a placeholder user with no identities when the email already has an
    // account. Give the same answer as a new signup so nobody can check who is registered.
    const alreadyRegistered = data.user?.identities?.length === 0;
    if (data.user && !alreadyRegistered) {
      const admin = createAdminClient();
      const nowIso = new Date().toISOString();
      const chosenTz =
        parsed.data.timezone && isValidTimeZone(parsed.data.timezone)
          ? parsed.data.timezone
          : 'Asia/Kolkata';
      const { error: acctErr } = await admin.from('accounts').upsert(
        {
          user_id: data.user.id,
          email: parsed.data.email,
          adult_attested_at: nowIso,
          dpdp_consent_version: '1.0',
          dpdp_consented_at: nowIso,
          timezone: chosenTz,
        },
        { onConflict: 'user_id' },
      );
      const { error: prefErr } = await admin.from('notification_preferences').upsert(
        {
          user_id: data.user.id,
          push_enabled: false,
          medicine_reminders_enabled: true,
          appointment_reminders_enabled: true,
          show_sensitive_details: false,
          lifestyle_enabled: false,
          lifestyle_delivery_mode: 'in_app',
          funny_enabled: false,
        },
        { onConflict: 'user_id' },
      );
      if (acctErr || prefErr) {
        console.error('[Medinexora] Signup profile bootstrap warning:', acctErr?.code ?? prefErr?.code ?? 'unknown');
        return NextResponse.json(
          {
            error:
              'Your account was created, but initial preferences could not be saved. Please try logging in after verifying your email.',
          },
          { status: 500 },
        );
      }

      await logAuditEvent({
        userId: data.user.id,
        eventType: 'account_signup',
        entityType: 'account',
        entityId: data.user.id,
      });
    }

    return NextResponse.json({
      ok: true,
      message: SIGNUP_MESSAGE,
    });
  } catch {
    return NextResponse.json(
      { error: 'Something went wrong while creating your account.' },
      { status: 500 },
    );
  }
}
