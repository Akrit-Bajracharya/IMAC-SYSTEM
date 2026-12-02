import { Router } from 'express';
import { db } from '../db.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  formatHoliday,
  formatLeaveBalance,
  getKathmanduYearDateRange,
  parseStrictYearQuery,
} from '../services/leave.js';

export const leaveRouter = Router();

leaveRouter.use(requireAuth);
leaveRouter.use(requirePasswordChanged);

/**
 * GET /api/leave/balances/my
 * Amendment D: Always derives employeeProfile from req.user!.id.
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
 * Amendment E: Read-only holiday list for all authenticated roles.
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
