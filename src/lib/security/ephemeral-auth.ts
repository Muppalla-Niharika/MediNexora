import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * R5 fix: Verifies a user's current password using an isolated, non-persisting
 * Supabase client so a wrong password check NEVER replaces, mutates, or signs
 * out the caller's existing HttpOnly session cookies.
 */
export async function verifyPasswordWithoutMutatingSession(
  email: string,
  password: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return { ok: false, errorMessage: 'Authentication service is not configured.' };
  }

  const ephemeral = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await ephemeral.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return { ok: false, errorMessage: 'Current password is incorrect.' };
  }

  // Clean up ephemeral auth session immediately without touching browser cookies
  await ephemeral.auth.signOut({ scope: 'local' }).catch(() => {});
  return { ok: true };
}
