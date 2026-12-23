import fs from 'fs';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { db } from '../db.js';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { logger } from '../logger.js';
import {
  PHOTO_MAX_BYTES,
  buildEmployeePhotoUrl,
  deletePhotoIfExists,
  generatePhotoStoredName,
  resolveSafePhotoPath,
  validateEmployeePhotoBuffer,
  writePhotoAtomically,
} from '../services/employeePhotos.js';

export const employeesRouter = Router();

// Directory & photo endpoints are accessible only to authenticated users
employeesRouter.use(requireAuth);

function runMulterPhotoUpload(
  req: Request,
  res: Response
): Promise<Express.Multer.File | undefined> {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: PHOTO_MAX_BYTES,
      files: 1,
    },
  }).single('file');

  return new Promise((resolve, reject) => {
    upload(req, res, (err: unknown) => {
      if (err) {
        reject(err);
      } else {
        resolve(req.file);
      }
    });
  });
}

/**
 * GET /api/employees
 * Searchable employee directory returning permitted fields according to the caller's role:
 * - Ordinary staff (employee, viewer, project_manager): name, department, job title, availability.
 * - Admin and HR (system_admin, hr_admin): extended profile details (employee code, shift hours, etc.).
 * - Strict Invariant: NEVER returns passwordHash, failedLoginCount, lockedUntil, or sessions.
 */
