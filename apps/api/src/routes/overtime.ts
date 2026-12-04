import { Router, type Request, type Response } from 'express';
import {
  approveOvertimeRequestSchema,
  createOvertimeRequestSchema,
  OVERTIME_REQUEST_STATUSES,
  rejectOvertimeRequestSchema,
  type ApproveOvertimeRequestInput,
  type CreateOvertimeRequestInput,
  type OvertimeRequestStatus,
  type RejectOvertimeRequestInput,
} from '@imac/shared';
import { db } from '../db.js';
import { NOTIFICATION_TYPES } from '../constants/notificationTypes.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { isValidUuid } from '../services/projectAccess.js';
import { createNotifications } from '../services/notifications.js';
import {
  publishAfterCommit,
  type PendingStreamNotification,
} from '../services/notificationStream.js';
import { getKathmanduDateTime } from '../services/workLogReminder.js';
import {
  fromHundredths,
  isUserEligibleLeaveApprover,
  parseCalendarDateUtc,
  toHundredths,
} from '../services/leave.js';
import {
  fetchLoggedHoursLookup,
  formatOvertimeRequest,
  getEligibleOvertimeApproverIds,
  getKathmanduWeekRange,
  getOvertimePolicies,
  validateOvertimeWorkDateWindow,
} from '../services/overtime.js';

export const overtimeRouter = Router();

overtimeRouter.use(requireAuth);
overtimeRouter.use(requirePasswordChanged);

class OvertimeRouteError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string
  ) {
    super(message);
    this.name = 'OvertimeRouteError';
  }
}

const REQUEST_INCLUDE = {
  decidedByUser: {
    select: {
      id: true,
      displayName: true,
      username: true,
    },
  },
} as const;

const APPROVAL_INCLUDE = {
  decidedByUser: {
    select: {
      id: true,
      displayName: true,
      username: true,
    },
  },
  employeeProfile: {
    select: {
      id: true,
      userId: true,
      employeeCode: true,
      department: true,
      jobTitle: true,
      managerUserId: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          systemRole: true,
          isActive: true,
        },
      },
    },
  },
} as const;

function parseListPaginationAndStatus(
  query: Record<string, unknown>,
  defaultStatus: OvertimeRequestStatus | 'all'
):
  | { ok: true; status: OvertimeRequestStatus | 'all'; limit: number; offset: number }
  | { ok: false; message: string } {
  const allowedKeys = new Set(['status', 'limit', 'offset']);
  for (const [key, val] of Object.entries(query)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, message: `Unsupported query parameter: ${key}` };
    }
    if (val !== undefined && typeof val !== 'string') {
      return { ok: false, message: `Query parameter "${key}" must be a plain string` };
    }
    if (typeof val === 'string' && val.trim() === '') {
      return { ok: false, message: `Query parameter "${key}" cannot be empty` };
    }
  }

  let status: OvertimeRequestStatus | 'all' = defaultStatus;
  if (typeof query['status'] === 'string') {
    const raw = query['status'].trim();
    if (raw !== 'all' && !OVERTIME_REQUEST_STATUSES.includes(raw as OvertimeRequestStatus)) {
      return { ok: false, message: 'Invalid status query parameter' };
    }
    status = raw as OvertimeRequestStatus | 'all';
  }

  let limit = 50;
  if (typeof query['limit'] === 'string') {
    const rawLimit = query['limit'].trim();
    const parsedLimit = parseInt(rawLimit, 10);
    if (!/^\d+$/.test(rawLimit) || isNaN(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      return { ok: false, message: 'Parameter "limit" must be an integer between 1 and 100' };
    }
    limit = parsedLimit;
  }

  let offset = 0;
  if (typeof query['offset'] === 'string') {
    const rawOffset = query['offset'].trim();
    const parsedOffset = parseInt(rawOffset, 10);
    if (!/^\d+$/.test(rawOffset) || isNaN(parsedOffset) || parsedOffset < 0) {
      return { ok: false, message: 'Parameter "offset" must be a non-negative integer' };
    }
    offset = parsedOffset;
  }

  return { ok: true, status, limit, offset };
}

/**
 * GET /api/overtime/policy
 * Returns the active overtime policy thresholds (with safe defaults when rows are missing).
 */
overtimeRouter.get(
  '/policy',
  requirePermission('overtime:readOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    if (Object.keys(req.query).length > 0) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Query parameters are not supported on this endpoint',
      });
    }
    const policy = await getOvertimePolicies();
    return res.status(200).json({ policy });
  })
);

/**
 * GET /api/overtime/requests/my
 * Paginated list of the caller's own overtime requests, enriched with grouped logged hours.
 */
