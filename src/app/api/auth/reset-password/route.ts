import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { passwordSchema } from '@/lib/domain/validation';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const RECOVERY_OK_COOKIE = 'mnx_recovery_ok';

/**
 * F8 fix: Ordinary signed-in sessions can NO longer silently change the password.
 * Requires EITHER:
 *   - a genuine recovery session (HttpOnly mnx_recovery_ok cookie set by callback
 *     OR JWT `amr` containing 'recovery'), OR
 *   - verified `currentPassword`.
 */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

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

    const cookieStore = await cookies();
    const hasRecoveryCookie = cookieStore.get(RECOVERY_OK_COOKIE)?.value === '1';

    let hasRecoveryAmr = false;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const payload = session?.access_token?.split('.')[1];
      if (payload) {
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
          amr?: Array<{ method?: string } | string>;
        };
        hasRecoveryAmr = (claims.amr ?? []).some((entry) =>
          typeof entry === 'string' ? entry === 'recovery' : entry?.method === 'recovery',
        );
      }
    } catch {
      hasRecoveryAmr = false;
    }

    if (!hasRecoveryCookie && !hasRecoveryAmr) {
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

    const { error } = await supabase.auth.updateUser({ password: pw.data });
    if (error) {
      return NextResponse.json({ error: 'Could not update your password.' }, { status: 400 });
    }

    cookieStore.set(RECOVERY_OK_COOKIE, '', { maxAge: 0, path: '/' });

    // Revoke ALL active device sessions & push subscriptions on password reset
    const admin = createAdminClient();
    await admin
      .from('device_sessions')
      .update({ revoked_at: new Date().toISOString(), revoke_reason: 'password_reset' })
      .eq('user_id', user.id)
      .is('revoked_at', null);

    await admin
      .from('push_subscriptions')
      .update({ is_active: false })
      .eq('user_id', user.id);

    await supabase.auth.signOut({ scope: 'global' });

    await logAuditEvent({
      userId: user.id,
      eventType: 'password_reset_completed',
      entityType: 'account',
      entityId: user.id,
    });

    return NextResponse.json({
      ok: true,
      message: 'Password updated and all previous devices disconnected. Please log in with your new password.',
    });
  } catch {
    return NextResponse.json({ error: 'Could not reset password right now.' }, { status: 500 });
  }
}
