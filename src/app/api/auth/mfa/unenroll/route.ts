import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';
import { verifyPasswordWithoutMutatingSession } from '@/lib/security/ephemeral-auth';
import { logAuditEvent } from '@/lib/security/audit';

const unenrollSchema = z.object({
  factorId: z.string().uuid(),
  currentPassword: z.string().min(1, 'Enter your current password to remove two-factor authentication.').max(128),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter your 6-digit authenticator code to remove two-factor authentication.').optional(),
});

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;

  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const limitStatus = await checkRateLimit(`mfa-unenroll:${hashToken(auth.userId).slice(0, 16)}`, 6, 900);
  if (limitStatus === 'unavailable') {
    return NextResponse.json({ error: 'Security service temporarily unavailable. Please try again.' }, { status: 503 });
  }
  if (limitStatus === 'limited') {
    return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const parsed = unenrollSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, { status: 400 });
  }

  const pwCheck = await verifyPasswordWithoutMutatingSession(auth.email, parsed.data.currentPassword);
  if (!pwCheck.ok) {
    return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 403 });
  }

  const supabase = await createServerSupabase();
  if (parsed.data.code) {
    const challenge = await supabase.auth.mfa.challenge({ factorId: parsed.data.factorId });
    if (challenge.error || !challenge.data) {
      return NextResponse.json({ error: 'Could not start verification challenge.' }, { status: 400 });
    }
    const verified = await supabase.auth.mfa.verify({
      factorId: parsed.data.factorId,
      challengeId: challenge.data.id,
      code: parsed.data.code,
    });
    if (verified.error) {
      return NextResponse.json({ error: 'Incorrect 6-digit authenticator code.' }, { status: 403 });
    }
  } else {
    const { data: aalData, error: aalErr } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalErr || !aalData || aalData.currentLevel !== 'aal2') {
      return NextResponse.json(
        { error: 'Enter your 6-digit authenticator code to remove two-factor authentication.' },
        { status: 403 },
      );
    }
  }

  const { error } = await supabase.auth.mfa.unenroll({ factorId: parsed.data.factorId });
  if (error) return NextResponse.json({ error: 'Could not disable 2FA.' }, { status: 400 });

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'mfa_unenrolled',
    entityType: 'account',
    entityId: auth.userId,
  });

  return NextResponse.json({ ok: true });
}
