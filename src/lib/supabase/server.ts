import 'server-only';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { createAdminClient } from './admin';

export const DEVICE_SESSION_COOKIE = 'mnx_device_sid';

export function extractJwtSessionId(accessToken?: string | null): string | null {
  if (!accessToken) return null;
  const parts = accessToken.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const json = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      session_id?: string;
    };
    return typeof json.session_id === 'string' && json.session_id.length > 0
      ? json.session_id
      : null;
  } catch {
    return null;
  }
}

export async function createServerSupabase() {
  const cookieStore = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error('Supabase public environment variables are not configured.');
  }

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, {
              ...options,
              httpOnly: true,
              secure: process.env.NODE_ENV === 'production',
              sameSite: 'lax',
              path: '/',
            }),
          );
        } catch {
          // Called from a Server Component where cookie mutation is deferred to middleware.
        }
      },
    },
  });
}

export interface ActiveAuthContext {
  userId: string;
  email: string;
  authSessionId: string;
  deviceSessionId: string;
  activeProfileId: string | null;
  timezone: string;
}

/**
 * Verifies BOTH Supabase Auth user validity AND that the caller's device
 * session is still active (not revoked, not idle-expired > 30 days).
 * Returns null if unauthenticated or immediately revoked.
 */
export async function getActiveAuthContext(): Promise<ActiveAuthContext | null> {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) return null;

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const authSessionId = extractJwtSessionId(session?.access_token);
  if (!authSessionId) return null;

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const { data: ds } = await admin
    .from('device_sessions')
    .select('id, last_active_at, revoked_at, expires_at')
    .eq('user_id', user.id)
    .eq('auth_session_id', authSessionId)
    .maybeSingle();

  if (!ds || ds.revoked_at !== null || ds.expires_at <= nowIso) {
    return null;
  }

  // G6 fix: actually AWAIT the update, throttled to at most once per hour so
  // daily active users smoothly slide their 30-day idle expiry, AND log failures!
  const lastActiveMs = ds.last_active_at ? new Date(ds.last_active_at).getTime() : 0;
  if (Date.now() - lastActiveMs >= 60 * 60_000) {
    const newExpiry = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const { error: slideErr } = await admin
      .from('device_sessions')
      .update({ last_active_at: nowIso, expires_at: newExpiry })
      .eq('id', ds.id)
      .is('revoked_at', null);
    if (slideErr) {
      // Scrubbed log — no user ID, token, or PHI
      console.error('[Medinexora] Failed to refresh device session expiry:', slideErr.code ?? 'unknown');
    }
  }

  const { data: account, error: acctErr } = await admin
    .from('accounts')
    .select('active_profile_id, timezone')
    .eq('user_id', user.id)
    .maybeSingle();
  if (acctErr) {
    console.error('[Medinexora] Failed to read account context:', acctErr.code ?? 'unknown');
  }

  return {
    userId: user.id,
    email: user.email ?? '',
    authSessionId,
    deviceSessionId: ds.id,
    activeProfileId: account?.active_profile_id ?? null,
    timezone: account?.timezone ?? 'Asia/Kolkata',
  };
}
