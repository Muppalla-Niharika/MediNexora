import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { hashToken, verifySecret } from '@/lib/security/crypto';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';
import { parseUserAgent } from '@/lib/security/device-session';

/**
 * Public click-through unlock endpoint for temporary medical share links.
 * Stage 1 Fixes:
 *   - F9: Per-link lockout after 5 failed PIN attempts + atomic view increment RPC
 *   - F1: Validates every file's storage_key before generating signed URLs
 *   - Origin check (CSRF defense)
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

    const ip = getClientIpFromHeaders(request.headers);
    const limitStatus = await checkRateLimit(`share:${ip}`, 20, 300);
    if (limitStatus === 'unavailable') {
      return NextResponse.json(
        { error: 'Sharing service is temporarily unavailable. Please try again shortly.' },
        { status: 503 },
      );
    }
    if (limitStatus === 'limited') {
      return NextResponse.json(
        { error: 'Too many attempts. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const { token } = await context.params;
    const body = await request.json().catch(() => ({}));
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : '';

    const admin = createAdminClient();
    const tokenHash = hashToken(token);
    const nowIso = new Date().toISOString();
    const uaInfo = parseUserAgent(request.headers.get('user-agent'));
    const viewerHint =
      uaInfo.browserFamily && uaInfo.osFamily
        ? `${uaInfo.browserFamily} on ${uaInfo.osFamily}`
        : uaInfo.deviceLabel || null;

    const recordAccessEvent = async (
      shareRow: { id: string; owner_user_id: string; patient_profile_id: string },
      eventType: 'viewed' | 'pin_failed' | 'locked' | 'expired_attempt',
    ) => {
      try {
        await admin.from('share_access_events').insert({
          share_link_id: shareRow.id,
          owner_user_id: shareRow.owner_user_id,
          patient_profile_id: shareRow.patient_profile_id,
          event_type: eventType,
          viewer_hint: viewerHint ? viewerHint.slice(0, 120) : null,
        });
      } catch {
        // non-blocking access log
      }
    };

    const { data: share } = await admin
      .from('share_links')
      .select(
        'id, owner_user_id, patient_profile_id, label, file_ids, pin_hash, max_views, view_count, expires_at, revoked_at, locked_at, failed_pin_attempts',
      )
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!share || share.revoked_at || share.expires_at <= nowIso) {
      if (share && !share.revoked_at && share.expires_at <= nowIso) {
        await recordAccessEvent(share, 'expired_attempt');
      }
      return NextResponse.json(
        { error: 'This sharing link is invalid, expired, or has been revoked.' },
        { status: 404 },
      );
    }

    if (share.locked_at) {
      return NextResponse.json(
        { error: 'This sharing link has been locked after too many incorrect PIN attempts. Ask the sender for a new link.' },
        { status: 423 },
      );
    }

    if (share.view_count >= share.max_views) {
      return NextResponse.json(
        { error: 'This sharing link has reached its maximum number of views.' },
        { status: 410 },
      );
    }

    if (share.pin_hash) {
      if (!pin) {
        return NextResponse.json({ ok: false, pinRequired: true, label: share.label }, { status: 401 });
      }

      // F9 fix: Reserve an attempt atomically BEFORE verifying the PIN so
      // simultaneous guesses can NEVER exceed 5!
      const { data: reserveRes, error: reserveErr } = await admin.rpc('reserve_share_pin_attempt', {
        p_share_id: share.id,
        p_max_attempts: 5,
      });
      const reservation = reserveRes as {
        allowed?: boolean;
        locked?: boolean;
        remaining_attempts?: number;
      } | null;

      if (reserveErr || !reservation?.allowed) {
        return NextResponse.json(
          {
            error: 'Too many incorrect PIN attempts. This link has been locked for security.',
            pinRequired: false,
          },
          { status: 423 },
        );
      }

      if (!verifySecret(pin, share.pin_hash)) {
        const locked = reservation.locked === true;
        const remaining = reservation.remaining_attempts ?? 0;

        await recordAccessEvent(share, locked ? 'locked' : 'pin_failed');
        await logAuditEvent({
          userId: share.owner_user_id,
          eventType: locked ? 'share_link_locked_pin' : 'share_link_pin_failed',
          entityType: 'share_link',
          entityId: share.id,
        });

        return NextResponse.json(
          {
            error: locked
              ? 'Too many incorrect PIN attempts. This link has been locked for security.'
              : `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before lock.`,
            pinRequired: !locked,
          },
          { status: locked ? 423 : 403 },
        );
      }

      // Verified correct PIN — reset the attempt counter!
      await admin.rpc('reset_share_pin_attempts', { p_share_id: share.id });
    }

    // Atomic view-count increment (prevents concurrent race bypassing max_views!)
    const { data: viewRes, error: viewErr } = await admin.rpc('record_share_view', {
      p_share_id: share.id,
    });
    const viewInfo = viewRes as { allowed?: boolean; view_count?: number; remaining_views?: number } | null;

    if (viewErr || !viewInfo?.allowed) {
      return NextResponse.json(
        { error: 'This sharing link has expired, been locked, or reached its maximum views.' },
        { status: 410 },
      );
    }

    const { data: files } = await admin
      .from('medical_files')
      .select('id, owner_user_id, patient_profile_id, display_name, mime_type, size_bytes, storage_bucket, storage_key')
      .eq('owner_user_id', share.owner_user_id)
      .eq('patient_profile_id', share.patient_profile_id)
      .eq('upload_state', 'active')
      .in('id', share.file_ids);

    const storage = getStorageProvider();
    const resolvedFiles = await Promise.all(
      (files ?? [])
        .filter((f) => isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key))
        .map(async (f) => ({
          id: f.id,
          displayName: f.display_name,
          mimeType: f.mime_type,
          sizeBytes: f.size_bytes,
          viewUrl: await storage.createSignedReadUrl(f.storage_bucket, f.storage_key, 180),
          downloadUrl: await storage.createSignedReadUrl(f.storage_bucket, f.storage_key, 180, f.display_name),
        })),
    );

    await recordAccessEvent(share, 'viewed');
    await logAuditEvent({
      userId: share.owner_user_id,
      eventType: 'share_link_viewed',
      entityType: 'share_link',
      entityId: share.id,
      metadata: { view_number: viewInfo.view_count ?? share.view_count + 1 },
    });

    return NextResponse.json({
      ok: true,
      label: share.label,
      expiresAt: share.expires_at,
      remainingViews: viewInfo.remaining_views ?? 0,
      files: resolvedFiles,
    });
  } catch {
    return NextResponse.json({ error: 'Unable to open shared documents.' }, { status: 500 });
  }
}