overtimeRouter.get(
  '/requests/my',
  requirePermission('overtime:readOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseListPaginationAndStatus(
      req.query as Record<string, unknown>,
      'all'
    );
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const policy = await getOvertimePolicies();

    const profile = await db.employeeProfile.findUnique({
      where: { userId: req.user!.id },
      select: {
        id: true,
        userId: true,
        managerUserId: true,
      },
    });

    if (!profile) {
      return res.status(200).json({
        hasProfile: false,
        hasEligibleApprover: false,
        policy,
        items: [],
        total: 0,
        limit: parsed.limit,
        offset: parsed.offset,
      });
    }

    const where = {
      employeeProfileId: profile.id,
      ...(parsed.status !== 'all' ? { status: parsed.status } : {}),
    };

    const [eligibleApproverIds, total, rows] = await Promise.all([
      getEligibleOvertimeApproverIds(db, req.user!.id, profile.managerUserId),
      db.overtimeRequest.count({ where }),
      db.overtimeRequest.findMany({
        where,
        include: REQUEST_INCLUDE,
        orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: parsed.limit,
        skip: parsed.offset,
      }),
    ]);

    const { workLogByProfileDate, timeLogByUserDate } = await fetchLoggedHoursLookup(
      rows,
      req.user!.id
    );

    const items = rows.map((r) => {
      const dateStr = r.workDate.toISOString().slice(0, 10);
      const wlCents = workLogByProfileDate.get(`${r.employeeProfileId}:${dateStr}`) ?? 0;
      const tlCents = timeLogByUserDate.get(`${req.user!.id}:${dateStr}`) ?? 0;
      return formatOvertimeRequest(r, {
        workLogHours: fromHundredths(wlCents),
        timeLogHours: fromHundredths(tlCents),
      });
    });

    return res.status(200).json({
      hasProfile: true,
      hasEligibleApprover: eligibleApproverIds.length > 0,
      policy,
      items,
      total,
      limit: parsed.limit,
      offset: parsed.offset,
    });
  })
);

/**
 * POST /api/overtime/requests
 * Submits a new overtime request with FOR UPDATE EmployeeProfile lock and weekly cap check inside tx.
 */
