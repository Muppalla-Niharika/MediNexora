export interface SignedUploadResult {
  signedUrl: string;
  token?: string;
  headers?: Record<string, string>;
}

export interface StorageObjectMetadata {
  exists: boolean;
  sizeBytes?: number;
  contentType?: string;
}

/**
 * Provider-agnostic storage adapter interface.
 * Swap Supabase Storage for AWS S3 Mumbai, Backblaze B2, or Cloudflare R2
 * by implementing this interface and switching STORAGE_PROVIDER.
 */
export interface StorageProvider {
  readonly providerName: string;
  readonly defaultBucket: string;
  createSignedUploadUrl(bucket: string, key: string, contentType: string): Promise<SignedUploadResult>;
  createSignedReadUrl(
    bucket: string,
    key: string,
    expiresInSeconds: number,
    downloadFileName?: string,
  ): Promise<string>;
  headObject(bucket: string, key: string): Promise<StorageObjectMetadata>;
  deleteObject(bucket: string, key: string): Promise<void>;
  deleteObjects(bucket: string, keys: string[]): Promise<void>;
  uploadBuffer(bucket: string, key: string, body: Uint8Array, contentType: string): Promise<void>;
}
