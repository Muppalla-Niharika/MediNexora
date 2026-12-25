import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { assertValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { logAuditEvent } from '@/lib/security/audit';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> },
) {
  try {
    const auth = await getActiveAuthContext();
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const { fileId } = await context.params;
    const download = request.nextUrl.searchParams.get('download') === '1';

    const admin = createAdminClient();
    const { data: file } = await admin
      .from('medical_files')
      .select('id, owner_user_id, patient_profile_id, display_name, mime_type, storage_bucket, storage_key, upload_state')
      .eq('id', fileId)
      .eq('owner_user_id', auth.userId)
      .in('upload_state', ['active', 'trashed'])
      .maybeSingle();

    if (!file) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 });
    }

    // F1 defense-in-depth: never sign a path outside this user+profile prefix
    assertValidStorageKeyForOwner(auth.userId, file.patient_profile_id, file.storage_key);

    const storage = getStorageProvider();
    const signedUrl = await storage.createSignedReadUrl(
      file.storage_bucket,
      file.storage_key,
      180,
      download ? file.display_name : undefined,
    );

    await logAuditEvent({
      userId: auth.userId,
      eventType: download ? 'file_downloaded' : 'file_previewed',
      entityType: 'medical_file',
      entityId: file.id,
    });

    return NextResponse.json({
      ok: true,
      url: signedUrl,
      mimeType: file.mime_type,
      displayName: file.display_name,
      expiresInSeconds: 180,
    });
  } catch {
    return NextResponse.json({ error: 'Could not generate secure file link.' }, { status: 500 });
  }
}