overtimeRouter.post(
  '/requests',
  requirePermission('overtime:create'),
  validate(createOvertimeRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as CreateOvertimeRequestInput;
    const policy = await getOvertimePolicies();

    const windowCheck = validateOvertimeWorkDateWindow(input.workDate, policy);
    if (!windowCheck.ok) {
      return res.status(400).json({
        error: windowCheck.error,
        message: windowCheck.message,
      });
    }

    const reqHoursCents = toHundredths(input.hours);
    const dailyMaxCents = toHundredths(policy.dailyMaxHours);
    if (reqHoursCents > dailyMaxCents) {
      return res.status(400).json({
        error: 'overtime_daily_limit_exceeded',
        message: `Overtime hours cannot exceed the daily maximum of ${policy.dailyMaxHours} hour(s)`,
      });
    }

    const profile = await db.employeeProfile.findUnique({
      where: { userId: req.user!.id },
      select: {
        id: true,
        userId: true,
        managerUserId: true,
      },
    });

    if (!profile) {
      return res.status(400).json({
        error: 'no_employee_profile',
        message: 'An employee profile is required to submit an overtime request',
      });
    }

    const workDateUtc = parseCalendarDateUtc(input.workDate);

    // Refuse if this date is covered by an approved leave request
    const approvedLeave = await db.leaveRequest.findFirst({
      where: {
        employeeProfileId: profile.id,
        status: 'approved',
        startDate: { lte: workDateUtc },
        endDate: { gte: workDateUtc },
      },
      select: { id: true },
    });

    if (approvedLeave) {
      return res.status(409).json({
        error: 'overtime_on_approved_leave',
        message: 'Overtime cannot be requested for a date covered by approved leave',
      });
    }

    const { weekStartUtc, weekEndUtc } = getKathmanduWeekRange(input.workDate);
    const weeklyMaxCents = toHundredths(policy.weeklyMaxHours);
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const created = await db.$transaction(async (tx) => {
        // Row lock on EmployeeProfile before duplicate and weekly cap checks
        await tx.$queryRaw`SELECT id FROM "EmployeeProfile" WHERE id = ${profile.id} FOR UPDATE`;

        const duplicate = await tx.overtimeRequest.findFirst({
          where: {
            employeeProfileId: profile.id,
            workDate: workDateUtc,
            status: { in: ['pending', 'approved'] },
          },
          select: { id: true },
        });

        if (duplicate) {
          throw new OvertimeRouteError(
            409,
            'overtime_duplicate_date',
            'An active pending or approved overtime request already exists for this date'
          );
        }

        // Amendment D: compute weekly cap inside transaction after EmployeeProfile lock
        const weekRequests = await tx.overtimeRequest.findMany({
          where: {
            employeeProfileId: profile.id,
            status: { in: ['pending', 'approved'] },
            workDate: {
              gte: weekStartUtc,
              lte: weekEndUtc,
            },
          },
          select: { hours: true },
        });

        let weekUsedCents = 0;
        for (const wr of weekRequests) {
          weekUsedCents += toHundredths(wr.hours);
        }

        if (weekUsedCents + reqHoursCents > weeklyMaxCents) {
          throw new OvertimeRouteError(
            400,
            'overtime_weekly_limit_exceeded',
            `Total weekly overtime (pending + approved) cannot exceed ${policy.weeklyMaxHours} hour(s)`
          );
        }

        const saved = await tx.overtimeRequest.create({
          data: {
            employeeProfileId: profile.id,
            workDate: workDateUtc,
            hours: input.hours,
            reason: input.reason,
            compensation: input.compensation,
            status: 'pending',
          },
          include: REQUEST_INCLUDE,
        });

        // Audit snapshot MUST NEVER include reason text
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'overtime_request.submitted',
            entityType: 'OvertimeRequest',
            entityId: saved.id,
            ipAddress: req.ip,
            afterSnapshot: {
              employeeProfileId: profile.id,
              workDate: input.workDate,
              hours: input.hours,
              compensation: input.compensation,
              status: 'pending',
            },
          },
        });

        const approverIds = await getEligibleOvertimeApproverIds(
          tx,
          req.user!.id,
          profile.managerUserId
        );

        const createdNotifs = await createNotifications(
          tx,
          approverIds.map((recipientId) => ({
            userId: recipientId,
            actorUserId: req.user!.id,
            type: NOTIFICATION_TYPES.OVERTIME_REQUEST_SUBMITTED,
            entityType: 'OvertimeRequest',
            entityId: saved.id,
            payload: {
              overtimeRequestId: saved.id,
              workDate: input.workDate,
              hours: input.hours,
              compensation: input.compensation,
              actorUserId: req.user!.id,
            },
          }))
        );

        for (const n of createdNotifs) {
          pendingNotifications.push({ userId: n.userId, notificationId: n.id });
        }

        return saved;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(201).json({ request: formatOvertimeRequest(created) });
    } catch (err) {
      if (err instanceof OvertimeRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);

/**
 * GET /api/overtime/requests/approvals
 * Paginated list of overtime requests visible to an approver (excludes inactive requesters).
 */
overtimeRouter.get(
  '/requests/approvals',
  requirePermission('overtime:readApprovals'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseListPaginationAndStatus(
      req.query as Record<string, unknown>,
      'pending'
    );
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const isAdmin =
      req.user!.systemRole === 'system_admin' || req.user!.systemRole === 'hr_admin';

    const where = {
      ...(parsed.status !== 'all' ? { status: parsed.status } : {}),
      employeeProfile: {
        user: { isActive: true },
        ...(!isAdmin ? { managerUserId: req.user!.id } : {}),
      },
    };

    const [total, rows] = await Promise.all([
      db.overtimeRequest.count({ where }),
      db.overtimeRequest.findMany({
        where,
        include: APPROVAL_INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: parsed.limit,
        skip: parsed.offset,
      }),
    ]);

    const { workLogByProfileDate, timeLogByUserDate } = await fetchLoggedHoursLookup(rows);

    const items = rows.map((r) => {
      const dateStr = r.workDate.toISOString().slice(0, 10);
      const wlCents = workLogByProfileDate.get(`${r.employeeProfileId}:${dateStr}`) ?? 0;
      const tlCents = timeLogByUserDate.get(`${r.employeeProfile.userId}:${dateStr}`) ?? 0;
      return formatOvertimeRequest(r, {
        workLogHours: fromHundredths(wlCents),
        timeLogHours: fromHundredths(tlCents),
        canDecide:
          r.status === 'pending' &&
          isUserEligibleLeaveApprover({
            actorUserId: req.user!.id,
            actorSystemRole: req.user!.systemRole,
            actorIsActive: true,
            requesterUserId: r.employeeProfile.userId,
            managerUserId: r.employeeProfile.managerUserId,
          }),
      });
    });

    return res.status(200).json({
      items,
      total,
      limit: parsed.limit,
      offset: parsed.offset,
    });
  })
);

