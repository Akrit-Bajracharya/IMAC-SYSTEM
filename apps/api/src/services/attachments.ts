import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  ATTACHMENT_MAX_CONCURRENT_UPLOADS,
  ATTACHMENT_MAX_PER_ENTITY_CEILING,
  ATTACHMENT_MAX_SIZE_CEILING_MB,
  ATTACHMENT_SETTING_DEFAULTS,
  type AttachmentEntityType,
} from '@imac/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { logger } from '../logger.js';
import { getSetting } from './settings.js';

export const ATTACHMENT_SETTING_KEYS = {
  MAX_FILE_SIZE_MB: 'attachments.maxFileSizeMb',
  MAX_PER_ENTITY: 'attachments.maxPerEntity',
} as const;

export interface AttachmentPolicies {
  maxFileSizeMb: number;
  maxPerEntity: number;
}

export const DEFAULT_ATTACHMENT_POLICY: Readonly<AttachmentPolicies> = {
  maxFileSizeMb: ATTACHMENT_SETTING_DEFAULTS.maxFileSizeMb,
  maxPerEntity: ATTACHMENT_SETTING_DEFAULTS.maxPerEntity,
};

export const MAX_ZIP_ENTRIES = 200;
export const MAX_FILENAME_LENGTH = 180;

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'com', 'scr', 'pif', 'ps1', 'psm1', 'sh', 'bash', 'zsh',
  'msi', 'msp', 'dll', 'sys', 'drv', 'ocx', 'cpl', 'js', 'mjs', 'cjs', 'ts',
  'vbs', 'vbe', 'wsf', 'wsh', 'hta', 'jar', 'war', 'ear', 'class', 'php', 'phtml',
  'py', 'pyc', 'rb', 'pl', 'cgi', 'asp', 'aspx', 'jsp', 'svg', 'svgz', 'html',
  'htm', 'xhtml', 'mht', 'mhtml', 'xml', 'xsl', 'xslt', 'swf', 'lnk', 'url',
  'iso', 'img', 'dmg', 'pkg', 'deb', 'rpm', 'app', 'zip', 'tar', 'gz', 'bz2',
  'xz', '7z', 'rar',
]);

const KNOWN_DOUBLE_EXT_TOKENS = new Set([
  ...BLOCKED_EXTENSIONS,
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'rtf', 'odt',
]);

export function parseAttachmentIntSetting(
  raw: string | null | undefined,
  minVal: number,
  maxVal: number
): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Setting value must be an integer string' };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: `Value must be a whole number between ${minVal} and ${maxVal}`,
    };
  }
  const num = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(num) || num < minVal || num > maxVal) {
    return {
      ok: false,
      message: `Value must be a whole number between ${minVal} and ${maxVal}`,
    };
  }
  return { ok: true, value: num };
}

export async function getAttachmentPolicies(): Promise<AttachmentPolicies> {
  const [rawSize, rawPerEntity] = await Promise.all([
    getSetting(
      ATTACHMENT_SETTING_KEYS.MAX_FILE_SIZE_MB,
      String(DEFAULT_ATTACHMENT_POLICY.maxFileSizeMb)
    ),
    getSetting(
      ATTACHMENT_SETTING_KEYS.MAX_PER_ENTITY,
      String(DEFAULT_ATTACHMENT_POLICY.maxPerEntity)
    ),
  ]);

  const parsedSize = parseAttachmentIntSetting(rawSize, 1, ATTACHMENT_MAX_SIZE_CEILING_MB);
  const parsedPerEntity = parseAttachmentIntSetting(
    rawPerEntity,
    1,
    ATTACHMENT_MAX_PER_ENTITY_CEILING
  );

  return {
    maxFileSizeMb: parsedSize.ok ? parsedSize.value : DEFAULT_ATTACHMENT_POLICY.maxFileSizeMb,
    maxPerEntity: parsedPerEntity.ok
      ? parsedPerEntity.value
      : DEFAULT_ATTACHMENT_POLICY.maxPerEntity,
  };
}

