import { notFound } from 'next/navigation';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FolderDetailClient } from '@/components/features/FolderDetailClient';

export const dynamic = 'force-dynamic';

export default async function FolderDetailPage({
  params,
}: {
  params: Promise<{ folderId: string }>;
}) {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const { folderId } = await params;
  const admin = createAdminClient();

  const { data: folder } = await admin
    .from('folders')
    .select('id, owner_user_id, patient_profile_id, parent_folder_id, depth, name, hospital_name, visit_date, notes, trashed_at')
    .eq('id', folderId)
    .eq('owner_user_id', auth.userId)
    .is('trashed_at', null)
    .maybeSingle();

  if (!folder) notFound();

  const [{ data: profile }, { data: parent }, { data: subfolders }, { data: files }] =
    await Promise.all([
      admin.from('patient_profiles').select('id, full_name').eq('id', folder.patient_profile_id).single(),
      folder.parent_folder_id
        ? admin.from('folders').select('id, name').eq('id', folder.parent_folder_id).maybeSingle()
        : Promise.resolve({ data: null }),
      admin
        .from('folders')
        .select('id, name, hospital_name, visit_date, notes')
        .eq('parent_folder_id', folder.id)
        .eq('owner_user_id', auth.userId)
        .is('trashed_at', null)
        .order('visit_date', { ascending: false, nullsFirst: false }),
      admin
        .from('medical_files')
        .select('id, display_name, mime_type, size_bytes, notes, uploaded_at, created_at')
        .eq('folder_id', folder.id)
        .eq('owner_user_id', auth.userId)
        .eq('upload_state', 'active')
        .order('created_at', { ascending: false }),
    ]);

  const subIds = (subfolders ?? []).map((s) => s.id);
  const { data: subFiles } = subIds.length
    ? await admin
        .from('medical_files')
        .select('folder_id')
        .in('folder_id', subIds)
        .eq('upload_state', 'active')
    : { data: [] };

  const countMap = new Map<string, number>();
  for (const sf of subFiles ?? []) {
    countMap.set(sf.folder_id, (countMap.get(sf.folder_id) ?? 0) + 1);
  }

  return (
    <FolderDetailClient
      profileId={folder.patient_profile_id}
      profileName={profile?.full_name ?? 'Patient'}
      folder={folder}
      parentFolder={parent}
      subfolders={(subfolders ?? []).map((s) => ({ ...s, fileCount: countMap.get(s.id) ?? 0 }))}
      files={files ?? []}
      timeZone={auth.timezone}
    />
  );
}
