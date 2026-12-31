'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { folderSchema } from '@/lib/domain/validation';
import { getStorageProvider } from '@/lib/storage';
import { isValidStorageKeyForOwner } from '@/lib/security/storage-path';
import { logAuditEvent } from '@/lib/security/audit';

export async function createFolderAction(profileId: string, raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = folderSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid folder name.' };

  const admin = createAdminClient();
  const { data: prof } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();
  if (!prof) return { error: 'Patient profile not found.' };

  const { error } = await admin.from('folders').insert({
    owner_user_id: auth.userId,
    patient_profile_id: profileId,
    parent_folder_id: parsed.data.parentFolderId ?? null,
    name: parsed.data.name,
    hospital_name: parsed.data.hospitalName || null,
    visit_date: parsed.data.visitDate || null,
    notes: parsed.data.notes || null,
  });

  if (error) {
    if (/depth|2 levels/i.test(error.message)) {
      return { error: 'Folders support up to 2 levels: Health Issue → Hospital/Visit.' };
    }
    return { error: 'Could not create folder.' };
  }

  revalidatePath('/folders');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function updateFolderAction(folderId: string, raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = folderSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid folder details.' };

  const admin = createAdminClient();
  const { error } = await admin
    .from('folders')
    .update({
      name: parsed.data.name,
      hospital_name: parsed.data.hospitalName || null,
      visit_date: parsed.data.visitDate || null,
      notes: parsed.data.notes || null,
    })
    .eq('id', folderId)
    .eq('owner_user_id', auth.userId);

  if (error) return { error: 'Could not update folder.' };

  revalidatePath('/folders');
  revalidatePath(`/folders/${folderId}`);
  return { ok: true };
}

export async function trashFolderAction(folderId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data: root } = await admin
    .from('folders')
    .select('id, owner_user_id')
    .eq('id', folderId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();

  if (!root) return { error: 'Folder not found.' };

  const now = new Date();
  const purgeAfter = new Date(now.getTime() + 30 * 86_400_000).toISOString();

  // Gather subfolders (max 2 levels -> only direct children)
  const { data: children } = await admin
    .from('folders')
    .select('id')
    .eq('parent_folder_id', folderId)
    .eq('owner_user_id', auth.userId);

  const allFolderIds = [folderId, ...(children ?? []).map((c) => c.id)];

  const { error: fTrashErr } = await admin
    .from('folders')
    .update({ trashed_at: now.toISOString(), purge_after: purgeAfter, trashed_root_id: folderId })
    .in('id', allFolderIds)
    .eq('owner_user_id', auth.userId)
    .is('trashed_at', null);
  if (fTrashErr) return { error: 'Could not move folder to Recycle Bin.' };

  const { error: mTrashErr } = await admin
    .from('medical_files')
    .update({
      upload_state: 'trashed',
      trashed_at: now.toISOString(),
      purge_after: purgeAfter,
      trashed_by_folder_id: folderId,
    })
    .in('folder_id', allFolderIds)
    .eq('owner_user_id', auth.userId)
    .eq('upload_state', 'active');
  if (mTrashErr) {
    return { error: 'Folder moved to Recycle Bin, but some files could not be updated. Please retry.' };
  }

  await logAuditEvent({ userId: auth.userId, eventType: 'folder_trashed', entityType: 'folder', entityId: folderId });

  revalidatePath('/folders');
  revalidatePath('/recycle-bin');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function restoreFolderAction(folderId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data: folder } = await admin
    .from('folders')
    .select('id, parent_folder_id')
    .eq('id', folderId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();

  if (!folder) return { error: 'Folder not found.' };

  // Ensure parent is restored if restoring a level-2 Hospital/Visit subfolder
  if (folder.parent_folder_id) {
    const { error: parentErr } = await admin
      .from('folders')
      .update({ trashed_at: null, purge_after: null, trashed_root_id: null })
      .eq('id', folder.parent_folder_id)
      .eq('owner_user_id', auth.userId);
    if (parentErr) return { error: 'Could not restore parent folder.' };

    // The parent comes back too, so bring back the files that were deleted with it.
    const { error: parentFilesErr } = await admin
      .from('medical_files')
      .update({ upload_state: 'active', trashed_at: null, purge_after: null, trashed_by_folder_id: null })
      .in('folder_id', [folder.parent_folder_id, folderId])
      .eq('owner_user_id', auth.userId)
      .eq('trashed_by_folder_id', folder.parent_folder_id);
    if (parentFilesErr) return { error: 'Folder restored, but some files could not be restored. Please retry.' };
  }

  const { data: children, error: childErr } = await admin
    .from('folders')
    .select('id')
    .eq('parent_folder_id', folderId)
    .eq('owner_user_id', auth.userId)
    .eq('trashed_root_id', folderId);
  if (childErr) return { error: 'Could not read subfolders to restore.' };

  const allFolderIds = [folderId, ...(children ?? []).map((c) => c.id)];

  const { error: fRestErr } = await admin
    .from('folders')
    .update({ trashed_at: null, purge_after: null, trashed_root_id: null })
    .in('id', allFolderIds)
    .eq('owner_user_id', auth.userId);
  if (fRestErr) return { error: 'Could not restore folder from Recycle Bin.' };

  const { error: mRestErr } = await admin
    .from('medical_files')
    .update({
      upload_state: 'active',
      trashed_at: null,
      purge_after: null,
      trashed_by_folder_id: null,
    })
    .in('folder_id', allFolderIds)
    .eq('owner_user_id', auth.userId)
    .eq('trashed_by_folder_id', folderId);
  if (mRestErr) return { error: 'Folder restored, but some files could not be restored. Please retry.' };

  revalidatePath('/folders');
  revalidatePath('/recycle-bin');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function permanentlyDeleteFolderAction(folderId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data: children } = await admin
    .from('folders')
    .select('id')
    .eq('parent_folder_id', folderId)
    .eq('owner_user_id', auth.userId);

  const allFolderIds = [folderId, ...(children ?? []).map((c) => c.id)];

  // N10 fix: Paginate ALL medical_files in folder + subfolders and delete blobs FIRST!
  const files: Array<{
    id: string;
    owner_user_id: string;
    patient_profile_id: string;
    storage_bucket: string;
    storage_key: string;
  }> = [];
  const PAGE_SIZE = 500;
  let from = 0;
  while (true) {
    const { data: batch, error: listErr } = await admin
      .from('medical_files')
      .select('id, owner_user_id, patient_profile_id, storage_bucket, storage_key')
      .in('folder_id', allFolderIds)
      .eq('owner_user_id', auth.userId)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (listErr) {
      return { error: 'Could not read folder contents before permanent deletion. Nothing was removed.' };
    }
    const rows = batch ?? [];
    files.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
    if (from > 100_000) {
      return { error: 'Folder contains too many file pages to verify safely. Nothing was removed.' };
    }
  }

  const storage = getStorageProvider();
  const byBucket = new Map<string, string[]>();
  const invalidKeys: string[] = [];

  for (const f of files ?? []) {
    if (!isValidStorageKeyForOwner(f.owner_user_id, f.patient_profile_id, f.storage_key)) {
      invalidKeys.push(f.id);
      continue;
    }
    const arr = byBucket.get(f.storage_bucket) ?? [];
    arr.push(f.storage_key);
    byBucket.set(f.storage_bucket, arr);
  }

  const failedBuckets: string[] = [];
  for (const [bucket, keys] of byBucket.entries()) {
    try {
      await storage.deleteObjects(bucket, keys);
    } catch {
      failedBuckets.push(bucket);
    }
  }

  // If any storage deletion failed, DO NOT cascade-delete folder/file DB rows (prevents silent orphans!)
  if (failedBuckets.length > 0) {
    await logAuditEvent({
      userId: auth.userId,
      eventType: 'folder_delete_storage_failed',
      entityType: 'folder',
      entityId: folderId,
      metadata: { failed_bucket_count: failedBuckets.length },
    });
    return {
      error:
        'Some stored files could not be removed from storage. The folder and its records were preserved so no files become orphaned. Please retry.',
    };
  }

  const { error: dbDelErr } = await admin
    .from('folders')
    .delete()
    .eq('id', folderId)
    .eq('owner_user_id', auth.userId);

  if (dbDelErr) {
    return { error: 'Stored files were cleared, but the folder record could not be removed. Please retry.' };
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'folder_permanently_deleted',
    entityType: 'folder',
    entityId: folderId,
    metadata: { skipped_invalid_keys: invalidKeys.length },
  });

  revalidatePath('/folders');
  revalidatePath('/recycle-bin');
  revalidatePath('/dashboard');
  return { ok: true };
}