employeesRouter.get(
  '/',
  asyncHandler(async (req: AuthRequest, res) => {
    const callerRole = req.user?.systemRole;
    const isPrivileged = callerRole === 'system_admin' || callerRole === 'hr_admin';

    const search = typeof req.query['search'] === 'string' ? req.query['search'].trim() : undefined;
    const department = typeof req.query['department'] === 'string' ? req.query['department'].trim() : undefined;

    const where: any = {
      isActive: true,
    };

    if (department) {
      where.employeeProfile = {
        department: { equals: department, mode: 'insensitive' },
      };
    }

    if (search) {
      where.OR = [
        { displayName: { contains: search, mode: 'insensitive' } },
        { username: { contains: search, mode: 'insensitive' } },
        { employeeProfile: { jobTitle: { contains: search, mode: 'insensitive' } } },
        { employeeProfile: { department: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const users = await db.user.findMany({
      where,
      select: {
        id: true,
        displayName: true,
        username: true,
        systemRole: true,
        isActive: true,
        photoStoredName: true,
        photoUpdatedAt: true,
        createdAt: true,
        employeeProfile: {
          select: {
            id: true,
            employeeCode: true,
            department: true,
            jobTitle: true,
            startDate: true,
            standardShiftHours: true,
            workingDaysPerWeek: true,
            managerUserId: true,
          },
        },
        availabilityStatus: {
          select: {
            status: true,
            message: true,
            expiresAt: true,
          },
        },
      },
      orderBy: { displayName: 'asc' },
    });

    if (isPrivileged) {
      // Privileged view for system_admin and hr_admin
      const directory = users.map((u) => ({
        id: u.id, // canonical employeeId (userId)
        profileId: u.employeeProfile?.id,
        username: u.username,
        displayName: u.displayName,
        systemRole: u.systemRole,
        isActive: u.isActive,
        photoUrl: buildEmployeePhotoUrl(u.id, u.photoStoredName, u.photoUpdatedAt),
        employeeCode: u.employeeProfile?.employeeCode ?? null,
        department: u.employeeProfile?.department ?? null,
        jobTitle: u.employeeProfile?.jobTitle ?? null,
        startDate: u.employeeProfile?.startDate ?? null,
        standardShiftHours: u.employeeProfile?.standardShiftHours ?? 8,
        workingDaysPerWeek: u.employeeProfile?.workingDaysPerWeek ?? 5,
        managerUserId: u.employeeProfile?.managerUserId ?? null,
        availability: u.availabilityStatus?.status ?? 'available',
        availabilityMessage: u.availabilityStatus?.message ?? null,
        createdAt: u.createdAt,
      }));
      return res.status(200).json(directory);
    }

    // Public directory view for regular employees, viewers, project managers
    const directory = users.map((u) => ({
      id: u.id, // canonical employeeId (userId)
      displayName: u.displayName,
      photoUrl: buildEmployeePhotoUrl(u.id, u.photoStoredName, u.photoUpdatedAt),
      department: u.employeeProfile?.department ?? null,
      jobTitle: u.employeeProfile?.jobTitle ?? null,
      availability: u.availabilityStatus?.status ?? 'available',
      availabilityMessage: u.availabilityStatus?.message ?? null,
    }));

    return res.status(200).json(directory);
  }),
);

/**
 * GET /api/employees/me
 * An employee can read their own full profile.
 */
employeesRouter.get(
  '/me',
  asyncHandler(async (req: AuthRequest, res) => {
    const callerId = req.user!.id;

    const user = await db.user.findUnique({
      where: { id: callerId },
      select: {
        id: true,
        username: true,
        displayName: true,
        systemRole: true,
        isActive: true,
        photoStoredName: true,
        photoUpdatedAt: true,
        createdAt: true,
        employeeProfile: {
          include: {
            workRoles: {
              include: { workRole: true },
            },
          },
        },
        availabilityStatus: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'not_found', message: 'User not found' });
    }

    return res.status(200).json({
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        systemRole: user.systemRole,
        photoUrl: buildEmployeePhotoUrl(user.id, user.photoStoredName, user.photoUpdatedAt),
      },
      employeeProfile: user.employeeProfile,
      availabilityStatus: user.availabilityStatus,
      workRoles: user.employeeProfile?.workRoles?.map((r) => r.workRole) ?? [],
    });
  }),
);

/**
 * GET /api/employees/:id/photo
 * Serves a user's profile photo only to authenticated callers.
 */
employeesRouter.get(
  '/:id/photo',
  asyncHandler(async (req: AuthRequest, res) => {
    const targetId = req.params['id'] === 'me' ? req.user!.id : req.params['id'];

    const user = await db.user.findFirst({
      where: {
        OR: [{ id: targetId }, { employeeProfile: { id: targetId } }],
      },
      select: {
        id: true,
        photoStoredName: true,
        photoMimeType: true,
      },
    });

    if (!user || !user.photoStoredName) {
      return res.status(404).json({ error: 'not_found', message: 'Photo not found' });
    }

    let filePath: string;
    try {
      filePath = resolveSafePhotoPath(user.photoStoredName);
    } catch {
      return res.status(404).json({ error: 'not_found', message: 'Photo file not found' });
    }

    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        return res.status(404).json({ error: 'not_found', message: 'Photo file not found' });
      }
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return res.status(404).json({ error: 'not_found', message: 'Photo file not found' });
      }
      throw err;
    }

    const mime =
      user.photoMimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const stream = fs.createReadStream(filePath);
    stream.on('error', (streamErr: NodeJS.ErrnoException) => {
      logger.error({ err: streamErr, userId: user.id }, 'Error streaming employee photo');
      if (!res.headersSent) {
        if (streamErr.code === 'ENOENT') {
          res.status(404).json({ error: 'not_found', message: 'Photo file not found' });
        } else {
          res.status(500).json({ error: 'internal_error', message: 'Failed to stream photo' });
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
 * POST /api/employees/:id/photo
 * Uploads or replaces a user's profile photo (JPG/PNG only, <= 2 MB).
 * Allowed for self, system_admin, or hr_admin.
 */
employeesRouter.post(
  '/:id/photo',
  asyncHandler(async (req: AuthRequest, res) => {
    const rawTarget = req.params['id'];
    const lookupId = rawTarget === 'me' ? req.user!.id : rawTarget;

    const targetUser = await db.user.findFirst({
      where: {
        OR: [{ id: lookupId }, { employeeProfile: { id: lookupId } }],
      },
      select: {
        id: true,
        username: true,
        photoStoredName: true,
      },
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'not_found', message: 'Employee not found' });
    }

    const callerRole = req.user!.systemRole;
    const isSelf = targetUser.id === req.user!.id;
    const isPrivileged = callerRole === 'system_admin' || callerRole === 'hr_admin';

    if (!isSelf && !isPrivileged) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to change this photo',
      });
    }

    let file: Express.Multer.File | undefined;
    try {
      file = await runMulterPhotoUpload(req, res);
    } catch (uploadErr: unknown) {
      if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'file_too_large',
          message: 'Photo exceeds maximum allowed size of 2 MB',
        });
      }
      return res.status(400).json({
        error: 'upload_error',
        message: 'Invalid multipart photo upload',
      });
    }

    if (!file) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'No photo file provided',
      });
    }

    const validation = validateEmployeePhotoBuffer(file.buffer);
    if (!validation.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: validation.message,
      });
    }

    const newStoredName = generatePhotoStoredName(validation.ext);
    const previousStoredName = targetUser.photoStoredName;
    const now = new Date();

    await writePhotoAtomically(newStoredName, file.buffer);

    try {
      await db.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: targetUser.id },
          data: {
            photoStoredName: newStoredName,
            photoMimeType: validation.mimeType,
            photoUpdatedAt: now,
          },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'employee_photo_updated',
            entityType: 'User',
            entityId: targetUser.id,
            afterSnapshot: { mimeType: validation.mimeType, sizeBytes: file!.buffer.length },
          },
        });
      });
    } catch (dbErr) {
      // DB update failed: remove the newly written file and keep the old one intact.
      await deletePhotoIfExists(newStoredName).catch(() => {});
      throw dbErr;
    }

    // DB update succeeded: now remove the previous file if it existed.
    if (previousStoredName && previousStoredName !== newStoredName) {
      await deletePhotoIfExists(previousStoredName).catch((err) => {
        logger.warn({ err, previousStoredName }, 'Failed to clean up previous employee photo');
      });
    }

    return res.status(200).json({
      photoUrl: buildEmployeePhotoUrl(targetUser.id, newStoredName, now),
    });
  })
);

