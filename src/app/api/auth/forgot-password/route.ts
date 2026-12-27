import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { emailSchema } from '@/lib/domain/validation';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { verifyTurnstileToken } from '@/lib/security/turnstile';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;
  const ip = getClientIpFromHeaders(request.headers);
  const limitStatus = await checkRateLimit(`forgot:${ip}`, 8, 900);
  if (limitStatus === 'unavailable') {
    return NextResponse.json(
      {
        error:
          'Password reset service is not configured or temporarily unavailable. Please try again later.',
      },
      { status: 503 },
    );
  }
  if (limitStatus === 'limited') {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a few minutes and try again.' },
      { status: 429 },
    );
  }

  const body = await request.json().catch(() => null);
  const emailParsed = emailSchema.safeParse(body?.email);
  if (!emailParsed.success) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  const captchaOk = await verifyTurnstileToken(body?.turnstileToken, ip);
  if (!captchaOk) {
    return NextResponse.json({ error: 'Security verification failed.' }, { status: 400 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  const supabase = await createServerSupabase();
  await supabase.auth.resetPasswordForEmail(emailParsed.data, {
    redirectTo: `${appUrl}/api/auth/callback?next=/reset-password`,
  });

  // Always return a generic message to prevent account enumeration
  return NextResponse.json({
    ok: true,
    message:
      'If an account exists for that email address, a password reset link has been sent. Please check your inbox and spam folder.',
  });
}
