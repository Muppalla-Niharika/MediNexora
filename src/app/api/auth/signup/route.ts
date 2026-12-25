import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { signupSchema } from '@/lib/domain/validation';
import { isValidTimeZone } from '@/lib/domain/schedule';
import { verifyTurnstileToken } from '@/lib/security/turnstile';
import { consumeRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const ip = getClientIpFromHeaders(request.headers);
    const allowed = await consumeRateLimit(`signup:${ip}`, 8, 900);
    if (!allowed) {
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

    const captchaOk = await verifyTurnstileToken(parsed.data.turnstileToken, ip);
    if (!captchaOk) {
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
      },
    });

    if (error) {
      // Do not reveal whether the email already exists in sensitive phrasing
      if (/already registered|already exists/i.test(error.message)) {
        return NextResponse.json({
          ok: true,
          message:
            'If this email is eligible, a verification link has been sent. Please check your inbox and spam folder.',
        });
      }
      return NextResponse.json(
        { error: 'Could not create your account right now. Please check your details and try again.' },
        { status: 400 },
      );
    }

    if (data.user) {
      const admin = createAdminClient();
      const nowIso = new Date().toISOString();
      const chosenTz =
        parsed.data.timezone && isValidTimeZone(parsed.data.timezone)
          ? parsed.data.timezone
          : 'Asia/Kolkata';
      await admin.from('accounts').upsert(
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
      await admin.from('notification_preferences').upsert(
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

      await logAuditEvent({
        userId: data.user.id,
        eventType: 'account_signup',
        entityType: 'account',
        entityId: data.user.id,
      });
    }

    return NextResponse.json({
      ok: true,
      message:
        'Account created. Please check your email inbox (and spam folder) to verify your email before logging in.',
    });
  } catch {
    return NextResponse.json(
      { error: 'Something went wrong while creating your account.' },
      { status: 500 },
    );
  }
}
