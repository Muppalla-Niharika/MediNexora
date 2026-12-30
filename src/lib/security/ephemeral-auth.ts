import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * R5 / H2 fix: Verifies a user's current password using a fresh, isolated,
 * non-persisting server-only Supabase client authenticated with the
 * service-role key so:
 *   1. A wrong password check NEVER mutates the caller's HttpOnly session cookies.
 *   2. Password rechecks continue working if Supabase Auth CAPTCHA is enabled later.
 *
 * After signInWithPassword completes, this client holds the USER's session and
 * MUST NEVER be reused for administrative operations. We discard it immediately
 * after signing out locally. Never log or expose SUPABASE_SERVICE_ROLE_KEY.
 */
export async function verifyPasswordWithoutMutatingSession(
  email: string,
  password: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return { ok: false, errorMessage: 'Authentication service is not configured.' };
  }

  const ephemeral = createClient(url, serviceRoleKey, {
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
