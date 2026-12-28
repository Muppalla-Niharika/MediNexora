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
 * MediNexora uses Supabase Storage exclusively in V1. Any alternative provider
 * would require explicit architecture approval and implementing this interface.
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