export function validateAttachmentSettingUpdate(
  key: string,
  value: string
): { ok: true } | { ok: false; message: string } {
  if (key === ATTACHMENT_SETTING_KEYS.MAX_FILE_SIZE_MB) {
    const res = parseAttachmentIntSetting(value, 1, ATTACHMENT_MAX_SIZE_CEILING_MB);
    return res.ok ? { ok: true } : { ok: false, message: res.message };
  }
  if (key === ATTACHMENT_SETTING_KEYS.MAX_PER_ENTITY) {
    const res = parseAttachmentIntSetting(value, 1, ATTACHMENT_MAX_PER_ENTITY_CEILING);
    return res.ok ? { ok: true } : { ok: false, message: res.message };
  }
  return {
    ok: false,
    message: `Unsupported attachments setting key: ${key}`,
  };
}

// ── Global concurrent upload cap (Amendment 2) ────────────────────────────────

let activeUploadCount = 0;

export function getActiveUploadCount(): number {
  return activeUploadCount;
}

export function tryAcquireUploadSlot(): (() => void) | null {
  if (activeUploadCount >= ATTACHMENT_MAX_CONCURRENT_UPLOADS) {
    return null;
  }
  activeUploadCount += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      activeUploadCount = Math.max(0, activeUploadCount - 1);
    }
  };
}

// ── Filename sanitization & validation ────────────────────────────────────────

export function sanitizeDisplayFilename(rawName: string): string {
  const leaf = rawName.split(/[\\/]/).pop() ?? '';
  const cleaned = leaf
    // Strip ASCII control characters, bidi override characters, and path-unsafe characters
    .replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '');

  if (cleaned.length <= MAX_FILENAME_LENGTH) {
    return cleaned;
  }

  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && cleaned.length - lastDot <= 10) {
    const ext = cleaned.slice(lastDot);
    const stem = cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length).trim();
    return `${stem || 'file'}${ext}`;
  }
  return cleaned.slice(0, MAX_FILENAME_LENGTH).trim();
}

export function validateAttachmentFilename(
  rawName: string
):
  | { ok: true; displayName: string; ext: '.pdf' | '.png' | '.jpg' | '.jpeg' | '.webp' | '.docx' | '.xlsx' | '.pptx' }
  | { ok: false; error: string; message: string } {
  const displayName = sanitizeDisplayFilename(rawName);
  if (!displayName || displayName === '.' || displayName === '..') {
    return {
      ok: false,
      error: 'invalid_filename',
      message: 'File name is invalid',
    };
  }

  const parts = displayName.split('.');
  if (parts.length < 2) {
    return {
      ok: false,
      error: 'invalid_filename',
      message: 'File must have a permitted file extension',
    };
  }

  const rawExt = parts[parts.length - 1]!.toLowerCase();
  const extWithDot = `.${rawExt}`;

  // Explicit reject on HTML / SVG / executable extensions
  if (BLOCKED_EXTENSIONS.has(rawExt)) {
    return {
      ok: false,
      error: 'invalid_file_type',
      message: 'Executable, archive, SVG, and HTML file types are not permitted',
    };
  }

  const allowedExtSet = new Set([
    '.pdf',
    '.png',
    '.jpg',
    '.jpeg',
    '.webp',
    '.docx',
    '.xlsx',
    '.pptx',
  ]);
  if (!allowedExtSet.has(extWithDot)) {
    return {
      ok: false,
      error: 'invalid_file_type',
      message: 'File type is not on the permitted attachment allow-list',
    };
  }

  // Reject double extensions (e.g. report.pdf.exe, photo.png.pdf, shell.php.jpg, or any prior blocked extension token)
  const precedingParts = parts.slice(1, -1);
  for (const seg of precedingParts) {
    const lowerSeg = seg.trim().toLowerCase();
    if (!lowerSeg) {
      return {
        ok: false,
        error: 'invalid_filename',
        message: 'Malformed file name with empty extension segment',
      };
    }
    if (KNOWN_DOUBLE_EXT_TOKENS.has(lowerSeg)) {
      return {
        ok: false,
        error: 'double_extension_rejected',
        message: 'Double extensions and embedded executable extensions are not permitted',
      };
    }
  }

  return {
    ok: true,
    displayName,
    ext: extWithDot as '.pdf' | '.png' | '.jpg' | '.jpeg' | '.webp' | '.docx' | '.xlsx' | '.pptx',
  };
}

