import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { PENDING_SWAP_COOKIE } from '@/lib/security/device-session';
import { isKnownBrowser, rememberBrowserDevice } from '@/lib/security/browser-session';
import { alertOwnerOfNewLogin } from '@/lib/security/login-alert';
import { hashToken } from '@/lib/security/crypto';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';

// Families, hostels and clinics share one IP. The secret swap token has its own stricter limit.
const SWAP_IP_LIMIT = 60;

const swapBodySchema = z.object({
  revokeDeviceId: z.string().uuid('Select a valid device to disconnect.'),
});

/** GET: returns the currently active devices for a pending swap cookie */
export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(PENDING_SWAP_COOKIE)?.value;
  if (!rawToken) {
    return NextResponse.json({ error: 'Swap session expired. Please log in again.' }, { status: 401 });
  }

  const tokenHash = hashToken(rawToken);
  const ip = getClientIpFromHeaders(request.headers);
  const ipLimit = await checkRateLimit(`swap-device:ip:${ip}`, SWAP_IP_LIMIT, 900);
  if (ipLimit === 'unavailable') {
    return NextResponse.json({ error: 'Device switch service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
  if (ipLimit === 'limited') {
    return NextResponse.json({ error: 'Too many device-switch attempts. Please wait a few minutes.' }, { status: 429 });
  }
  const tokLimit = await checkRateLimit(`swap-device:tok:${tokenHash.slice(0, 16)}`, 10, 900);
  if (tokLimit === 'unavailable') {
    return NextResponse.json({ error: 'Device switch service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
  if (tokLimit === 'limited') {
    return NextResponse.json({ error: 'Too many device-switch attempts. Please wait a few minutes.' }, { status: 429 });
  }

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const { data: swap } = await admin
    .from('pending_device_swaps')
    .select('id, user_id, new_device_label, expires_at, consumed_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!swap || swap.consumed_at || swap.expires_at <= nowIso) {
    cookieStore.set(PENDING_SWAP_COOKIE, '', { maxAge: 0, path: '/' });
    return NextResponse.json({ error: 'Swap session expired. Please log in again.' }, { status: 401 });
  }

  const { data: devices } = await admin
    .from('device_sessions')
    .select('id, device_label, device_type, browser_family, os_family, last_active_at, created_at')
    .eq('user_id', swap.user_id)
    .is('revoked_at', null)
    .gt('expires_at', nowIso)
    .order('last_active_at', { ascending: false });

  return NextResponse.json({
    ok: true,
    newDeviceLabel: swap.new_device_label,
    devices: devices ?? [],
  });
}

/** POST: atomically revokes the chosen old device and activates the new device */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(PENDING_SWAP_COOKIE)?.value;
    if (!rawToken) {
      return NextResponse.json(
        { error: 'Your device-switch request expired. Please log in again.' },
        { status: 401 },
      );
    }

    const tokenHash = hashToken(rawToken);
    const ip = getClientIpFromHeaders(request.headers);
    const ipLimit = await checkRateLimit(`swap-device:ip:${ip}`, SWAP_IP_LIMIT, 900);
    if (ipLimit === 'unavailable') {
      return NextResponse.json({ error: 'Device switch service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
    }
    if (ipLimit === 'limited') {
      return NextResponse.json({ error: 'Too many device-switch attempts. Please wait a few minutes.' }, { status: 429 });
    }
    const tokLimit = await checkRateLimit(`swap-device:tok:${tokenHash.slice(0, 16)}`, 10, 900);
    if (tokLimit === 'unavailable') {
      return NextResponse.json({ error: 'Device switch service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
    }
    if (tokLimit === 'limited') {
      return NextResponse.json({ error: 'Too many device-switch attempts. Please wait a few minutes.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = swapBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid device selection.' },
        { status: 400 },
      );
    }

    const admin = createAdminClient();

    const { data: result, error } = await admin.rpc('swap_device_session', {
      p_token_hash: tokenHash,
      p_revoke_device_id: parsed.data.revokeDeviceId,
    });

    if (error || !result) {
      return NextResponse.json({ error: 'Could not switch devices right now.' }, { status: 500 });
    }

    const status = (result as { status: string }).status;
    if (status !== 'swapped') {
      return NextResponse.json(
        { error: 'The selected device could not be disconnected or your request expired.' },
        { status: 400 },
      );
    }

    const newSessionId = (result as { new_session_id?: string }).new_session_id;
    if (newSessionId) {
      const { data: newDevice } = await admin.from('device_sessions').select('user_id').eq('id', newSessionId).maybeSingle();
      const known = newDevice ? await isKnownBrowser(admin, cookieStore, newDevice.user_id) : true;
      rememberBrowserDevice(cookieStore, newSessionId);
      if (newDevice && !known) await alertOwnerOfNewLogin(newDevice.user_id, newSessionId);
    }

    // Clear the pending-swap cookie
    cookieStore.set(PENDING_SWAP_COOKIE, '', { maxAge: 0, path: '/' });

    // Verify if the new browser already has its Supabase cookie; if cookies were cleared,
    // ask user to sign in cleanly now that a slot is free.
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({
        ok: true,
        needsSignIn: true,
        redirectTo: '/login?swapped=1',
        message: 'Previous device disconnected. Please enter your password once more to sign in on this device.',
      });
    }

    const { data: account } = await admin
      .from('accounts')
      .select('onboarding_completed_at')
      .eq('user_id', user.id)
      .maybeSingle();

    return NextResponse.json({
      ok: true,
      needsSignIn: false,
      redirectTo: account?.onboarding_completed_at ? '/dashboard' : '/onboarding',
    });
  } catch {
    return NextResponse.json({ error: 'Unable to complete device switch.' }, { status: 500 });
  }
}
