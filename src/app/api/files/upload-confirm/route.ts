import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { detectMimeFromMagicBytes, validateFileSizeForMime } from '@/lib/security/file-validation';
import { assertValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const confirmSchema = z.object({
  fileId: z.string().uuid(),
});

/**
 * Confirms a direct-to-storage upload by verifying:
 *   1. Ownership + pending state
 *   2. Object actually exists in private storage
 *   3. Actual file magic bytes match allowed PDF/JPEG/PNG/WebP signatures
 * If validation fails, the uploaded blob and DB row are deleted immediately.
 */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = confirmSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid file reference.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: file } = await admin
      .from('medical_files')
      .select('id, owner_user_id, patient_profile_id, mime_type, size_bytes, storage_bucket, storage_key, upload_state')
      .eq('id', parsed.data.fileId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle();

    if (!file || file.upload_state !== 'pending') {
      return NextResponse.json({ error: 'Pending upload not found.' }, { status: 404 });
    }

    assertValidStorageKeyForOwner(auth.userId, file.patient_profile_id, file.storage_key);

    const storage = getStorageProvider();
    const meta = await storage.headObject(file.storage_bucket, file.storage_key);
    if (!meta.exists) {
      await admin.from('medical_files').delete().eq('id', file.id);
      return NextResponse.json({ error: 'Upload did not reach storage. Please try again.' }, { status: 400 });
    }

    // Fetch first 16 bytes via short-lived signed read URL to verify magic bytes
    const readUrl = await storage.createSignedReadUrl(file.storage_bucket, file.storage_key, 60);
    const probeRes = await fetch(readUrl, {
      headers: { Range: 'bytes=0-15' },
      cache: 'no-store',
    });

    if (!probeRes.ok) {
      await storage.deleteObject(file.storage_bucket, file.storage_key).catch(() => {});
      await admin.from('medical_files').delete().eq('id', file.id);
      return NextResponse.json({ error: 'Could not verify uploaded file integrity.' }, { status: 400 });
    }

    const firstBytes = new Uint8Array(await probeRes.arrayBuffer());
    const detectedMime = detectMimeFromMagicBytes(firstBytes);
    const actualSize = meta.sizeBytes ?? file.size_bytes;

    if (!detectedMime || detectedMime !== file.mime_type) {
      await storage.deleteObject(file.storage_bucket, file.storage_key).catch(() => {});
      await admin.from('medical_files').delete().eq('id', file.id);
      return NextResponse.json(
        { error: 'File contents do not match a valid PDF, JPEG, PNG, or WebP document and were rejected.' },
        { status: 400 },
      );
    }

    const sizeCheck = validateFileSizeForMime(detectedMime, actualSize);
    if (!sizeCheck.ok) {
      await storage.deleteObject(file.storage_bucket, file.storage_key).catch(() => {});
      await admin.from('medical_files').delete().eq('id', file.id);
      return NextResponse.json({ error: sizeCheck.error }, { status: 400 });
    }

    // Re-check pool quota when the uploaded blob is larger than the reserved estimate
    if (actualSize > file.size_bytes) {
      const extraBytes = actualSize - file.size_bytes;
      const { data: quotaCheck, error: qErr } = await admin.rpc('check_upload_quota', {
        p_user_id: auth.userId,
        p_incoming_bytes: extraBytes,
      });
      const qc = quotaCheck as { allowed?: boolean; reason?: string } | null;
      if (qErr || !qc?.allowed) {
        await storage.deleteObject(file.storage_bucket, file.storage_key).catch(() => {});
        await admin.from('medical_files').delete().eq('id', file.id);
        return NextResponse.json(
          {
            error:
              qc?.reason === 'global_quota_reached'
                ? 'Storage capacity is full. The uploaded file was rejected.'
                : 'This file exceeds your remaining 50 MB account storage pool and was rejected.',
          },
          { status: qErr ? 500 : 507 },
        );
      }
    }

    const { error: updErr } = await admin
      .from('medical_files')
      .update({
        upload_state: 'active',
        size_bytes: actualSize,
        uploaded_at: new Date().toISOString(),
      })
      .eq('id', file.id)
      .eq('owner_user_id', auth.userId);

    if (updErr) {
      return NextResponse.json({ error: 'Could not finalize upload.' }, { status: 500 });
    }

    await logAuditEvent({
      userId: auth.userId,
      eventType: 'file_uploaded',
      entityType: 'medical_file',
      entityId: file.id,
      metadata: { mime_type: detectedMime, size_bytes: actualSize },
    });

    return NextResponse.json({ ok: true, fileId: file.id, sizeBytes: actualSize });
  } catch {
    return NextResponse.json({ error: 'Could not confirm upload.' }, { status: 500 });
  }
}
