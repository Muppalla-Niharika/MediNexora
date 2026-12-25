import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase } from '@/lib/supabase/server';

const RECOVERY_OK_COOKIE = 'mnx_recovery_ok';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const nextRaw = searchParams.get('next') ?? '/login';
  // Prevent open redirects
  const safeNext = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/login';

  if (code) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    // F8 fix: mark short-lived HttpOnly cookie strictly for genuine recovery callbacks
    if (!error && safeNext.startsWith('/reset-password')) {
      const cookieStore = await cookies();
      cookieStore.set(RECOVERY_OK_COOKIE, '1', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 600, // 10 minutes
      });
    }
  }

  return NextResponse.redirect(`${origin}${safeNext}`);
}