/**
 * POST /api/overtime/requests/:id/approve
 * Atomic conditional updateMany from pending (409 on race), re-verified eligibility inside tx.
 */
overtimeRouter.post(
  '/requests/:id/approve',
  requirePermission('overtime:decide'),
  validate(approveOvertimeRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid overtimeRequestId format',
      });
    }

    const input = req.body as ApproveOvertimeRequestInput;
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        const existing = await tx.overtimeRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new OvertimeRouteError(404, 'not_found', 'Overtime request not found');
        }

        const actor = await tx.user.findUnique({
          where: { id: req.user!.id },
          select: { id: true, isActive: true, systemRole: true },
        });

        const eligible =
          actor &&
          isUserEligibleLeaveApprover({
            actorUserId: actor.id,
            actorSystemRole: actor.systemRole,
            actorIsActive: actor.isActive,
            requesterUserId: existing.employeeProfile.userId,
            managerUserId: existing.employeeProfile.managerUserId,
          });

        if (!eligible) {
          const isSelf = existing.employeeProfile.userId === req.user!.id;
          throw new OvertimeRouteError(
            403,
            isSelf ? 'self_approval_not_allowed' : 'forbidden',
            isSelf
              ? 'You cannot approve your own overtime request'
              : 'You are not authorized to decide this overtime request'
          );
        }

        const now = new Date();
        const decisionNote =
          input.decisionNote && input.decisionNote.trim().length > 0
            ? input.decisionNote.trim()
            : null;

        const upd = await tx.overtimeRequest.updateMany({
          where: { id, status: 'pending' },
          data: {
            status: 'approved',
            decidedByUserId: actor.id,
            decidedAt: now,
            decisionNote,
          },
        });

        if (upd.count === 0) {
          throw new OvertimeRouteError(
            409,
            'conflict',
            'Overtime request has already been decided or cancelled'
          );
        }

        const hoursNum = fromHundredths(toHundredths(existing.hours));
        const workDateStr = existing.workDate.toISOString().slice(0, 10);

        await tx.auditLog.create({
          data: {
            actorUserId: actor.id,
            action: 'overtime_request.approved',
            entityType: 'OvertimeRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: 'pending',
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: 'approved',
              decidedByUserId: actor.id,
              decidedAt: now.toISOString(),
            },
          },
        });

        if (existing.employeeProfile.user.isActive) {
          const createdNotifs = await createNotifications(tx, [
            {
              userId: existing.employeeProfile.userId,
              actorUserId: actor.id,
              type: NOTIFICATION_TYPES.OVERTIME_REQUEST_APPROVED,
              entityType: 'OvertimeRequest',
              entityId: existing.id,
              payload: {
                overtimeRequestId: existing.id,
                workDate: workDateStr,
                hours: hoursNum,
                compensation: existing.compensation,
                actorUserId: actor.id,
              },
            },
          ]);
          for (const n of createdNotifs) {
            pendingNotifications.push({ userId: n.userId, notificationId: n.id });
          }
        }

        const reloaded = await tx.overtimeRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatOvertimeRequest(updated) });
    } catch (err) {
      if (err instanceof OvertimeRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);

/**
 * POST /api/overtime/requests/:id/reject
 * Atomic rejection requiring decisionNote (1..200 chars).
 */
overtimeRouter.post(
  '/requests/:id/reject',
  requirePermission('overtime:decide'),
  validate(rejectOvertimeRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid overtimeRequestId format',
      });
    }

    const input = req.body as RejectOvertimeRequestInput;
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        const existing = await tx.overtimeRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new OvertimeRouteError(404, 'not_found', 'Overtime request not found');
        }

        const actor = await tx.user.findUnique({
          where: { id: req.user!.id },
          select: { id: true, isActive: true, systemRole: true },
        });

        const eligible =
          actor &&
          isUserEligibleLeaveApprover({
            actorUserId: actor.id,
            actorSystemRole: actor.systemRole,
            actorIsActive: actor.isActive,
            requesterUserId: existing.employeeProfile.userId,
            managerUserId: existing.employeeProfile.managerUserId,
          });

        if (!eligible) {
          const isSelf = existing.employeeProfile.userId === req.user!.id;
          throw new OvertimeRouteError(
            403,
            isSelf ? 'self_approval_not_allowed' : 'forbidden',
            isSelf
              ? 'You cannot reject your own overtime request'
              : 'You are not authorized to decide this overtime request'
          );
        }

        const now = new Date();
        const upd = await tx.overtimeRequest.updateMany({
          where: { id, status: 'pending' },
          data: {
            status: 'rejected',
            decidedByUserId: actor.id,
            decidedAt: now,
            decisionNote: input.decisionNote,
          },
        });

        if (upd.count === 0) {
          throw new OvertimeRouteError(
            409,
            'conflict',
            'Overtime request has already been decided or cancelled'
          );
        }

        const hoursNum = fromHundredths(toHundredths(existing.hours));
        const workDateStr = existing.workDate.toISOString().slice(0, 10);

        await tx.auditLog.create({
          data: {
            actorUserId: actor.id,
            action: 'overtime_request.rejected',
            entityType: 'OvertimeRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: 'pending',
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: 'rejected',
              decidedByUserId: actor.id,
              decidedAt: now.toISOString(),
            },
          },
        });

        if (existing.employeeProfile.user.isActive) {
          const createdNotifs = await createNotifications(tx, [
            {
              userId: existing.employeeProfile.userId,
              actorUserId: actor.id,
              type: NOTIFICATION_TYPES.OVERTIME_REQUEST_REJECTED,
              entityType: 'OvertimeRequest',
              entityId: existing.id,
              payload: {
                overtimeRequestId: existing.id,
                workDate: workDateStr,
                hours: hoursNum,
                compensation: existing.compensation,
                actorUserId: actor.id,
              },
            },
          ]);
          for (const n of createdNotifs) {
            pendingNotifications.push({ userId: n.userId, notificationId: n.id });
          }
        }

        const reloaded = await tx.overtimeRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatOvertimeRequest(updated) });
    } catch (err) {
      if (err instanceof OvertimeRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);

function rejectUnknownCancelBody(req: Request, res: Response): boolean {
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
    res.status(400).json({
      error: 'validation_error',
      message: 'Request body is not supported on cancel',
    });
    return true;
  }
  return false;
}

