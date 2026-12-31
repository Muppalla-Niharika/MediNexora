import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { shareLinkSchema } from '@/lib/domain/validation';
import { generateOpaqueToken, hashSecret, hashToken } from '@/lib/security/crypto';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { logAuditEvent } from '@/lib/security/audit';

export async function GET(request: NextRequest) {
  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const profileId = request.nextUrl.searchParams.get('profileId') ?? auth.activeProfileId;
  const admin = createAdminClient();
  let query = admin
    .from('share_links')
    .select('id, label, file_ids, max_views, view_count, expires_at, revoked_at, created_at, pin_hash')
    .eq('owner_user_id', auth.userId)
    .order('created_at', { ascending: false });

  if (profileId) query = query.eq('patient_profile_id', profileId);

  const { data } = await query;
  const shares = (data ?? []).map((row) => ({
    id: row.id,
    label: row.label,
    fileCount: row.file_ids.length,
    hasPin: Boolean(row.pin_hash),
    maxViews: row.max_views,
    viewCount: row.view_count,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  }));

  return NextResponse.json({ ok: true, shares });
}

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const limitStatus = await checkRateLimit(`share-create:user:${hashToken(auth.userId).slice(0, 16)}`, 20, 3600);
    if (limitStatus === 'unavailable') {
      return NextResponse.json({ error: 'Sharing service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
    }
    if (limitStatus === 'limited') {
      return NextResponse.json({ error: 'Too many sharing links created. Please wait before creating another.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = shareLinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid share settings.' },
        { status: 400 },
      );
    }

    const profileId = (body?.patientProfileId as string | undefined) ?? auth.activeProfileId;
    if (!profileId) {
      return NextResponse.json({ error: 'Select a patient profile first.' }, { status: 400 });
    }

    const admin = createAdminClient();

    // Ensure ALL selected files belong to this exact user + profile and are active
    const { data: validFiles } = await admin
      .from('medical_files')
      .select('id')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('upload_state', 'active')
      .in('id', parsed.data.fileIds);

    if (!validFiles || validFiles.length !== parsed.data.fileIds.length) {
      return NextResponse.json(
        { error: 'One or more selected files cannot be shared.' },
        { status: 403 },
      );
    }

    const rawToken = generateOpaqueToken(24);
    const tokenHash = hashToken(rawToken);
    const pinHash = parsed.data.pin ? hashSecret(parsed.data.pin) : null;
    const expiresAt = new Date(Date.now() + parsed.data.expiresInHours * 3_600_000).toISOString();

    const { data: created, error } = await admin
      .from('share_links')
      .insert({
        owner_user_id: auth.userId,
        patient_profile_id: profileId,
        token_hash: tokenHash,
        label: parsed.data.label,
        file_ids: parsed.data.fileIds,
        pin_hash: pinHash,
        max_views: parsed.data.maxViews,
        expires_at: expiresAt,
      })
      .select('id, expires_at')
      .single();

    if (error || !created) {
      return NextResponse.json({ error: 'Could not create sharing link.' }, { status: 500 });
    }

    await logAuditEvent({
      userId: auth.userId,
      eventType: 'share_link_created',
      entityType: 'share_link',
      entityId: created.id,
      metadata: {
        file_count: parsed.data.fileIds.length,
        has_pin: Boolean(pinHash),
        expires_in_hours: parsed.data.expiresInHours,
      },
    });

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    return NextResponse.json({
      ok: true,
      shareId: created.id,
      shareUrl: `${appUrl}/share/${rawToken}`,
      expiresAt: created.expires_at,
    });
  } catch {
    return NextResponse.json({ error: 'Could not create sharing link.' }, { status: 500 });
  }
}
