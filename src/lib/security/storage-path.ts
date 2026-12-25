const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORAGE_EXT_RE = /\.(pdf|jpg|jpeg|png|webp)$/i;

/**
 * Strictly validates that a storage_key matches:
 *   <ownerUserId>/<patientProfileId>/<fileUuid>.(pdf|jpg|jpeg|png|webp)
 * Rejects path traversal (..), backslashes, double slashes, control chars,
 * or any prefix belonging to another user or profile.
 */
export function isValidStorageKeyForOwner(
  ownerUserId: string,
  patientProfileId: string,
  storageKey: string,
): boolean {
  if (!ownerUserId || !patientProfileId || !storageKey) return false;
  if (!UUID_RE.test(ownerUserId) || !UUID_RE.test(patientProfileId)) return false;
  if (
    storageKey.includes('..') ||
    storageKey.includes('\\') ||
    storageKey.includes('//') ||
    /[\u0000-\u001f\u007f]/.test(storageKey)
  ) {
    return false;
  }
  const parts = storageKey.split('/');
  if (parts.length !== 3) return false;
  const [ownerPart, profilePart, filePart] = parts;
  if (!ownerPart || !profilePart || !filePart) return false;
  if (ownerPart.toLowerCase() !== ownerUserId.toLowerCase()) return false;
  if (profilePart.toLowerCase() !== patientProfileId.toLowerCase()) return false;

  const dotIdx = filePart.lastIndexOf('.');
  if (dotIdx <= 0 || !STORAGE_EXT_RE.test(filePart)) return false;
  const fileUuid = filePart.slice(0, dotIdx);
  return UUID_RE.test(fileUuid);
}

export function assertValidStorageKeyForOwner(
  ownerUserId: string,
  patientProfileId: string,
  storageKey: string,
): void {
  if (!isValidStorageKeyForOwner(ownerUserId, patientProfileId, storageKey)) {
    throw new Error('Blocked invalid or cross-owner storage path.');
  }
}
