import { Router, type Request, type Response } from 'express';
import {
  approveLeaveRequestSchema,
  createLeaveRequestSchema,
  LEAVE_REQUEST_STATUSES,
  rejectLeaveRequestSchema,
  type ApproveLeaveRequestInput,
  type CreateLeaveRequestInput,
  type LeaveRequestStatus,
  type RejectLeaveRequestInput,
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
  computeLeaveRequestDays,
  computeRemainingDays,
  formatHoliday,
  formatLeaveBalance,
  formatLeaveRequest,
  formatLeaveType,
  fromHundredths,
  getKathmanduYearDateRange,
  isUserEligibleLeaveApprover,
  parseCalendarDateUtc,
  parseStrictYearQuery,
  toHundredths,
  validateLeaveRequestDateWindow,
} from '../services/leave.js';

export const leaveRouter = Router();

leaveRouter.use(requireAuth);
leaveRouter.use(requirePasswordChanged);

class LeaveRouteError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string
  ) {
    super(message);
    this.name = 'LeaveRouteError';
  }
}

async function getEligibleApproverIds(
  client: {
    user: {
      findUnique: (args: any) => Promise<{ id: string; isActive: boolean; systemRole: string } | null>;
      findMany: (args: any) => Promise<Array<{ id: string }>>;
    };
  },
  requesterUserId: string,
  managerUserId: string | null | undefined
): Promise<string[]> {
  const recipientIds = new Set<string>();

  const admins = await client.user.findMany({
    where: {
      isActive: true,
      systemRole: { in: ['system_admin', 'hr_admin'] },
      id: { not: requesterUserId },
    },
    select: { id: true },
  });

  for (const admin of admins) {
    recipientIds.add(admin.id);
  }

  // Amendment C: only notify manager if active and NOT a viewer (and not requester)
  if (managerUserId && managerUserId !== requesterUserId) {
    const manager = await client.user.findUnique({
      where: { id: managerUserId },
      select: { id: true, isActive: true, systemRole: true },
    });
    if (manager && manager.isActive && manager.systemRole !== 'viewer') {
      recipientIds.add(manager.id);
    }
  }

  return Array.from(recipientIds);
}

const REQUEST_INCLUDE = {
  leaveType: true,
  decidedByUser: {
    select: {
      id: true,
      displayName: true,
      username: true,
    },
  },
} as const;

const APPROVAL_INCLUDE = {
  leaveType: true,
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

/**
 * GET /api/leave/balances/my
 * Amendment D (Step 13): Always derives employeeProfile from req.user!.id.
 * Returns 200 with an empty items list if the caller has no EmployeeProfile.
 */
leaveRouter.get(
  '/balances/my',
  requirePermission('leaveBalance:readOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictYearQuery(req.query as Record<string, unknown>, ['year']);
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const profile = await db.employeeProfile.findUnique({
      where: { userId: req.user!.id },
      select: { id: true },
    });

    if (!profile) {
      return res.status(200).json({
        year: parsed.year,
        items: [],
      });
    }

    const rows = await db.leaveBalance.findMany({
      where: {
        employeeProfileId: profile.id,
        year: parsed.year,
      },
      include: {
        leaveType: true,
      },
      orderBy: [{ leaveType: { code: 'asc' } }],
    });

    return res.status(200).json({
      year: parsed.year,
      items: rows.map((r) => formatLeaveBalance(r)),
    });
  })
);

/**
 * GET /api/leave/holidays
 * Amendment E (Step 13): Read-only holiday list for all authenticated roles.
 * Allows ONLY the optional `year` query parameter (Kathmandu year date range).
 */
leaveRouter.get(
  '/holidays',
  requirePermission('holiday:read'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictYearQuery(req.query as Record<string, unknown>, ['year']);
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const { startDate, endExclusiveDate } = getKathmanduYearDateRange(parsed.year);
    const rows = await db.holiday.findMany({
      where: {
        date: {
          gte: startDate,
          lt: endExclusiveDate,
        },
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });

    return res.status(200).json({
      year: parsed.year,
      items: rows.map((r) => formatHoliday(r)),
    });
  })
);

/**
 * GET /api/leave/types
 * Lists active leave types for employees requesting leave (viewer excluded per Amendment D).
 */
