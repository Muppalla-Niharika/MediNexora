/**
 * G12 fix: Collision-safe ZIP entry naming.
 * Properly handles `a.pdf`, `a (2).pdf`, `a.pdf` -> `a.pdf`, `a (2).pdf`, `a (3).pdf`.
 * Case-insensitive uniqueness protects extraction on Windows/macOS.
 */
export function allocateUniqueZipEntryName(original: string, usedLower: Set<string>): string {
  const safeBase = (original || 'document').replace(/[\\/]/g, '_').trim() || 'document';
  if (!usedLower.has(safeBase.toLowerCase())) {
    usedLower.add(safeBase.toLowerCase());
    return safeBase;
  }

  const dotIdx = safeBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeBase.slice(0, dotIdx) : safeBase;
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx) : '';

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }
  const fallback = `${stem} (${Date.now()})${ext}`;
  usedLower.add(fallback.toLowerCase());
  return fallback;
}
