export const STORAGE_QUOTAS = {
  IMAGE_MAX_BYTES: 5 * 1024 * 1024, // 5 MB (after client compression)
  PDF_MAX_BYTES: 10 * 1024 * 1024, // 10 MB max per PDF
  DEFAULT_ACCOUNT_QUOTA_BYTES: 50 * 1024 * 1024, // 50 MB shared pool per adult account
  USER_WARNING_RATIO: 0.8, // 80% warning banner (40 MB)
  GLOBAL_WARNING_BYTES: 800 * 1024 * 1024, // 800 MB
  GLOBAL_HARD_STOP_BYTES: 900 * 1024 * 1024, // 900 MB buffer below 1 GB free cap
  RECYCLE_BIN_DAYS: 30,
  MAX_ACTIVE_DEVICES: 2,
  IDLE_SESSION_DAYS: 30,
} as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDaysRemaining(purgeAfterIso: string | null): number {
  if (!purgeAfterIso) return STORAGE_QUOTAS.RECYCLE_BIN_DAYS;
  const diffMs = new Date(purgeAfterIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / 86_400_000));
}
