const RECYCLE_BIN_DAYS = 30;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDaysRemaining(purgeAfterIso: string | null): number {
  if (!purgeAfterIso) return RECYCLE_BIN_DAYS;
  const diffMs = new Date(purgeAfterIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / 86_400_000));
}