/**
 * POST /api/overtime/requests/:id/cancel
 * Owner cancels own pending request, or approved request with future workDate (> Kathmandu today).
 */
overtimeRouter.post(
  '/requests/:id/cancel',
  requirePermission('overtime:cancelOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid overtimeRequestId format',
      });
    }

    if (rejectUnknownCancelBody(req, res)) {
      return;
    }

    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        const existing = await tx.overtimeRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new OvertimeRouteError(404, 'not_found', 'Overtime request not found');
        }

        if (existing.employeeProfile.userId !== req.user!.id) {
          throw new OvertimeRouteError(
            403,
            'forbidden',
            'You can only cancel your own overtime requests'
          );
        }

        if (existing.status === 'rejected' || existing.status === 'cancelled') {
          throw new OvertimeRouteError(
            409,
            'conflict',
            'This overtime request cannot be cancelled in its current status'
          );
        }

        const workDateStr = existing.workDate.toISOString().slice(0, 10);
        const ktmTodayStr = getKathmanduDateTime(new Date()).dateStr;

        if (existing.status === 'approved' && workDateStr <= ktmTodayStr) {
          throw new OvertimeRouteError(
            400,
            'cannot_cancel_started_overtime',
            'Approved overtime for today or a past date cannot be cancelled'
          );
        }

        const upd = await tx.overtimeRequest.updateMany({
          where: { id, status: existing.status },
          data: { status: 'cancelled' },
        });

        if (upd.count === 0) {
          throw new OvertimeRouteError(
            409,
            'conflict',
            'Overtime request status changed concurrently; please refresh'
          );
        }

        const hoursNum = fromHundredths(toHundredths(existing.hours));

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'overtime_request.cancelled',
            entityType: 'OvertimeRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: existing.status,
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              status: 'cancelled',
            },
          },
        });

        const approverIds = await getEligibleOvertimeApproverIds(
          tx,
          req.user!.id,
          existing.employeeProfile.managerUserId
        );

        const createdNotifs = await createNotifications(
          tx,
          approverIds.map((recipientId) => ({
            userId: recipientId,
            actorUserId: req.user!.id,
            type: NOTIFICATION_TYPES.OVERTIME_REQUEST_CANCELLED,
            entityType: 'OvertimeRequest',
            entityId: existing.id,
            payload: {
              overtimeRequestId: existing.id,
              workDate: workDateStr,
              hours: hoursNum,
              compensation: existing.compensation,
              actorUserId: req.user!.id,
            },
          }))
        );

        for (const n of createdNotifs) {
          pendingNotifications.push({ userId: n.userId, notificationId: n.id });
        }

        const reloaded = await tx.overtimeRequest.findUnique({
          where: { id },
          include: REQUEST_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatOvertimeRequest(updated) });
    } catch (err) {
      if (err instanceof OvertimeRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);
