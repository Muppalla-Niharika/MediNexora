import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';

/** "Yes, it's me" in the signup email. Works in any browser, not only the one used to sign up. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get('token_hash');
  if (!tokenHash || tokenHash.length > 200) {
    return NextResponse.redirect(`${origin}/login?error=link_expired_or_invalid`);
  }
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.verifyOtp({ type: 'signup', token_hash: tokenHash });
  return NextResponse.redirect(
    error ? `${origin}/login?error=link_expired_or_invalid` : `${origin}/login?verified=1`,
  );
}
