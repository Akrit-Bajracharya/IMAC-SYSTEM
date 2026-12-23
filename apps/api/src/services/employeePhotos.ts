import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config.js';
import { detectAndVerifyFileSignature } from './attachments.js';

export const PHOTO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const PHOTOS_SUBDIR = 'photos';

export function buildEmployeePhotoUrl(
  userId: string,
  photoStoredName?: string | null,
  photoUpdatedAt?: Date | null
): string | null {
  if (!photoStoredName) return null;
  const version = photoUpdatedAt ? photoUpdatedAt.getTime() : 0;
  return `/api/employees/${encodeURIComponent(userId)}/photo?v=${version}`;
}

export type PhotoValidationResult =
  | { ok: true; mimeType: 'image/jpeg' | 'image/png'; ext: '.jpg' | '.png' }
  | { ok: false; message: string };

/**
 * Validates that the uploaded buffer is a real JPEG or PNG image by inspecting
 * its file content (magic bytes), ignoring client-supplied MIME types or extensions.
 */
export function validateEmployeePhotoBuffer(buffer: Buffer): PhotoValidationResult {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, message: 'Uploaded photo is empty' };
  }

  if (buffer.length > PHOTO_MAX_BYTES) {
    return { ok: false, message: 'Photo exceeds maximum size of 2 MB' };
  }

  const pngCheck = detectAndVerifyFileSignature(buffer, '.png');
  if (pngCheck.ok) {
    return { ok: true, mimeType: 'image/png', ext: '.png' };
  }

  const jpgCheck = detectAndVerifyFileSignature(buffer, '.jpg');
  if (jpgCheck.ok) {
    return { ok: true, mimeType: 'image/jpeg', ext: '.jpg' };
  }

  return { ok: false, message: 'Only valid JPG or PNG images are allowed' };
}

export function generatePhotoStoredName(ext: '.jpg' | '.png'): string {
  return `${PHOTOS_SUBDIR}/${randomUUID()}${ext}`;
}

export function resolveSafePhotoPath(storedName: string): string {
  const uploadRoot = path.resolve(config.uploadDir);
  const photosRoot = path.resolve(uploadRoot, PHOTOS_SUBDIR);
  const normalized = storedName.replace(/\\/g, '/');
  if (!normalized.startsWith(`${PHOTOS_SUBDIR}/`) || normalized.includes('..')) {
    throw new Error('Invalid photo path');
  }
  const resolved = path.resolve(uploadRoot, normalized);
  if (!resolved.startsWith(photosRoot + path.sep)) {
    throw new Error('Photo path escapes upload directory');
  }
  return resolved;
}

export async function writePhotoAtomically(
  storedName: string,
  buffer: Buffer
): Promise<string> {
  const targetPath = resolveSafePhotoPath(storedName);
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  await fs.promises.writeFile(tempPath, buffer);
  await fs.promises.rename(tempPath, targetPath);
  return targetPath;
}

export async function deletePhotoIfExists(
  storedName?: string | null
): Promise<void> {
  if (!storedName) return;
  try {
    const filePath = resolveSafePhotoPath(storedName);
    await fs.promises.unlink(filePath);
  } catch (err: any) {
    if (err?.code === 'ENOENT') return;
    throw err;
  }
}
