'use client';

/**
 * Compresses camera photos (JPG/PNG/WebP) in the browser using Canvas before
 * upload, stretching Medinexora's storage pool by ~5-10x while preserving
 * prescription and report readability (max edge 1800px, quality ~0.82).
 *
 * PDFs pass through unchanged. HEIC files return a friendly error so iPhone
 * users know to share/export as JPEG or PDF.
 */
export async function prepareFileForUpload(file: File): Promise<{ file: File; compressed: boolean }> {
  const lowerName = file.name.toLowerCase();
  if (
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif')
  ) {
    throw new Error(
      'HEIC photos are not supported directly. On iPhone, please convert or save as JPEG/PDF (Settings → Camera → Formats → Most Compatible).',
    );
  }

  if (file.type === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return { file, compressed: false };
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Only PDF, JPG, JPEG, PNG, and WebP files are allowed.');
  }

  // Skip compression if already compact (< 450 KB)
  if (file.size <= 450 * 1024) {
    return { file, compressed: false };
  }

  const bitmap = await createImageBitmap(file);
  const maxEdge = 1800;
  let width = bitmap.width;
  let height = bitmap.height;

  if (width > maxEdge || height > maxEdge) {
    const scale = maxEdge / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return { file, compressed: false };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const targetType = file.type === 'image/png' && file.size < 1_500_000 ? 'image/png' : 'image/jpeg';
  const quality = targetType === 'image/jpeg' ? 0.82 : undefined;

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), targetType, quality),
  );

  if (!blob || blob.size >= file.size) {
    return { file, compressed: false };
  }

  const ext = targetType === 'image/png' ? '.png' : '.jpg';
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const compressedFile = new File([blob], `${baseName}${ext}`, {
    type: targetType,
    lastModified: Date.now(),
  });

  return { file: compressedFile, compressed: true };
}
