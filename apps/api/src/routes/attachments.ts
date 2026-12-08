import crypto from 'crypto';
import fs from 'fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  ATTACHMENT_MAX_FILES_PER_REQUEST,
  attachmentTargetQuerySchema,
  type AttachmentEntityType,
  type AuthUser,
} from '@imac/shared';
import { db } from '../db.js';
import { logger } from '../logger.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { isValidUuid, resolveProjectAccess } from '../services/projectAccess.js';
import { isUserEligibleLeaveApprover } from '../services/leave.js';
import {
  buildContentDispositionHeaders,
  detectAndVerifyFileSignature,
  finalizeTempUploadFile,
  formatAttachmentRow,
  generateAttachmentOrphanReport,
  getAttachmentPolicies,
  resolveSafeUploadPath,
  tryAcquireUploadSlot,
  unlinkIfExists,
  unlinkStoredAttachmentFiles,
  validateAttachmentFilename,
  writeTempUploadFile,
} from '../services/attachments.js';

export const attachmentsRouter = Router();

attachmentsRouter.use(requireAuth);
attachmentsRouter.use(requirePasswordChanged);

type ParentAccessMode = 'read' | 'upload' | 'delete';

interface ParentAccessResult {
  allowed: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  projectId?: string | null;
  taskId?: string | null;
}

async function resolveAttachmentParentAccess(
  entityType: AttachmentEntityType,
  entityId: string,
  user: AuthUser,
  mode: ParentAccessMode,
  uploadedByUserId?: string
): Promise<ParentAccessResult> {
  if (!isValidUuid(entityId)) {
    return { allowed: false, statusCode: 404, error: 'not_found', message: 'Resource not found' };
  }

  if (entityType === 'project') {
    const access = await resolveProjectAccess(entityId, user);
    if (access.notFound) {
      return {
        allowed: false,
        statusCode: 404,
        error: 'not_found',
        message: access.message ?? 'Project not found',
      };
    }

    if (mode === 'read') {
      return { allowed: true, projectId: entityId, taskId: null };
    }

    if (mode === 'upload') {
      if (user.systemRole === 'viewer' || access.projectRole === 'viewer') {
        return {
          allowed: false,
          statusCode: 403,
          error: 'forbidden',
          message: 'Viewers cannot upload project attachments',
        };
      }
      return { allowed: true, projectId: entityId, taskId: null };
    }

    // delete: uploader (non-viewer), project manager, or system_admin
    const isUploader =
      Boolean(uploadedByUserId && uploadedByUserId === user.id) &&
      user.systemRole !== 'viewer' &&
      access.projectRole !== 'viewer';
    if (access.isSystemAdmin || access.isManager || isUploader) {
      return { allowed: true, projectId: entityId, taskId: null };
    }
    return {
      allowed: false,
      statusCode: 403,
      error: 'forbidden',
      message: 'Only the uploader, a project manager, or a system admin can delete this attachment',
    };
  }

  if (entityType === 'task') {
    const task = await db.task.findUnique({
      where: { id: entityId },
      select: { id: true, projectId: true },
    });
    if (!task) {
      return { allowed: false, statusCode: 404, error: 'not_found', message: 'Task not found' };
    }

    const access = await resolveProjectAccess(task.projectId, user);
    if (access.notFound) {
      return {
        allowed: false,
        statusCode: 404,
        error: 'not_found',
        message: 'Task not found',
      };
    }

    if (mode === 'read') {
      return { allowed: true, projectId: task.projectId, taskId: task.id };
    }

    if (mode === 'upload') {
      if (user.systemRole === 'viewer' || access.projectRole === 'viewer') {
        return {
          allowed: false,
          statusCode: 403,
          error: 'forbidden',
          message: 'Viewers cannot upload task attachments',
        };
      }
      return { allowed: true, projectId: task.projectId, taskId: task.id };
    }

    // delete: uploader (non-viewer), project manager, or system_admin
    const isUploader =
      Boolean(uploadedByUserId && uploadedByUserId === user.id) &&
      user.systemRole !== 'viewer' &&
      access.projectRole !== 'viewer';
    if (access.isSystemAdmin || access.isManager || isUploader) {
      return { allowed: true, projectId: task.projectId, taskId: task.id };
    }
    return {
      allowed: false,
      statusCode: 403,
      error: 'forbidden',
      message: 'Only the uploader, a project manager, or a system admin can delete this attachment',
    };
  }

  // leave_request
  const leaveRequest = await db.leaveRequest.findUnique({
    where: { id: entityId },
    include: {
      employeeProfile: {
        select: {
          userId: true,
          managerUserId: true,
        },
      },
    },
  });

  if (!leaveRequest) {
    return {
      allowed: false,
      statusCode: 404,
      error: 'not_found',
      message: 'Leave request not found',
    };
  }

  const requesterUserId = leaveRequest.employeeProfile.userId;
  const isRequester = requesterUserId === user.id && user.systemRole !== 'viewer';
  const isAdmin = user.systemRole === 'system_admin' || user.systemRole === 'hr_admin';
  const isEligibleApprover = isUserEligibleLeaveApprover({
    actorUserId: user.id,
    actorSystemRole: user.systemRole,
    actorIsActive: true,
    requesterUserId,
    managerUserId: leaveRequest.employeeProfile.managerUserId,
  });

  if (mode === 'read') {
    if (isRequester || isAdmin || isEligibleApprover) {
      return { allowed: true, projectId: null, taskId: null };
    }
    return {
      allowed: false,
      statusCode: 403,
      error: 'forbidden',
      message: 'You do not have permission to view attachments for this leave request',
    };
  }

  if (mode === 'upload') {
    if (!isRequester) {
      return {
        allowed: false,
        statusCode: 403,
        error: 'forbidden',
        message: 'Only the leave requester can upload supporting documents',
      };
    }
    if (leaveRequest.status !== 'pending') {
      return {
        allowed: false,
        statusCode: 409,
        error: 'leave_attachments_locked',
        message: 'Leave attachments can only be uploaded while the request is pending',
      };
    }
    return { allowed: true, projectId: null, taskId: null };
  }

  // delete: leave attachments remain read-only once cancelled, rejected, or approved (Amendment 5)
  if (leaveRequest.status !== 'pending') {
    return {
      allowed: false,
      statusCode: 409,
      error: 'leave_attachments_locked',
      message: 'Leave attachments are read-only once the request is no longer pending',
    };
  }

  const isUploader =
    Boolean(uploadedByUserId && uploadedByUserId === user.id) &&
    isRequester;
  if (isAdmin || isUploader) {
    return { allowed: true, projectId: null, taskId: null };
  }
  return {
    allowed: false,
    statusCode: 403,
    error: 'forbidden',
    message: 'Only the requester or an administrator can delete pending leave documents',
  };
}

