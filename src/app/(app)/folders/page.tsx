import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FoldersClient } from '@/components/features/FoldersClient';

export const dynamic = 'force-dynamic';

export default async function FoldersPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: profile }, { data: allFolders }, { data: allFiles }] = await Promise.all([
    admin.from('patient_profiles').select('id, full_name').eq('id', profileId).maybeSingle(),
    admin
      .from('folders')
      .select('id, parent_folder_id, depth, name, notes, created_at')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .is('trashed_at', null)
      .order('name', { ascending: true }),
    admin
      .from('medical_files')
      .select('id, folder_id, display_name, notes')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('upload_state', 'active'),
  ]);

  const foldersArr = allFolders ?? [];
  const filesArr = allFiles ?? [];
  const folderNameMap = new Map(foldersArr.map((f) => [f.id, f.name]));

  const rootFolders = foldersArr
    .filter((f) => f.depth === 1)
    .map((f) => {
      const childIds = foldersArr.filter((c) => c.parent_folder_id === f.id).map((c) => c.id);
      const idSet = new Set([f.id, ...childIds]);
      return {
        id: f.id,
        name: f.name,
        notes: f.notes,
        created_at: f.created_at,
        subfolderCount: childIds.length,
        fileCount: filesArr.filter((fl) => idSet.has(fl.folder_id)).length,
      };
    });

  const searchableFiles = filesArr.map((fl) => ({
    id: fl.id,
    folder_id: fl.folder_id,
    display_name: fl.display_name,
    notes: fl.notes,
    folder_name: folderNameMap.get(fl.folder_id) ?? 'Folder',
  }));

  return (
    <FoldersClient
      profileId={profileId}
      profileName={profile?.full_name ?? 'Patient'}
      folders={rootFolders}
      searchableFiles={searchableFiles}
    />
  );
}
