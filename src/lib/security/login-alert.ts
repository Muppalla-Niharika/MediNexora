import 'server-only';
import crypto from 'node:crypto';
import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { timingSafeEqualHex } from '@/lib/security/crypto';
import { isAllowedPushEndpoint } from '@/lib/security/push-validation';
import { escapeHtml, sendEmail } from '@/lib/email/send-email';

const LINK_LIFETIME_SECONDS = 7 * 86_400;
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function signature(deviceSessionId: string, expires: number): string | null {
  const pepper = process.env.TOMBSTONE_PEPPER;
  if (!pepper) return null;
  const key = crypto.createHmac('sha256', pepper).update('login-alert-link-v1').digest();
  return crypto.createHmac('sha256', key).update(`${deviceSessionId}|${expires}`).digest('hex');
}

/** A signed link that can only be used to answer for this one login. */
export function createLoginAlertToken(deviceSessionId: string, nowMs = Date.now()): string | null {
  const expires = Math.floor(nowMs / 1000) + LINK_LIFETIME_SECONDS;
  const sig = signature(deviceSessionId, expires);
  return sig ? `${deviceSessionId}.${expires}.${sig}` : null;
}

/** Returns the device session id, or null if the link was changed or has expired. */
export function readLoginAlertToken(token: string, nowMs = Date.now()): string | null {
  const [id, expiresRaw, sig, extra] = token.split('.');
  if (!id || !expiresRaw || !sig || extra !== undefined) return null;
  if (!UUID_RE.test(id) || !/^\d{1,12}$/.test(expiresRaw)) return null;
  const expires = Number(expiresRaw);
  const expected = signature(id, expires);
  if (!expected || !timingSafeEqualHex(sig, expected)) return null;
  return expires * 1000 > nowMs ? id : null;
}

function button(href: string, label: string, color: string) {
  return `<a href="${href}" style="display:inline-block;margin:6px 8px 6px 0;padding:13px 22px;border-radius:12px;background:${color};color:#ffffff;font-weight:600;text-decoration:none">${label}</a>`;
}

/**
 * Tells the owner that someone logged in on a new device: an email with yes/no buttons, a
 * notification inside MediNexora, and an alert on their other devices.
 * A failure here never stops the login.
 */
export async function alertOwnerOfNewLogin(userId: string, deviceSessionId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const [{ data: account }, { data: device }, { count: earlier }, { data: profile }] = await Promise.all([
      admin.from('accounts').select('email, timezone').eq('user_id', userId).maybeSingle(),
      admin.from('device_sessions').select('device_label, created_at').eq('id', deviceSessionId).eq('user_id', userId).maybeSingle(),
      admin.from('device_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('id', deviceSessionId),
      admin.from('patient_profiles').select('full_name').eq('owner_user_id', userId).eq('profile_type', 'self').maybeSingle(),
    ]);
    // The very first login of a new account is always the owner.
    if (!account?.email || !device || !earlier) return;

    const token = createLoginAlertToken(deviceSessionId);
    if (!token) return;
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    const path = `/login-alert/${token}`;
    const when = new Date(device.created_at).toLocaleString('en-IN', {
      timeZone: account.timezone || 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    const name = profile?.full_name?.trim().split(/\s+/)[0] || 'there';
    const title = 'New login to your account';
    const body = `${device.device_label}, ${when}. Was this you?`;

    await admin.from('in_app_notifications').insert({
      user_id: userId,
      category: 'system',
      title,
      body,
      action_url: path,
    });

    await Promise.all([
      sendEmail({
        to: account.email,
        subject: 'New login to MediNexora: was this you?',
        html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#102a43;font-size:16px;line-height:1.55"><h1 style="font-size:22px;margin:0 0 14px">Hi ${escapeHtml(name)}, was this you?</h1><p>Someone logged in to your MediNexora account.</p><p><strong>Device:</strong> ${escapeHtml(device.device_label)}<br><strong>Time:</strong> ${escapeHtml(when)}</p><p>${button(`${appUrl}${path}?answer=yes`, 'Yes, it’s me', '#0f766e')}${button(`${appUrl}${path}?answer=no`, 'No, it’s not me', '#b42318')}</p><p style="font-size:14px;color:#486581">If it was not you, press No. We will disconnect that device and help you change your password.</p></div>`,
        text: `Hi ${name}, was this you?\n\nSomeone logged in to your MediNexora account.\nDevice: ${device.device_label}\nTime: ${when}\n\nYes, it's me: ${appUrl}${path}?answer=yes\nNo, it's not me: ${appUrl}${path}?answer=no`,
      }),
      pushToOtherDevices(admin, userId, deviceSessionId, { title, body, tag: `login-${deviceSessionId}`, url: path }),
    ]);
  } catch {
    console.error('[MediNexora] New-login alert could not be completed.');
  }
}

async function pushToOtherDevices(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  newDeviceSessionId: string,
  payload: { title: string; body: string; tag: string; url: string },
) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return;
  const { data: devices } = await admin
    .from('device_sessions')
    .select('id')
    .eq('user_id', userId)
    .neq('id', newDeviceSessionId)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString());
  const ids = (devices ?? []).map((d) => d.id as string);
  if (ids.length === 0) return;
  const { data: subs } = await admin
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('user_id', userId)
    .eq('is_active', true)
    .in('device_session_id', ids);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:support@medinexora.xyz', publicKey, privateKey);
  await Promise.allSettled(
    (subs ?? [])
      .filter((s) => isAllowedPushEndpoint(s.endpoint))
      .map((s) =>
        webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 86_400, urgency: 'high', timeout: 4000 },
        ),
      ),
  );
}