function parseQueryTarget(query: Record<string, unknown>) {
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && typeof v !== 'string') {
      return {
        success: false as const,
        message: `Query parameter "${k}" must be a plain string`,
      };
    }
  }
  const parsed = attachmentTargetQuerySchema.safeParse(query);
  if (!parsed.success) {
    return {
      success: false as const,
      message: parsed.error.issues[0]?.message ?? 'Invalid attachment target query',
    };
  }
  return { success: true as const, data: parsed.data };
}

function runMulterSingleUpload(
  req: Request,
  res: Response,
  maxBytes: number
): Promise<void> {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      files: ATTACHMENT_MAX_FILES_PER_REQUEST,
      fields: 5,
      parts: 6,
      fileSize: maxBytes,
    },
  }).single('file');

  return new Promise((resolve, reject) => {
    upload(req, res, (err: unknown) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

/**
 * GET /api/attachments/admin/orphans
 * Read-only system_admin report of files with no DB row and DB rows with no file on disk.
 * Never mutates or auto-deletes anything (Amendment 3).
 */
attachmentsRouter.get(
  '/admin/orphans',
  requirePermission('attachment:adminReport'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (Object.keys(req.query).length > 0) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Query parameters are not supported on this endpoint',
      });
    }
    const report = await generateAttachmentOrphanReport();
    return res.status(200).json(report);
  })
);

/**
 * GET /api/attachments?entityType=...&entityId=...
 * List attachment metadata for an accessible parent entity.
 */
