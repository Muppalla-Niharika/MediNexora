import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateOpaqueToken, hashToken } from '@/lib/security/crypto';

const RECOVERY_TOKEN_COOKIE = 'mnx_recovery_token';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const nextRaw = searchParams.get('next') ?? '/login';
  // Prevent open redirects
  const safeNext = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/login';

  // An expired or already-used email link comes back without a code. Never treat it as verified.
  if (!code) {
    const errTarget = safeNext.startsWith('/reset-password') ? '/forgot-password' : '/login';
    return NextResponse.redirect(`${origin}${errTarget}?error=link_expired_or_invalid`);
  }

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    const errTarget = safeNext.startsWith('/reset-password') ? '/forgot-password' : '/login';
    return NextResponse.redirect(`${origin}${errTarget}?error=link_expired_or_invalid`);
  }

  // F8 fix: Issue a DB-backed, cryptographically random, user-bound, single-use
  // recovery token (replaces unsigned mnx_recovery_ok=1 cookie!).
  if (data.user && safeNext.startsWith('/reset-password')) {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    const admin = createAdminClient();
    const { error: tokErr } = await admin.from('recovery_tokens').insert({
      user_id: data.user.id,
      token_hash: tokenHash,
      purpose: 'password_reset',
      expires_at: expiresAt,
    });

    if (tokErr) {
      return NextResponse.redirect(`${origin}/forgot-password?error=recovery_save_failed`);
    }

    const cookieStore = await cookies();
    cookieStore.set(RECOVERY_TOKEN_COOKIE, rawToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 600,
    });
  }

  return NextResponse.redirect(`${origin}${safeNext}`);
}
