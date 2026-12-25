export type AllowedMimeType = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_MIME_TO_EXT: Record<AllowedMimeType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB (after client compression)
export const PDF_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Verifies actual file magic bytes (header signature), never trusting the file
 * extension or browser-supplied Content-Type alone.
 * Automatically rejects SVG, HTML, JS, executables, and polyglot headers.
 */
export function detectMimeFromMagicBytes(bytes: Uint8Array): AllowedMimeType | null {
  if (bytes.length < 12) return null;

  // PDF: %PDF-
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateFileSizeForMime(mime: AllowedMimeType, sizeBytes: number): {
  ok: boolean;
  error?: string;
} {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: 'File appears to be empty.' };
  }
  if (mime === 'application/pdf' && sizeBytes > PDF_MAX_BYTES) {
    return { ok: false, error: 'PDF files must be 10 MB or smaller.' };
  }
  if (mime !== 'application/pdf' && sizeBytes > IMAGE_MAX_BYTES) {
    return { ok: false, error: 'Image files must be 5 MB or smaller after compression.' };
  }
  return { ok: true };
}

/** Strips path separators, control chars, and dangerous characters from display names */
export function sanitizeDisplayFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'document';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'medical-document').slice(0, 180);
}
