export const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PHOTO_DIMENSION = 512;

/**
 * Resizes a JPG or PNG file in the browser using an offscreen canvas to at most
 * 512x512 pixels (preserving aspect ratio). Drawing to canvas also strips EXIF
 * and location metadata. Enforces the 2 MB limit after resizing.
 */
export async function resizePhotoForUpload(file: File): Promise<File> {
  const isPng =
    file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  const isJpeg =
    file.type === 'image/jpeg' ||
    file.type === 'image/jpg' ||
    file.name.toLowerCase().endsWith('.jpg') ||
    file.name.toLowerCase().endsWith('.jpeg');

  if (!isPng && !isJpeg) {
    throw new Error('Please choose a JPG or PNG image.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('Invalid image dimensions.');
    }

    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is not supported in this browser.');
    }
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const outputMime = isPng ? 'image/png' : 'image/jpeg';
    const outputExt = isPng ? 'png' : 'jpg';

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, outputMime, isPng ? undefined : 0.9);
    });

    if (!blob) {
      throw new Error('Failed to process the selected image.');
    }

    if (blob.size > MAX_PHOTO_BYTES) {
      throw new Error('Resized photo still exceeds the 2 MB limit.');
    }

    return new File([blob], `photo.${outputExt}`, { type: outputMime });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