leaveRouter.get(
  '/types',
  requirePermission('leaveType:readActive'),
  asyncHandler(async (req: AuthRequest, res) => {
    if (Object.keys(req.query).length > 0) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Query parameters are not supported on this endpoint',
      });
    }

    const rows = await db.leaveType.findMany({
      where: { active: true },
      orderBy: [{ code: 'asc' }],
    });

    return res.status(200).json({
      items: rows.map((r) => formatLeaveType(r)),
    });
  })
);

/**
 * GET /api/leave/requests/my
 * Lists the authenticated employee's own leave requests (viewer excluded per Amendment D).
 * Also returns hasProfile and hasEligibleApprover for UI notices/warnings (Amendment E).
 */
leaveRouter.get(
  '/requests/my',
  requirePermission('leaveRequest:readOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    for (const key of Object.keys(req.query)) {
      if (key !== 'status' && key !== 'year') {
        return res.status(400).json({
          error: 'validation_error',
          message: `Unsupported query parameter: ${key}`,
        });
      }
      const val = req.query[key];
      if (val !== undefined && typeof val !== 'string') {
        return res.status(400).json({
          error: 'validation_error',
          message: `Query parameter "${key}" must be a plain string`,
        });
      }
    }

    let statusFilter: LeaveRequestStatus | undefined;
    if (typeof req.query['status'] === 'string') {
      const rawStatus = req.query['status'].trim();
      if (!LEAVE_REQUEST_STATUSES.includes(rawStatus as LeaveRequestStatus)) {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Invalid status query parameter',
        });
      }
      statusFilter = rawStatus as LeaveRequestStatus;
    }

    let yearDateRange: { startDate: Date; endExclusiveDate: Date } | undefined;
    if (req.query['year'] !== undefined) {
      const parsedYear = parseStrictYearQuery(
        { year: req.query['year'] },
        ['year']
      );
      if (!parsedYear.ok) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsedYear.message,
        });
      }
      yearDateRange = getKathmanduYearDateRange(parsedYear.year);
    }

    const profile = await db.employeeProfile.findUnique({
      where: { userId: req.user!.id },
      select: {
        id: true,
        userId: true,
        managerUserId: true,
        workingDaysPerWeek: true,
      },
    });

    if (!profile) {
      return res.status(200).json({
        hasProfile: false,
        hasEligibleApprover: false,
        workingDaysPerWeek: null,
        items: [],
      });
    }

    const eligibleApproverIds = await getEligibleApproverIds(
      db,
      req.user!.id,
      profile.managerUserId
    );

    const rows = await db.leaveRequest.findMany({
      where: {
        employeeProfileId: profile.id,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(yearDateRange
          ? {
              startDate: {
                gte: yearDateRange.startDate,
                lt: yearDateRange.endExclusiveDate,
              },
            }
          : {}),
      },
      include: REQUEST_INCLUDE,
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });

    return res.status(200).json({
      hasProfile: true,
      hasEligibleApprover: eligibleApproverIds.length > 0,
      workingDaysPerWeek: profile.workingDaysPerWeek,
      items: rows.map((r) => formatLeaveRequest(r)),
    });
  })
);

/**
 * POST /api/leave/requests
 * Submits a leave request. Server computes working days in Kathmandu calendar.
 * Takes a FOR UPDATE row lock on EmployeeProfile inside the transaction (Amendment B).
 */
