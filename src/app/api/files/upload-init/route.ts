import { NextResponse, type NextRequest } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildStorageObjectKey, getStorageProvider } from '@/lib/storage';
import { assertValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';
import {
  ALLOWED_MIME_TO_EXT,
  sanitizeDisplayFileName,
  validateFileSizeForMime,
  type AllowedMimeType,
} from '@/lib/security/file-validation';

const initSchema = z.object({
  patientProfileId: z.string().uuid(),
  folderId: z.string().uuid(),
  fileName: z.string().min(1).max(200),
  mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().positive().max(10_485_760, 'This file is larger than the 10 MB limit.'),
  notes: z.string().max(2000).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const limitStatus = await checkRateLimit(`upload-init:user:${hashToken(auth.userId).slice(0, 16)}`, 60, 3600);
    if (limitStatus === 'unavailable') {
      return NextResponse.json({ error: 'Upload service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
    }
    if (limitStatus === 'limited') {
      return NextResponse.json({ error: 'Too many uploads started. Please wait before uploading more files.' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = initSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid file details.' },
        { status: 400 },
      );
    }

    const sizeCheck = validateFileSizeForMime(parsed.data.mimeType as AllowedMimeType, parsed.data.sizeBytes);
    if (!sizeCheck.ok) {
      return NextResponse.json({ error: sizeCheck.error }, { status: 400 });
    }

    const admin = createAdminClient();

    // Verify ownership of folder & profile
    const { data: folder } = await admin
      .from('folders')
      .select('id, owner_user_id, patient_profile_id, trashed_at')
      .eq('id', parsed.data.folderId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', parsed.data.patientProfileId)
      .maybeSingle();

    if (!folder || folder.trashed_at) {
      return NextResponse.json({ error: 'Target folder not found or is in the Recycle Bin.' }, { status: 404 });
    }

    // Check per-user (50 MB shared pool) & global (900 MB) quotas BEFORE signing URL
    const { data: quotaCheck, error: qErr } = await admin.rpc('check_upload_quota', {
      p_user_id: auth.userId,
      p_incoming_bytes: parsed.data.sizeBytes,
    });

    if (qErr || !quotaCheck) {
      return NextResponse.json({ error: 'Could not verify storage quota.' }, { status: 500 });
    }

    const qc = quotaCheck as { allowed: boolean; reason?: string };
    if (!qc.allowed) {
      const msg =
        qc.reason === 'global_quota_reached'
          ? 'MediNexora storage capacity is currently full. New uploads are temporarily paused to prevent unexpected charges.'
          : 'Your account’s 50 MB shared storage pool is full. Permanently delete unused files from your Recycle Bin to free up space.';
      return NextResponse.json({ error: msg }, { status: 507 });
    }

    const storage = getStorageProvider();
    const fileUuid = crypto.randomUUID();
    const ext = ALLOWED_MIME_TO_EXT[parsed.data.mimeType as AllowedMimeType];
    const storageKey = buildStorageObjectKey(auth.userId, parsed.data.patientProfileId, fileUuid, ext);
    assertValidStorageKeyForOwner(auth.userId, parsed.data.patientProfileId, storageKey);
    const cleanName = sanitizeDisplayFileName(parsed.data.fileName);

    // Reserve pending row first
    const { data: fileRow, error: insErr } = await admin
      .from('medical_files')
      .insert({
        id: fileUuid,
        owner_user_id: auth.userId,
        patient_profile_id: parsed.data.patientProfileId,
        folder_id: parsed.data.folderId,
        original_name: cleanName,
        display_name: cleanName,
        notes: parsed.data.notes?.trim() || null,
        mime_type: parsed.data.mimeType,
        size_bytes: parsed.data.sizeBytes,
        storage_provider: storage.providerName,
        storage_bucket: storage.defaultBucket,
        storage_key: storageKey,
        upload_state: 'pending',
      })
      .select('id, storage_key')
      .single();

    if (insErr || !fileRow) {
      return NextResponse.json({ error: 'Could not reserve file upload.' }, { status: 500 });
    }

    const signed = await storage.createSignedUploadUrl(
      storage.defaultBucket,
      storageKey,
      parsed.data.mimeType,
    );

    return NextResponse.json({
      ok: true,
      fileId: fileRow.id,
      signedUrl: signed.signedUrl,
      token: signed.token,
      storageKey,
    });
  } catch {
    return NextResponse.json({ error: 'Could not prepare upload.' }, { status: 500 });
  }
}
