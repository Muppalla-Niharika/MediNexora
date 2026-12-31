import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { RecycleBinClient } from '@/components/features/RecycleBinClient';

export const dynamic = 'force-dynamic';

export default async function RecycleBinPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: account }, { data: folders }, { data: files }] = await Promise.all([
    admin.from('accounts').select('storage_used_bytes, storage_quota_bytes').eq('user_id', auth.userId).single(),
    admin
      .from('folders')
      .select('id, name, purge_after, trashed_at, trashed_root_id')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .not('trashed_at', 'is', null)
      .order('trashed_at', { ascending: false }),
    admin
      .from('medical_files')
      .select('id, display_name, size_bytes, mime_type, purge_after, trashed_at')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('upload_state', 'trashed')
      .order('trashed_at', { ascending: false }),
  ]);

  // Subfolders deleted along with their folder are restored with it, so list only the folder.
  const trashedIds = new Set((folders ?? []).map((f) => f.id));
  const topLevelFolders = (folders ?? []).filter(
    (f) => !f.trashed_root_id || f.trashed_root_id === f.id || !trashedIds.has(f.trashed_root_id),
  );

  return (
    <RecycleBinClient
      folders={topLevelFolders}
      files={files ?? []}
      usedBytes={account?.storage_used_bytes ?? 0}
      quotaBytes={account?.storage_quota_bytes ?? 52_428_800}
    />
  );
}
