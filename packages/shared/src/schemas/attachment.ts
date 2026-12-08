import { z } from 'zod';

export const ATTACHMENT_ENTITY_TYPES = ['task', 'project', 'leave_request'] as const;
export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export const ATTACHMENT_ALLOWED_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.docx',
  '.xlsx',
  '.pptx',
] as const;

export const ATTACHMENT_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

export const ATTACHMENT_SETTING_DEFAULTS = {
  maxFileSizeMb: 10,
  maxPerEntity: 10,
} as const;

export const ATTACHMENT_MAX_FILES_PER_REQUEST = 1;
export const ATTACHMENT_MAX_SIZE_CEILING_MB = 25;
export const ATTACHMENT_MAX_PER_ENTITY_CEILING = 50;
export const ATTACHMENT_MAX_CONCURRENT_UPLOADS = 5;

export const attachmentTargetQuerySchema = z
  .object({
    entityType: z.enum(ATTACHMENT_ENTITY_TYPES),
    entityId: z.string().uuid('entityId must be a valid UUID'),
  })
  .strict();

export type AttachmentTargetQuery = z.infer<typeof attachmentTargetQuerySchema>;
