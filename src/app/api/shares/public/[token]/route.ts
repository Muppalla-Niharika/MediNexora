import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { hashToken, verifySecret } from '@/lib/security/crypto';
import { consumeRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { logAuditEvent } from '@/lib/security/audit';

/**
 * Public click-through unlock endpoint for temporary medical share links.
 * Uses POST (never GET!) so WhatsApp/Gmail link-preview crawlers cannot
 * accidentally consume view limits or expose document URLs!
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const ip = getClientIpFromHeaders(request.headers);
    const allowed = await consumeRateLimit(`share:${ip}`, 20, 300);
    if (!allowed) {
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

    const { data: share } = await admin
      .from('share_links')
      .select('id, owner_user_id, label, file_ids, pin_hash, max_views, view_count, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!share || share.revoked_at || share.expires_at <= nowIso) {
      return NextResponse.json(
        { error: 'This sharing link is invalid, expired, or has been revoked.' },
        { status: 404 },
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
      if (!verifySecret(pin, share.pin_hash)) {
        return NextResponse.json(
          { error: 'Incorrect PIN. Please try again.', pinRequired: true },
          { status: 403 },
        );
      }
    }

    // Increment view count
    await admin
      .from('share_links')
      .update({ view_count: share.view_count + 1 })
      .eq('id', share.id);

    const { data: files } = await admin
      .from('medical_files')
      .select('id, display_name, mime_type, size_bytes, storage_bucket, storage_key')
      .eq('owner_user_id', share.owner_user_id)
      .eq('upload_state', 'active')
      .in('id', share.file_ids);

    const storage = getStorageProvider();
    const resolvedFiles = await Promise.all(
      (files ?? []).map(async (f) => ({
        id: f.id,
        displayName: f.display_name,
        mimeType: f.mime_type,
        sizeBytes: f.size_bytes,
        viewUrl: await storage.createSignedReadUrl(f.storage_bucket, f.storage_key, 180),
        downloadUrl: await storage.createSignedReadUrl(f.storage_bucket, f.storage_key, 180, f.display_name),
      })),
    );

    await logAuditEvent({
      userId: share.owner_user_id,
      eventType: 'share_link_viewed',
      entityType: 'share_link',
      entityId: share.id,
      metadata: { view_number: share.view_count + 1 },
    });

    return NextResponse.json({
      ok: true,
      label: share.label,
      expiresAt: share.expires_at,
      remainingViews: Math.max(0, share.max_views - (share.view_count + 1)),
      files: resolvedFiles,
    });
  } catch {
    return NextResponse.json({ error: 'Unable to open shared documents.' }, { status: 500 });
  }
}
