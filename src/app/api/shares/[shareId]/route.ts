import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ shareId: string }> },
) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;
  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const { shareId } = await context.params;
  const admin = createAdminClient();
  const { data: revoked, error } = await admin
    .from('share_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', shareId)
    .eq('owner_user_id', auth.userId)
    .select('id, patient_profile_id')
    .maybeSingle();

  if (error || !revoked) {
    return NextResponse.json({ error: error ? 'Could not revoke share link.' : 'Share link not found.' }, { status: error ? 500 : 404 });
  }

  try {
    await admin.from('share_access_events').insert({
      share_link_id: revoked.id,
      owner_user_id: auth.userId,
      patient_profile_id: revoked.patient_profile_id,
      event_type: 'revoked',
      viewer_hint: 'Revoked by account owner',
    });
  } catch {
    // non-blocking access log
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'share_link_revoked',
    entityType: 'share_link',
    entityId: shareId,
  });

  return NextResponse.json({ ok: true });
}
