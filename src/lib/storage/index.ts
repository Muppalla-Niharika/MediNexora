import 'server-only';
import { SupabaseStorageAdapter } from './supabase-storage';
import type { StorageProvider } from './types';

let cachedProvider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (cachedProvider) return cachedProvider;

  const selected = (process.env.STORAGE_PROVIDER ?? 'supabase').toLowerCase();
  switch (selected) {
    case 'supabase':
      cachedProvider = new SupabaseStorageAdapter(process.env.STORAGE_BUCKET);
      return cachedProvider;
    default:
      throw new Error(`Unsupported STORAGE_PROVIDER: ${selected}`);
  }
}

export function buildStorageObjectKey(
  ownerUserId: string,
  patientProfileId: string,
  fileUuid: string,
  extension: string,
): string {
  const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `${ownerUserId}/${patientProfileId}/${fileUuid}.${safeExt}`;
}
