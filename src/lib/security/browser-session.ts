import { alertOwnerOfNewLogin } from '@/lib/security/login-alert';
import 'server-only';
import type { cookies } from 'next/headers';
import type { createAdminClient } from '@/lib/supabase/admin';
import type { ParsedDeviceInfo } from '@/lib/security/device-session';

/** Remembers which device entry this browser owns. It gives no access by itself. */
export const BROWSER_DEVICE_COOKIE = 'mnx_device_sid';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CookieStore = Awaited<ReturnType<typeof cookies>>;
type AdminClient = ReturnType<typeof createAdminClient>;

export function rememberBrowserDevice(cookieStore: CookieStore, deviceSessionId: string): void {
  cookieStore.set(BROWSER_DEVICE_COOKIE, deviceSessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 365 * 86_400,
  });
}

/** True when this browser has logged in to this same account before. The id is unguessable. */
export async function isKnownBrowser(admin: AdminClient, cookieStore: CookieStore, userId: string): Promise<boolean> {
  const id = cookieStore.get(BROWSER_DEVICE_COOKIE)?.value ?? '';
  if (!UUID_RE.test(id)) return false;
  const { data } = await admin.from('device_sessions').select('id').eq('id', id).eq('user_id', userId).maybeSingle();
  return Boolean(data);
}

/**
 * Registers a login after the password (and 2FA, if on) was accepted.
 * Logging in again on the same browser replaces its earlier entry, so it never
 * uses up a second place in the two-device limit. Only this user's own entry can
 * be replaced, whatever the cookie says.
 */
export async function registerBrowserDevice(params: {
  admin: AdminClient;
  cookieStore: CookieStore;
  userId: string;
  authSessionId: string;
  device: ParsedDeviceInfo;
}) {
  const { admin, cookieStore, userId, authSessionId, device } = params;
  const previousId = cookieStore.get(BROWSER_DEVICE_COOKIE)?.value ?? '';
  const knownBrowser = await isKnownBrowser(admin, cookieStore, userId);
  let pushIds: string[] = [];

  if (UUID_RE.test(previousId)) {
    const { data: subs } = await admin
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', userId)
      .eq('device_session_id', previousId)
      .eq('is_active', true);
    pushIds = (subs ?? []).map((s) => s.id as string);

    await admin
      .from('device_sessions')
      .update({ revoked_at: new Date().toISOString(), revoke_reason: 'replaced_same_browser' })
      .eq('id', previousId)
      .eq('user_id', userId)
      .neq('auth_session_id', authSessionId)
      .is('revoked_at', null);
  }

  const result = await admin.rpc('register_device_session', {
    p_user_id: userId,
    p_auth_session_id: authSessionId,
    p_device_label: device.deviceLabel,
    p_device_type: device.deviceType,
    p_browser_family: device.browserFamily,
    p_os_family: device.osFamily,
  });

  const newId = (result.data as { session_id?: string } | null)?.session_id;
  if (!result.error && newId) {
    rememberBrowserDevice(cookieStore, newId);
    if (pushIds.length > 0) {
      // Reminders this browser already allowed keep arriving after the new login.
      await admin
        .from('push_subscriptions')
        .update({ device_session_id: newId, is_active: true })
        .in('id', pushIds)
        .eq('user_id', userId);
    }
    if (!knownBrowser) await alertOwnerOfNewLogin(userId, newId);
  }
  return result;
}