/**
 * DELETE /api/employees/:id/photo
 * Removes a user's profile photo. Allowed for self, system_admin, or hr_admin.
 */
employeesRouter.delete(
  '/:id/photo',
  asyncHandler(async (req: AuthRequest, res) => {
    const rawTarget = req.params['id'];
    const lookupId = rawTarget === 'me' ? req.user!.id : rawTarget;

    const targetUser = await db.user.findFirst({
      where: {
        OR: [{ id: lookupId }, { employeeProfile: { id: lookupId } }],
      },
      select: {
        id: true,
        photoStoredName: true,
      },
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'not_found', message: 'Employee not found' });
    }

    const callerRole = req.user!.systemRole;
    const isSelf = targetUser.id === req.user!.id;
    const isPrivileged = callerRole === 'system_admin' || callerRole === 'hr_admin';

    if (!isSelf && !isPrivileged) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to remove this photo',
      });
    }

    const previousStoredName = targetUser.photoStoredName;

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: targetUser.id },
        data: {
          photoStoredName: null,
          photoMimeType: null,
          photoUpdatedAt: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'employee_photo_deleted',
          entityType: 'User',
          entityId: targetUser.id,
        },
      });
    });

    if (previousStoredName) {
      await deletePhotoIfExists(previousStoredName).catch((err) => {
        logger.warn({ err, previousStoredName }, 'Failed to remove deleted employee photo file');
      });
    }

    return res.status(200).json({ photoUrl: null });
  })
);

/**
 * GET /api/employees/:id
 * Individual lookup:
 * - Own profile: returns full personal profile.
 * - Another employee:
 *     - If caller is admin or HR: returns full employee profile.
 *     - If caller is ordinary staff: returns only public directory fields (cannot read other employees' full profile).
 */
employeesRouter.get(
  '/:id',
  asyncHandler(async (req: AuthRequest, res) => {
    const targetId = req.params['id'];
    const isSelf = targetId === 'me' || targetId === req.user?.id;
    const callerRole = req.user?.systemRole;
    const isPrivileged = callerRole === 'system_admin' || callerRole === 'hr_admin';

    const user = await db.user.findFirst({
      where: {
        OR: [
          { id: targetId },
          { employeeProfile: { id: targetId } },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        systemRole: true,
        isActive: true,
        photoStoredName: true,
        photoUpdatedAt: true,
        createdAt: true,
        employeeProfile: {
          include: {
            workRoles: {
              include: { workRole: true },
            },
          },
        },
        availabilityStatus: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'not_found', message: 'Employee not found' });
    }

    const photoUrl = buildEmployeePhotoUrl(user.id, user.photoStoredName, user.photoUpdatedAt);

    if (isSelf || isPrivileged) {
      return res.status(200).json({
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          systemRole: user.systemRole,
          photoUrl,
        },
        employeeProfile: user.employeeProfile,
        availabilityStatus: user.availabilityStatus,
        workRoles: user.employeeProfile?.workRoles?.map((r) => r.workRole) ?? [],
      });
    }

    // Non-privileged viewing another employee: restricted to public directory fields only
    return res.status(200).json({
      id: user.id,
      displayName: user.displayName,
      photoUrl,
      department: user.employeeProfile?.department ?? null,
      jobTitle: user.employeeProfile?.jobTitle ?? null,
      availability: user.availabilityStatus?.status ?? 'available',
      availabilityMessage: user.availabilityStatus?.message ?? null,
    });
  }),
);