attachmentsRouter.get(
  '/',
  requirePermission('attachment:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const parsed = parseQueryTarget(req.query as Record<string, unknown>);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const { entityType, entityId } = parsed.data;
    const access = await resolveAttachmentParentAccess(entityType, entityId, req.user!, 'read');
    if (!access.allowed) {
      return res.status(access.statusCode!).json({
        error: access.error,
        message: access.message,
      });
    }

    const [items, policies] = await Promise.all([
      db.attachment.findMany({
        where: { entityType, entityId },
        include: {
          uploadedByUser: {
            select: {
              id: true,
              displayName: true,
              username: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      getAttachmentPolicies(),
    ]);

    return res.status(200).json({
      items: items.map((row) => formatAttachmentRow(row)),
      maxFileSizeMb: policies.maxFileSizeMb,
      maxPerEntity: policies.maxPerEntity,
    });
  })
);

/**
 * POST /api/attachments?entityType=...&entityId=...
 * Checks target access, entity cap, and global concurrent upload cap BEFORE reading multipart bytes.
 */
attachmentsRouter.post(
  '/',
  requirePermission('attachment:upload'),
  asyncHandler(async (req: AuthRequest, res: Response, _next: NextFunction) => {
    // Amendment 4: entityType & entityId come from query string so access is verified before reading body bytes
    const parsed = parseQueryTarget(req.query as Record<string, unknown>);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const { entityType, entityId } = parsed.data;

    const access = await resolveAttachmentParentAccess(entityType, entityId, req.user!, 'upload');
    if (!access.allowed) {
      return res.status(access.statusCode!).json({
        error: access.error,
        message: access.message,
      });
    }

    const policies = await getAttachmentPolicies();
    const existingCount = await db.attachment.count({
      where: { entityType, entityId },
    });
    if (existingCount >= policies.maxPerEntity) {
      return res.status(400).json({
        error: 'attachment_limit_exceeded',
        message: `Maximum of ${policies.maxPerEntity} attachment(s) reached for this item`,
      });
    }

    // Amendment 2: Global concurrent-upload cap of 5 (429 beyond it)
    const releaseSlot = tryAcquireUploadSlot();
    if (!releaseSlot) {
      return res.status(429).json({
        error: 'too_many_requests',
        message: 'Too many concurrent uploads in progress, please try again shortly',
      });
    }

    res.once('close', releaseSlot);
    res.once('finish', releaseSlot);

    let tempFilePath: string | null = null;
    try {
      const maxBytes = policies.maxFileSizeMb * 1024 * 1024;
      try {
        await runMulterSingleUpload(req, res, maxBytes);
      } catch (uploadErr: unknown) {
        if (uploadErr instanceof multer.MulterError) {
          if (uploadErr.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
              error: 'file_too_large',
              message: `File exceeds the maximum allowed size of ${policies.maxFileSizeMb} MB`,
            });
          }
          return res.status(400).json({
            error: 'validation_error',
            message: 'Invalid multipart upload request',
          });
        }
        return res.status(400).json({
          error: 'validation_error',
          message: 'Failed to parse uploaded file',
        });
      }

      const file = req.file;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({
          error: 'file_required',
          message: 'No file was uploaded',
        });
      }

      if (file.buffer.length === 0) {
        return res.status(400).json({
          error: 'empty_file',
          message: 'Uploaded file is empty',
        });
      }

      if (file.buffer.length > maxBytes) {
        return res.status(413).json({
          error: 'file_too_large',
          message: `File exceeds the maximum allowed size of ${policies.maxFileSizeMb} MB`,
        });
      }

      const filenameCheck = validateAttachmentFilename(file.originalname || '');
      if (!filenameCheck.ok) {
        return res.status(400).json({
          error: filenameCheck.error,
          message: filenameCheck.message,
        });
      }

      const sigCheck = detectAndVerifyFileSignature(file.buffer, filenameCheck.ext);
      if (!sigCheck.ok) {
        return res.status(400).json({
          error: 'invalid_file_type',
          message: sigCheck.message,
        });
      }

      const storedName = `${crypto.randomUUID()}${filenameCheck.ext}`;
      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

      // Amendment 3: Write to a temp filename first, then rename after DB commit
      tempFilePath = await writeTempUploadFile(file.buffer);

      const created = await db.$transaction(async (tx) => {
        if (entityType === 'leave_request') {
          const currentLeave = await tx.leaveRequest.findUnique({
            where: { id: entityId },
            select: { id: true, status: true },
          });
          if (!currentLeave) {
            throw Object.assign(new Error('Leave request not found'), {
              statusCode: 404,
              errorCode: 'not_found',
            });
          }
          if (currentLeave.status !== 'pending') {
            throw Object.assign(
              new Error('Leave attachments can only be uploaded while the request is pending'),
              { statusCode: 409, errorCode: 'leave_attachments_locked' }
            );
          }
        }

        const countInTx = await tx.attachment.count({
          where: { entityType, entityId },
        });
        if (countInTx >= policies.maxPerEntity) {
          throw Object.assign(
            new Error(`Maximum of ${policies.maxPerEntity} attachment(s) reached for this item`),
            { statusCode: 400, errorCode: 'attachment_limit_exceeded' }
          );
        }

        const saved = await tx.attachment.create({
          data: {
            entityType,
            entityId,
            originalName: filenameCheck.displayName,
            storedName,
            mimeType: sigCheck.mimeType,
            sizeBytes: file.buffer.length,
            sha256,
            uploadedByUserId: req.user!.id,
          },
          include: {
            uploadedByUser: {
              select: {
                id: true,
                displayName: true,
                username: true,
              },
            },
          },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'attachment.uploaded',
            entityType: 'Attachment',
            entityId: saved.id,
            ipAddress: req.ip,
            afterSnapshot: {
              id: saved.id,
              parentEntityType: entityType,
              parentEntityId: entityId,
              originalName: saved.originalName,
              ...(access.projectId ? { projectId: access.projectId } : {}),
              ...(access.taskId ? { taskId: access.taskId } : {}),
            },
          },
        });

        return saved;
      });

      await finalizeTempUploadFile(tempFilePath, storedName);
      tempFilePath = null;

      return res.status(201).json({
        attachment: formatAttachmentRow(created),
      });
    } catch (err: any) {
      if (tempFilePath) {
        await unlinkIfExists(tempFilePath);
      }
      if (err?.statusCode && err?.errorCode) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    } finally {
      releaseSlot();
    }
  })
);

