import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import type { SignedUploadResult, StorageObjectMetadata, StorageProvider } from './types';

export class SupabaseStorageAdapter implements StorageProvider {
  readonly providerName = 'supabase';
  readonly defaultBucket: string;

  constructor(defaultBucket?: string) {
    this.defaultBucket = defaultBucket || process.env.STORAGE_BUCKET || 'medical-records';
  }

  async createSignedUploadUrl(
    bucket: string,
    key: string,
    contentType: string,
  ): Promise<SignedUploadResult> {
    void contentType;
    const admin = createAdminClient();
    const { data, error } = await admin.storage.from(bucket).createSignedUploadUrl(key, {
      upsert: false,
    });
    if (error || !data?.signedUrl) {
      throw new Error('Could not prepare secure upload URL.');
    }
    return { signedUrl: data.signedUrl, token: data.token };
  }

  async createSignedReadUrl(
    bucket: string,
    key: string,
    expiresInSeconds: number,
    downloadFileName?: string,
  ): Promise<string> {
    const admin = createAdminClient();
    const options = downloadFileName ? { download: downloadFileName } : undefined;
    const { data, error } = await admin.storage
      .from(bucket)
      .createSignedUrl(key, Math.min(Math.max(expiresInSeconds, 30), 300), options);
    if (error || !data?.signedUrl) {
      throw new Error('Could not generate temporary file access link.');
    }
    return data.signedUrl;
  }

  async headObject(bucket: string, key: string): Promise<StorageObjectMetadata> {
    const admin = createAdminClient();
    const parts = key.split('/');
    const fileName = parts.pop();
    const folderPath = parts.join('/');
    if (!fileName) return { exists: false };

    const { data, error } = await admin.storage.from(bucket).list(folderPath, {
      limit: 100,
      search: fileName,
    });
    if (error || !data) return { exists: false };
    const found = data.find((obj) => obj.name === fileName);
    if (!found) return { exists: false };

    const meta = (found.metadata ?? {}) as { size?: number; mimetype?: string };
    return {
      exists: true,
      sizeBytes: typeof meta.size === 'number' ? meta.size : undefined,
      contentType: typeof meta.mimetype === 'string' ? meta.mimetype : undefined,
    };
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    const admin = createAdminClient();
    const { error } = await admin.storage.from(bucket).remove([key]);
    if (error) {
      throw new Error('Could not remove stored medical file.');
    }
  }

  async deleteObjects(bucket: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const admin = createAdminClient();
    const { error } = await admin.storage.from(bucket).remove(keys);
    if (error) {
      throw new Error('Could not remove stored medical files.');
    }
  }

  async uploadBuffer(
    bucket: string,
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<void> {
    const admin = createAdminClient();
    const { error } = await admin.storage.from(bucket).upload(key, body, {
      contentType,
      upsert: false,
    });
    if (error) {
      throw new Error('Could not store uploaded file securely.');
    }
  }
}