leaveRouter.post(
  '/requests',
  requirePermission('leaveRequest:create'),
  validate(createLeaveRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as CreateLeaveRequestInput;

    const windowCheck = validateLeaveRequestDateWindow(input.startDate, input.endDate);
    if (!windowCheck.ok) {
      return res.status(400).json({
        error: windowCheck.error,
        message: windowCheck.message,
      });
    }

    const profile = await db.employeeProfile.findUnique({
      where: { userId: req.user!.id },
      select: {
        id: true,
        userId: true,
        managerUserId: true,
        workingDaysPerWeek: true,
      },
    });

    if (!profile) {
      return res.status(400).json({
        error: 'no_employee_profile',
        message: 'An employee profile is required to submit a leave request',
      });
    }

    const leaveType = await db.leaveType.findUnique({
      where: { id: input.leaveTypeId },
    });

    if (!leaveType) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Leave type not found',
      });
    }

    if (!leaveType.active) {
      return res.status(400).json({
        error: 'inactive_leave_type',
        message: 'This leave type is inactive and cannot be requested',
      });
    }

    const startUtc = parseCalendarDateUtc(input.startDate);
    const endUtc = parseCalendarDateUtc(input.endDate);

    // Amendment F: exclude ONLY non-optional holidays (optional: false)
    const holidays = await db.holiday.findMany({
      where: {
        optional: false,
        date: {
          gte: startUtc,
          lte: endUtc,
        },
      },
      select: { date: true },
    });

    const holidayDates = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));

    const daysResult = computeLeaveRequestDays({
      startDateStr: input.startDate,
      endDateStr: input.endDate,
      startHalf: input.startHalf,
      endHalf: input.endHalf,
      allowsHalfDay: leaveType.allowsHalfDay,
      workingDaysPerWeek: profile.workingDaysPerWeek,
      holidayDates,
    });

    if (!daysResult.ok) {
      return res.status(400).json({
        error: daysResult.error,
        message: daysResult.message,
      });
    }

    const requestYear = parseInt(input.startDate.slice(0, 4), 10);
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const created = await db.$transaction(async (tx) => {
        // Amendment B: acquire row lock on EmployeeProfile before overlap check & insert
        await tx.$queryRaw`SELECT id FROM "EmployeeProfile" WHERE id = ${profile.id} FOR UPDATE`;

        const overlapping = await tx.leaveRequest.findFirst({
          where: {
            employeeProfileId: profile.id,
            status: { in: ['pending', 'approved'] },
            startDate: { lte: endUtc },
            endDate: { gte: startUtc },
          },
          select: { id: true },
        });

        if (overlapping) {
          throw new LeaveRouteError(
            409,
            'leave_overlap',
            'Leave request overlaps with an existing pending or approved request'
          );
        }

        if (leaveType.preventNegativeBalance) {
          const bal = await tx.leaveBalance.findUnique({
            where: {
              employeeProfileId_leaveTypeId_year: {
                employeeProfileId: profile.id,
                leaveTypeId: leaveType.id,
                year: requestYear,
              },
            },
          });

          const remaining = bal
            ? computeRemainingDays(bal.allocated, bal.adjusted, bal.used)
            : 0;
          const projectedHundredths = toHundredths(remaining) - toHundredths(daysResult.days);
          if (projectedHundredths < 0) {
            throw new LeaveRouteError(
              400,
              'insufficient_leave_balance',
              'Insufficient remaining leave balance for this leave type'
            );
          }
        }

        const saved = await tx.leaveRequest.create({
          data: {
            employeeProfileId: profile.id,
            leaveTypeId: leaveType.id,
            startDate: startUtc,
            endDate: endUtc,
            startHalf: input.startHalf,
            endHalf: input.endHalf,
            days: daysResult.days,
            reason: input.reason,
            status: 'pending',
          },
          include: REQUEST_INCLUDE,
        });

        // Audit snapshot MUST NEVER include reason text
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'leave_request.submitted',
            entityType: 'LeaveRequest',
            entityId: saved.id,
            ipAddress: req.ip,
            afterSnapshot: {
              employeeProfileId: profile.id,
              leaveTypeId: leaveType.id,
              leaveTypeCode: leaveType.code,
              leaveTypeName: leaveType.name,
              startDate: input.startDate,
              endDate: input.endDate,
              startHalf: input.startHalf,
              endHalf: input.endHalf,
              days: daysResult.days,
              status: 'pending',
            },
          },
        });

        const approverIds = await getEligibleApproverIds(
          tx,
          req.user!.id,
          profile.managerUserId
        );

        const createdNotifs = await createNotifications(
          tx,
          approverIds.map((recipientId) => ({
            userId: recipientId,
            actorUserId: req.user!.id,
            type: NOTIFICATION_TYPES.LEAVE_REQUEST_SUBMITTED,
            entityType: 'LeaveRequest',
            entityId: saved.id,
            payload: {
              leaveRequestId: saved.id,
              leaveTypeCode: leaveType.code,
              startDate: input.startDate,
              endDate: input.endDate,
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
      return res.status(201).json({ request: formatLeaveRequest(created) });
    } catch (err) {
      if (err instanceof LeaveRouteError) {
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
 * GET /api/leave/requests/approvals
 * Lists leave requests visible to an approver (or all active staff for admins).
 * Amendment I: excludes inactive requesters from the approvals list.
 */
leaveRouter.get(
  '/requests/approvals',
  requirePermission('leaveRequest:readApprovals'),
  asyncHandler(async (req: AuthRequest, res) => {
    for (const key of Object.keys(req.query)) {
      if (key !== 'status') {
        return res.status(400).json({
          error: 'validation_error',
          message: `Unsupported query parameter: ${key}`,
        });
      }
      if (req.query[key] !== undefined && typeof req.query[key] !== 'string') {
        return res.status(400).json({
          error: 'validation_error',
          message: `Query parameter "${key}" must be a plain string`,
        });
      }
    }

    let statusFilter: LeaveRequestStatus | 'all' = 'pending';
    if (typeof req.query['status'] === 'string') {
      const raw = req.query['status'].trim();
      if (raw !== 'all' && !LEAVE_REQUEST_STATUSES.includes(raw as LeaveRequestStatus)) {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Invalid status query parameter',
        });
      }
      statusFilter = raw as LeaveRequestStatus | 'all';
    }

    const isAdmin =
      req.user!.systemRole === 'system_admin' || req.user!.systemRole === 'hr_admin';

    const rows = await db.leaveRequest.findMany({
      where: {
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        employeeProfile: {
          // Amendment I: exclude inactive requesters
          user: { isActive: true },
          ...(!isAdmin ? { managerUserId: req.user!.id } : {}),
        },
      },
      include: APPROVAL_INCLUDE,
      orderBy: [{ createdAt: 'asc' }],
    });

    return res.status(200).json({
      items: rows.map((r) =>
        formatLeaveRequest(r, {
          canDecide:
            r.status === 'pending' &&
            isUserEligibleLeaveApprover({
              actorUserId: req.user!.id,
              actorSystemRole: req.user!.systemRole,
              actorIsActive: true,
              requesterUserId: r.employeeProfile.userId,
              managerUserId: r.employeeProfile.managerUserId,
            }),
        })
      ),
    });
  })
);

/**
 * POST /api/leave/requests/:id/approve
 * Atomic approval: conditional updateMany from pending, atomic LeaveBalance.used increment,
 * preventNegativeBalance check on returned row (throws to roll back), audit log, and notification.
 */
leaveRouter.post(
  '/requests/:id/approve',
  requirePermission('leaveRequest:decide'),
  validate(approveLeaveRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid leaveRequestId format',
      });
    }

    const input = req.body as ApproveLeaveRequestInput;
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        // Amendment C: re-load request & actor inside transaction and re-verify eligibility
        const existing = await tx.leaveRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new LeaveRouteError(404, 'not_found', 'Leave request not found');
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
          throw new LeaveRouteError(
            403,
            isSelf ? 'self_approval_not_allowed' : 'forbidden',
            isSelf
              ? 'You cannot approve your own leave request'
              : 'You are not authorized to decide this leave request'
          );
        }

        const now = new Date();
        const decisionNote =
          input.decisionNote && input.decisionNote.trim().length > 0
            ? input.decisionNote.trim()
            : null;

        const upd = await tx.leaveRequest.updateMany({
          where: { id, status: 'pending' },
          data: {
            status: 'approved',
            decidedByUserId: actor.id,
            decidedAt: now,
            decisionNote,
          },
        });

        if (upd.count === 0) {
          throw new LeaveRouteError(
            409,
            'conflict',
            'Leave request has already been decided or cancelled'
          );
        }

        // Amendment A: atomic increment on LeaveBalance.used (never read-modify-write)
        const daysNum = fromHundredths(toHundredths(existing.days));
        const year = existing.startDate.getUTCFullYear();

        const savedBalance = await tx.leaveBalance.upsert({
          where: {
            employeeProfileId_leaveTypeId_year: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              year,
            },
          },
          create: {
            employeeProfileId: existing.employeeProfileId,
            leaveTypeId: existing.leaveTypeId,
            year,
            allocated: 0,
            adjusted: 0,
            used: daysNum,
          },
          update: {
            used: { increment: daysNum },
          },
        });

        const remaining = computeRemainingDays(
          savedBalance.allocated,
          savedBalance.adjusted,
          savedBalance.used
        );

        if (existing.leaveType.preventNegativeBalance && toHundredths(remaining) < 0) {
          throw new LeaveRouteError(
            400,
            'insufficient_leave_balance',
            'Insufficient remaining leave balance for this leave type'
          );
        }

        const startDateStr = existing.startDate.toISOString().slice(0, 10);
        const endDateStr = existing.endDate.toISOString().slice(0, 10);

        await tx.auditLog.create({
          data: {
            actorUserId: actor.id,
            action: 'leave_request.approved',
            entityType: 'LeaveRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
              status: 'pending',
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
              status: 'approved',
              decidedByUserId: actor.id,
              decidedAt: now.toISOString(),
              used: fromHundredths(toHundredths(savedBalance.used)),
              remaining,
            },
          },
        });

        if (existing.employeeProfile.user.isActive) {
          const createdNotifs = await createNotifications(tx, [
            {
              userId: existing.employeeProfile.userId,
              actorUserId: actor.id,
              type: NOTIFICATION_TYPES.LEAVE_REQUEST_APPROVED,
              entityType: 'LeaveRequest',
              entityId: existing.id,
              payload: {
                leaveRequestId: existing.id,
                leaveTypeCode: existing.leaveType.code,
                startDate: startDateStr,
                endDate: endDateStr,
                actorUserId: actor.id,
              },
            },
          ]);
          for (const n of createdNotifs) {
            pendingNotifications.push({ userId: n.userId, notificationId: n.id });
          }
        }

        const reloaded = await tx.leaveRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatLeaveRequest(updated) });
    } catch (err) {
      if (err instanceof LeaveRouteError) {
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
 * POST /api/leave/requests/:id/reject
 * Atomic rejection requiring a decision note (1..200 chars).
 */
leaveRouter.post(
  '/requests/:id/reject',
  requirePermission('leaveRequest:decide'),
  validate(rejectLeaveRequestSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid leaveRequestId format',
      });
    }

    const input = req.body as RejectLeaveRequestInput;
    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        const existing = await tx.leaveRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new LeaveRouteError(404, 'not_found', 'Leave request not found');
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
          throw new LeaveRouteError(
            403,
            isSelf ? 'self_approval_not_allowed' : 'forbidden',
            isSelf
              ? 'You cannot reject your own leave request'
              : 'You are not authorized to decide this leave request'
          );
        }

        const now = new Date();
        const upd = await tx.leaveRequest.updateMany({
          where: { id, status: 'pending' },
          data: {
            status: 'rejected',
            decidedByUserId: actor.id,
            decidedAt: now,
            decisionNote: input.decisionNote,
          },
        });

        if (upd.count === 0) {
          throw new LeaveRouteError(
            409,
            'conflict',
            'Leave request has already been decided or cancelled'
          );
        }

        const daysNum = fromHundredths(toHundredths(existing.days));
        const startDateStr = existing.startDate.toISOString().slice(0, 10);
        const endDateStr = existing.endDate.toISOString().slice(0, 10);

        await tx.auditLog.create({
          data: {
            actorUserId: actor.id,
            action: 'leave_request.rejected',
            entityType: 'LeaveRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
              status: 'pending',
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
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
              type: NOTIFICATION_TYPES.LEAVE_REQUEST_REJECTED,
              entityType: 'LeaveRequest',
              entityId: existing.id,
              payload: {
                leaveRequestId: existing.id,
                leaveTypeCode: existing.leaveType.code,
                startDate: startDateStr,
                endDate: endDateStr,
                actorUserId: actor.id,
              },
            },
          ]);
          for (const n of createdNotifs) {
            pendingNotifications.push({ userId: n.userId, notificationId: n.id });
          }
        }

        const reloaded = await tx.leaveRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatLeaveRequest(updated) });
    } catch (err) {
      if (err instanceof LeaveRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);

function RejectUnknownCancelBody(req: Request, res: Response): boolean {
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
 * POST /api/leave/requests/:id/cancel
 * Employee cancels own pending request, or own approved future request (startDate > Kathmandu today).
 * Atomically decrements LeaveBalance.used when cancelling an approved future request.
 */
leaveRouter.post(
  '/requests/:id/cancel',
  requirePermission('leaveRequest:cancelOwn'),
  asyncHandler(async (req: AuthRequest, res) => {
    const id = req.params['id'] ?? '';
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid leaveRequestId format',
      });
    }

    if (RejectUnknownCancelBody(req, res)) {
      return;
    }

    const pendingNotifications: PendingStreamNotification[] = [];

    try {
      const updated = await db.$transaction(async (tx) => {
        const existing = await tx.leaveRequest.findUnique({
          where: { id },
          include: APPROVAL_INCLUDE,
        });

        if (!existing) {
          throw new LeaveRouteError(404, 'not_found', 'Leave request not found');
        }

        if (existing.employeeProfile.userId !== req.user!.id) {
          throw new LeaveRouteError(
            403,
            'forbidden',
            'You can only cancel your own leave requests'
          );
        }

        if (existing.status === 'rejected' || existing.status === 'cancelled') {
          throw new LeaveRouteError(
            409,
            'conflict',
            'This leave request cannot be cancelled in its current status'
          );
        }

        const startDateStr = existing.startDate.toISOString().slice(0, 10);
        const endDateStr = existing.endDate.toISOString().slice(0, 10);
        const ktmTodayStr = getKathmanduDateTime(new Date()).dateStr;

        if (existing.status === 'approved' && startDateStr <= ktmTodayStr) {
          throw new LeaveRouteError(
            400,
            'cannot_cancel_started_leave',
            'Approved leave that has already started cannot be cancelled'
          );
        }

        const upd = await tx.leaveRequest.updateMany({
          where: { id, status: existing.status },
          data: { status: 'cancelled' },
        });

        if (upd.count === 0) {
          throw new LeaveRouteError(
            409,
            'conflict',
            'Leave request status changed concurrently; please refresh'
          );
        }

        const daysNum = fromHundredths(toHundredths(existing.days));
        let restoredUsed: number | undefined;
        let restoredRemaining: number | undefined;

        if (existing.status === 'approved') {
          const year = existing.startDate.getUTCFullYear();
          const savedBalance = await tx.leaveBalance.update({
            where: {
              employeeProfileId_leaveTypeId_year: {
                employeeProfileId: existing.employeeProfileId,
                leaveTypeId: existing.leaveTypeId,
                year,
              },
            },
            data: {
              used: { decrement: daysNum },
            },
          });

          restoredUsed = fromHundredths(toHundredths(savedBalance.used));
          restoredRemaining = computeRemainingDays(
            savedBalance.allocated,
            savedBalance.adjusted,
            savedBalance.used
          );
        }

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'leave_request.cancelled',
            entityType: 'LeaveRequest',
            entityId: existing.id,
            ipAddress: req.ip,
            beforeSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
              status: existing.status,
            },
            afterSnapshot: {
              employeeProfileId: existing.employeeProfileId,
              leaveTypeId: existing.leaveTypeId,
              leaveTypeCode: existing.leaveType.code,
              leaveTypeName: existing.leaveType.name,
              startDate: startDateStr,
              endDate: endDateStr,
              days: daysNum,
              status: 'cancelled',
              ...(restoredUsed !== undefined ? { used: restoredUsed } : {}),
              ...(restoredRemaining !== undefined ? { remaining: restoredRemaining } : {}),
            },
          },
        });

        const approverIds = await getEligibleApproverIds(
          tx,
          req.user!.id,
          existing.employeeProfile.managerUserId
        );

        const createdNotifs = await createNotifications(
          tx,
          approverIds.map((recipientId) => ({
            userId: recipientId,
            actorUserId: req.user!.id,
            type: NOTIFICATION_TYPES.LEAVE_REQUEST_CANCELLED,
            entityType: 'LeaveRequest',
            entityId: existing.id,
            payload: {
              leaveRequestId: existing.id,
              leaveTypeCode: existing.leaveType.code,
              startDate: startDateStr,
              endDate: endDateStr,
              actorUserId: req.user!.id,
            },
          }))
        );

        for (const n of createdNotifs) {
          pendingNotifications.push({ userId: n.userId, notificationId: n.id });
        }

        const reloaded = await tx.leaveRequest.findUnique({
          where: { id },
          include: REQUEST_INCLUDE,
        });
        return reloaded!;
      });

      await publishAfterCommit(pendingNotifications);
      return res.status(200).json({ request: formatLeaveRequest(updated) });
    } catch (err) {
      if (err instanceof LeaveRouteError) {
        return res.status(err.statusCode).json({
          error: err.errorCode,
          message: err.message,
        });
      }
      throw err;
    }
  })
);