// ── ZIP Central-Directory-Only OOXML Inspector (Amendment 1) ──────────────────

export function inspectZipCentralDirectory(
  buffer: Buffer
): { ok: true; entryNames: string[] } | { ok: false; message: string } {
  // Minimum valid ZIP EOCD is 22 bytes; ZIP local header starts with PK\x03\x04
  if (
    buffer.length < 22 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    return { ok: false, message: 'Invalid Office Open XML archive header' };
  }

  // Search backwards for End of Central Directory (0x06054b50) within max comment range (65535 + 22 bytes)
  const minSearchStart = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minSearchStart; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset === -1) {
    return { ok: false, message: 'Corrupt ZIP central directory (missing EOCD)' };
  }

  const diskNum = buffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    return { ok: false, message: 'Multi-disk ZIP archives are not permitted' };
  }

  // Reject ZIP64 markers or empty archives
  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    totalEntries === 0
  ) {
    return { ok: false, message: 'ZIP64 or empty archives are not permitted' };
  }

  if (totalEntries > MAX_ZIP_ENTRIES) {
    return {
      ok: false,
      message: `Archive exceeds maximum permitted entry count (${MAX_ZIP_ENTRIES})`,
    };
  }

  if (cdOffset + cdSize > eocdOffset) {
    return { ok: false, message: 'Archive central directory offsets are out of bounds' };
  }

  const entryNames: string[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdEnd) {
      return { ok: false, message: 'Truncated ZIP central directory header' };
    }
    if (
      buffer[cursor] !== 0x50 ||
      buffer[cursor + 1] !== 0x4b ||
      buffer[cursor + 2] !== 0x01 ||
      buffer[cursor + 3] !== 0x02
    ) {
      return { ok: false, message: 'Invalid ZIP central directory entry signature' };
    }

    const gpFlags = buffer.readUInt16LE(cursor + 8);
    if ((gpFlags & 0x0001) !== 0) {
      return { ok: false, message: 'Encrypted Office archives are not permitted' };
    }

    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraFieldLength = buffer.readUInt16LE(cursor + 30);
    const fileCommentLength = buffer.readUInt16LE(cursor + 32);

    const nextCursor = cursor + 46 + fileNameLength + extraFieldLength + fileCommentLength;
    if (nextCursor > cdEnd) {
      return { ok: false, message: 'ZIP entry metadata exceeds central directory bounds' };
    }

    const entryName = buffer.toString('utf8', cursor + 46, cursor + 46 + fileNameLength);
    if (
      entryName.startsWith('/') ||
      entryName.startsWith('\\') ||
      entryName.split(/[\\/]/).includes('..')
    ) {
      return { ok: false, message: 'Unsafe archive path entry rejected' };
    }

    entryNames.push(entryName);
    cursor = nextCursor;
  }

  return { ok: true, entryNames };
}

function hasDangerousPrefix(buffer: Buffer): boolean {
  if (buffer.length >= 2) {
    // MZ executable
    if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
    // Shebang #!
    if (buffer[0] === 0x23 && buffer[1] === 0x21) return true;
  }
  if (buffer.length >= 4) {
    // ELF executable
    if (
      buffer[0] === 0x7f &&
      buffer[1] === 0x45 &&
      buffer[2] === 0x4c &&
      buffer[3] === 0x46
    ) {
      return true;
    }
    // Mach-O executables
    const magic = buffer.readUInt32BE(0);
    if (
      magic === 0xfeedface ||
      magic === 0xfeedfacf ||
      magic === 0xcefaedfe ||
      magic === 0xcffaedfe ||
      magic === 0xcafebabe
    ) {
      return true;
    }
  }

  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString('utf8')
    .trimStart()
    .toLowerCase();

  if (
    head.startsWith('<svg') ||
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<script') ||
    head.startsWith('<?xml')
  ) {
    return true;
  }
  return false;
}

