import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getStorageProvider } from '@/lib/storage';
import { sanitizeDisplayFileName } from '@/lib/security/file-validation';
import { assertValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

const patchSchema = z.object({
  action: z.enum(['update', 'trash', 'restore']),
  displayName: z.string().min(1).max(180).optional(),
  notes: z.string().max(2000).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> },
) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    const { fileId } = await context.params;
    const body = await request.json().catch(() => null);
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid file update request.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: file } = await admin
      .from('medical_files')
      .select('id, folder_id, upload_state')
      .eq('id', fileId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle();

    if (!file) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 });
    }

    if (parsed.data.action === 'trash') {
      const now = new Date();
      const purgeAfter = new Date(now.getTime() + 30 * 86_400_000).toISOString();
      const { error: trashErr } = await admin
        .from('medical_files')
        .update({
          upload_state: 'trashed',
          trashed_at: now.toISOString(),
          purge_after: purgeAfter,
          trashed_by_folder_id: null,
        })
        .eq('id', fileId)
        .eq('owner_user_id', auth.userId);
      if (trashErr) return NextResponse.json({ error: 'Could not move file to Recycle Bin.' }, { status: 500 });

      await logAuditEvent({ userId: auth.userId, eventType: 'file_trashed', entityType: 'medical_file', entityId: fileId });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.action === 'restore') {
      // If the file's parent folder (or grandparent) is also trashed, restore that path cleanly
      const { data: folder } = await admin
        .from('folders')
        .select('id, parent_folder_id, trashed_at')
        .eq('id', file.folder_id)
        .eq('owner_user_id', auth.userId)
        .maybeSingle();

      if (folder?.trashed_at) {
        if (folder.parent_folder_id) {
          const { error: pErr } = await admin
            .from('folders')
            .update({ trashed_at: null, purge_after: null, trashed_root_id: null })
            .eq('id', folder.parent_folder_id)
            .eq('owner_user_id', auth.userId);
          if (pErr) return NextResponse.json({ error: 'Could not restore parent folder.' }, { status: 500 });
        }
        const { error: fErr } = await admin
          .from('folders')
          .update({ trashed_at: null, purge_after: null, trashed_root_id: null })
          .eq('id', folder.id)
          .eq('owner_user_id', auth.userId);
        if (fErr) return NextResponse.json({ error: 'Could not restore containing folder.' }, { status: 500 });
      }

      const { error: restErr } = await admin
        .from('medical_files')
        .update({
          upload_state: 'active',
          trashed_at: null,
          purge_after: null,
          trashed_by_folder_id: null,
        })
        .eq('id', fileId)
        .eq('owner_user_id', auth.userId);
      if (restErr) return NextResponse.json({ error: 'Could not restore file.' }, { status: 500 });

      await logAuditEvent({ userId: auth.userId, eventType: 'file_restored', entityType: 'medical_file', entityId: fileId });
      return NextResponse.json({ ok: true });
    }

    const updates: Record<string, string | null> = {};
    if (parsed.data.displayName) {
      updates.display_name = sanitizeDisplayFileName(parsed.data.displayName);
    }
    if (parsed.data.notes !== undefined) {
      updates.notes = parsed.data.notes.trim() || null;
    }

    if (Object.keys(updates).length > 0) {
      const { error: updErr } = await admin
        .from('medical_files')
        .update(updates)
        .eq('id', fileId)
        .eq('owner_user_id', auth.userId);
      if (updErr) return NextResponse.json({ error: 'Could not update file details.' }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Could not update file.' }, { status: 500 });
  }
}

/**
 * Permanent manual deletion — deletes DB row FIRST (trigger `trg_medical_files_enqueue_storage_delete`
 * atomically queues the blob for cleanup), then attempts immediate storage removal and marks the
 * queue row succeeded. A failed DB delete leaves both row and blob intact; a failed immediate
 * blob delete remains safely queued for retry by `daily_recycle_purge`!
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> },
) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    const { fileId } = await context.params;
    const admin = createAdminClient();

    const { data: file } = await admin
      .from('medical_files')
      .select('id, owner_user_id, patient_profile_id, storage_bucket, storage_key')
      .eq('id', fileId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle();

    if (!file) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 });
    }

    // F1 defense-in-depth: never delete a storage key outside this user+profile prefix
    assertValidStorageKeyForOwner(auth.userId, file.patient_profile_id, file.storage_key);

    const { error: dbDelErr } = await admin
      .from('medical_files')
      .delete()
      .eq('id', fileId)
      .eq('owner_user_id', auth.userId);
    if (dbDelErr) {
      return NextResponse.json({ error: 'Could not permanently delete file. Nothing was removed.' }, { status: 500 });
    }

    let queuedForRetry = false;
    try {
      const storage = getStorageProvider();
      await storage.deleteObject(file.storage_bucket, file.storage_key);
      const { error: qErr } = await admin
        .from('storage_deletion_queue')
        .update({ status: 'succeeded', completed_at: new Date().toISOString(), last_error: null })
        .eq('bucket', file.storage_bucket)
        .eq('storage_key', file.storage_key);
      if (qErr) queuedForRetry = true;
    } catch {
      queuedForRetry = true;
    }

    await logAuditEvent({
      userId: auth.userId,
      eventType: 'file_permanently_deleted',
      entityType: 'medical_file',
      entityId: fileId,
      metadata: { queued_for_retry: queuedForRetry },
    });

    return NextResponse.json({ ok: true, queuedForRetry });
  } catch {
    return NextResponse.json({ error: 'Could not permanently delete file.' }, { status: 500 });
  }
}
