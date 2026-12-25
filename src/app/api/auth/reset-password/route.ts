import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { passwordSchema } from '@/lib/domain/validation';
import { logAuditEvent } from '@/lib/security/audit';

export async function POST(request: NextRequest) {
  try {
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

    if (userErr || !user) {
      return NextResponse.json(
        { error: 'Reset link is invalid or expired. Request a new password reset email.' },
        { status: 401 },
      );
    }

    const { error } = await supabase.auth.updateUser({ password: pw.data });
    if (error) {
      return NextResponse.json({ error: 'Could not update your password.' }, { status: 400 });
    }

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