/**
 * GET /api/attachments/:id/download
 * Streams verified file via fs.createReadStream, always application/octet-stream + attachment + nosniff.
 */
attachmentsRouter.get(
  '/:id/download',
  requirePermission('attachment:read'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const id = req.params['id'] as string;
    if (!isValidUuid(id)) {
      return res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    }

    const attachment = await db.attachment.findUnique({
      where: { id },
    });
    if (!attachment) {
      return res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    }

    const access = await resolveAttachmentParentAccess(
      attachment.entityType as AttachmentEntityType,
      attachment.entityId,
      req.user!,
      'read'
    );
    if (!access.allowed) {
      return res.status(access.statusCode!).json({
        error: access.error,
        message: access.message,
      });
    }

    let filePath: string;
    try {
      filePath = resolveSafeUploadPath(attachment.storedName);
    } catch {
      return res.status(404).json({ error: 'not_found', message: 'Attachment file not found' });
    }

    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        return res.status(404).json({ error: 'not_found', message: 'Attachment file not found' });
      }
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return res.status(404).json({ error: 'not_found', message: 'Attachment file not found' });
      }
      throw err;
    }

    const { contentDisposition } = buildContentDispositionHeaders(attachment.originalName);

    // Amendment 7: Always application/octet-stream, attachment disposition, nosniff, no inline rendering
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', contentDisposition);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    const stream = fs.createReadStream(filePath);
    stream.on('error', (streamErr: NodeJS.ErrnoException) => {
      logger.error({ err: streamErr, attachmentId: attachment.id }, 'Error streaming attachment');
      if (!res.headersSent) {
        if (streamErr.code === 'ENOENT') {
          res.status(404).json({ error: 'not_found', message: 'Attachment file not found' });
        } else {
          res.status(500).json({ error: 'internal_error', message: 'Failed to stream attachment' });
        }
      } else {
        res.destroy(streamErr);
      }
    });

    res.on('close', () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });

    stream.pipe(res);
  })
);

/**
 * DELETE /api/attachments/:id
 * Deletes DB row + audit entry in a transaction, then removes stored file after commit.
 */
attachmentsRouter.delete(
  '/:id',
  requirePermission('attachment:delete'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const id = req.params['id'] as string;
    if (!isValidUuid(id)) {
      return res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    }

    const existing = await db.attachment.findUnique({
      where: { id },
    });
    if (!existing) {
      return res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    }

    const access = await resolveAttachmentParentAccess(
      existing.entityType as AttachmentEntityType,
      existing.entityId,
      req.user!,
      'delete',
      existing.uploadedByUserId
    );
    if (!access.allowed) {
      return res.status(access.statusCode!).json({
        error: access.error,
        message: access.message,
      });
    }

    const deleted = await db.$transaction(async (tx) => {
      if (existing.entityType === 'leave_request') {
        const currentLeave = await tx.leaveRequest.findUnique({
          where: { id: existing.entityId },
          select: { status: true },
        });
        if (currentLeave && currentLeave.status !== 'pending') {
          throw Object.assign(
            new Error('Leave attachments are read-only once the request is no longer pending'),
            { statusCode: 409, errorCode: 'leave_attachments_locked' }
          );
        }
      }

      const delRes = await tx.attachment.deleteMany({
        where: { id: existing.id },
      });
      if (delRes.count === 0) {
        return false;
      }

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'attachment.deleted',
          entityType: 'Attachment',
          entityId: existing.id,
          ipAddress: req.ip,
          beforeSnapshot: {
            id: existing.id,
            parentEntityType: existing.entityType,
            parentEntityId: existing.entityId,
            originalName: existing.originalName,
            ...(access.projectId ? { projectId: access.projectId } : {}),
            ...(access.taskId ? { taskId: access.taskId } : {}),
          },
        },
      });

      return true;
    }).catch((err: any) => {
      if (err?.statusCode && err?.errorCode) {
        return { errorStatus: err.statusCode as number, errorCode: err.errorCode as string, message: err.message as string };
      }
      throw err;
    });

    if (typeof deleted === 'object' && 'errorStatus' in deleted) {
      return res.status(deleted.errorStatus).json({
        error: deleted.errorCode,
        message: deleted.message,
      });
    }

    if (!deleted) {
      return res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    }

    await unlinkStoredAttachmentFiles([existing.storedName]);
    return res.status(200).json({ ok: true, id: existing.id });
  })
);