export function detectAndVerifyFileSignature(
  buffer: Buffer,
  expectedExt: '.pdf' | '.png' | '.jpg' | '.jpeg' | '.webp' | '.docx' | '.xlsx' | '.pptx'
): { ok: true; mimeType: string } | { ok: false; message: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, message: 'Uploaded file is empty' };
  }

  if (hasDangerousPrefix(buffer)) {
    return {
      ok: false,
      message: 'Executable, SVG, XML, and HTML file payloads are not permitted',
    };
  }

  if (expectedExt === '.pdf') {
    const isPdf =
      buffer.length >= 5 &&
      buffer[0] === 0x25 && // %
      buffer[1] === 0x50 && // P
      buffer[2] === 0x44 && // D
      buffer[3] === 0x46 && // F
      buffer[4] === 0x2d; // -
    if (!isPdf) {
      return { ok: false, message: 'File content does not match PDF signature' };
    }
    return { ok: true, mimeType: 'application/pdf' };
  }

  if (expectedExt === '.png') {
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a;
    if (!isPng) {
      return { ok: false, message: 'File content does not match PNG signature' };
    }
    return { ok: true, mimeType: 'image/png' };
  }

  if (expectedExt === '.jpg' || expectedExt === '.jpeg') {
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    if (!isJpeg) {
      return { ok: false, message: 'File content does not match JPEG signature' };
    }
    return { ok: true, mimeType: 'image/jpeg' };
  }

  if (expectedExt === '.webp') {
    const isWebp =
      buffer.length >= 12 &&
      buffer[0] === 0x52 && // R
      buffer[1] === 0x49 && // I
      buffer[2] === 0x46 && // F
      buffer[3] === 0x46 && // F
      buffer[8] === 0x57 && // W
      buffer[9] === 0x45 && // E
      buffer[10] === 0x42 && // B
      buffer[11] === 0x50; // P
    if (!isWebp) {
      return { ok: false, message: 'File content does not match WebP signature' };
    }
    return { ok: true, mimeType: 'image/webp' };
  }

  // OOXML (.docx, .xlsx, .pptx)
  const zipCheck = inspectZipCentralDirectory(buffer);
  if (!zipCheck.ok) {
    return { ok: false, message: zipCheck.message };
  }

  const hasContentTypes = zipCheck.entryNames.some((n) => n === '[Content_Types].xml');
  if (!hasContentTypes) {
    return { ok: false, message: 'Archive is missing [Content_Types].xml' };
  }

  if (expectedExt === '.docx') {
    if (!zipCheck.entryNames.some((n) => n.startsWith('word/'))) {
      return { ok: false, message: 'Archive does not contain Word document structure (word/)' };
    }
    return {
      ok: true,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  if (expectedExt === '.xlsx') {
    if (!zipCheck.entryNames.some((n) => n.startsWith('xl/'))) {
      return {
        ok: false,
        message: 'Archive does not contain Excel workbook structure (xl/)',
      };
    }
    return {
      ok: true,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  if (expectedExt === '.pptx') {
    if (!zipCheck.entryNames.some((n) => n.startsWith('ppt/'))) {
      return {
        ok: false,
        message: 'Archive does not contain PowerPoint presentation structure (ppt/)',
      };
    }
    return {
      ok: true,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
  }

  return { ok: false, message: 'Unsupported file extension' };
}

// ── Disk Storage Helpers ──────────────────────────────────────────────────────

const SAFE_STORED_NAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/i;

export function getUploadDir(): string {
  return config.uploadDir;
}

export function resolveSafeUploadPath(storedName: string, baseDir: string = getUploadDir()): string {
  const leaf = path.basename(storedName);
  if (leaf !== storedName || !SAFE_STORED_NAME_REGEX.test(leaf)) {
    throw new Error('Unsafe stored attachment filename');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, leaf);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Resolved attachment path escapes upload root');
  }
  return resolvedTarget;
}

export async function ensureUploadDir(baseDir: string = getUploadDir()): Promise<void> {
  await fs.promises.mkdir(baseDir, { recursive: true });
}

export async function writeTempUploadFile(
  buffer: Buffer,
  baseDir: string = getUploadDir()
): Promise<string> {
  await ensureUploadDir(baseDir);
  const tempName = `.tmp-${crypto.randomUUID()}`;
  const tempPath = path.join(path.resolve(baseDir), tempName);
  await fs.promises.writeFile(tempPath, buffer, { flag: 'wx' });
  return tempPath;
}

export async function finalizeTempUploadFile(
  tempPath: string,
  storedName: string,
  baseDir: string = getUploadDir()
): Promise<string> {
  const finalPath = resolveSafeUploadPath(storedName, baseDir);
  await fs.promises.rename(tempPath, finalPath);
  return finalPath;
}

export async function unlinkIfExists(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      logger.warn({ err, filePath }, 'Failed to unlink attachment file');
    }
  }
}

export async function unlinkStoredAttachmentFiles(
  storedNames: string[],
  baseDir: string = getUploadDir()
): Promise<void> {
  for (const name of storedNames) {
    try {
      const target = resolveSafeUploadPath(name, baseDir);
      await unlinkIfExists(target);
    } catch (err) {
      logger.warn({ err, storedName: name }, 'Skipped unsafe storedName during cleanup');
    }
  }
}

/**
 * Deletes Attachment rows for the specified entity IDs inside an open Prisma transaction
 * and returns their storedName values for post-commit file removal.
 */
export async function deleteAttachmentsInTx(
  tx: {
    attachment: {
      findMany: (args: any) => Promise<Array<{ id: string; storedName: string }>>;
      deleteMany: (args: any) => Promise<{ count: number }>;
    };
  },
  entityType: AttachmentEntityType,
  entityIds: string[]
): Promise<string[]> {
  if (entityIds.length === 0) return [];
  const rows = await tx.attachment.findMany({
    where: {
      entityType,
      entityId: { in: entityIds },
    },
    select: { id: true, storedName: true },
  });
  if (rows.length === 0) return [];

  await tx.attachment.deleteMany({
    where: { id: { in: rows.map((r) => r.id) } },
  });

  return rows.map((r) => r.storedName);
}

/**
 * Read-only orphan report comparing DB Attachment rows against files in uploadDir (Amendment 3).
 * Never mutates or deletes any files or database rows.
 */
export async function generateAttachmentOrphanReport(baseDir: string = getUploadDir()) {
  const resolvedBase = path.resolve(baseDir);
  let diskEntries: string[] = [];
  try {
    const dirents = await fs.promises.readdir(resolvedBase, { withFileTypes: true });
    diskEntries = dirents.filter((d) => d.isFile()).map((d) => d.name).sort();
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      throw err;
    }
  }

  const dbRows = await db.attachment.findMany({
    select: {
      id: true,
      entityType: true,
      entityId: true,
      originalName: true,
      storedName: true,
      sizeBytes: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }],
  });

  const dbStoredNames = new Set(dbRows.map((r) => r.storedName));
  const diskSet = new Set(diskEntries);

  const filesWithoutRow = diskEntries.filter((name) => !dbStoredNames.has(name));
  const rowsWithoutFile = dbRows
    .filter((row) => !diskSet.has(row.storedName))
    .map((row) => ({
      id: row.id,
      entityType: row.entityType,
      entityId: row.entityId,
      originalName: row.originalName,
      storedName: row.storedName,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
    }));

  return {
    totalFilesOnDisk: diskEntries.length,
    totalRowsInDb: dbRows.length,
    filesWithoutRow,
    rowsWithoutFile,
  };
}

export function buildContentDispositionHeaders(originalName: string): {
  contentDisposition: string;
} {
  const sanitized = sanitizeDisplayFilename(originalName) || 'attachment';
  const asciiFallback = sanitized
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\;]/g, '_');
  const encoded = encodeURIComponent(sanitized);
  return {
    contentDisposition: `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
  };
}

export function formatAttachmentRow<
  T extends {
    id: string;
    entityType: string;
    entityId: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedByUserId: string;
    createdAt: Date;
    uploadedByUser?: {
      id: string;
      displayName: string;
      username: string;
    } | null;
  },
>(row: T) {
  return {
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedByUserId: row.uploadedByUserId,
    createdAt: row.createdAt,
    ...(row.uploadedByUser ? { uploadedByUser: row.uploadedByUser } : {}),
  };
}
