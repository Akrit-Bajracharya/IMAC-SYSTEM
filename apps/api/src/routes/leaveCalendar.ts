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
  addCalendarDays,
  formatHoliday,
  parseCalendarDateUtc,
} from '../services/leave.js';
import { getKathmanduDateTime, isWorkingDayForProfile } from '../services/workLogReminder.js';

export const leaveCalendarRouter = Router();

leaveCalendarRouter.use(requireAuth);
leaveCalendarRouter.use(requirePasswordChanged);

export interface TeamCalendarEntry {
  employeeProfileId: string;
  displayName: string;
  isOwn: boolean;
  isHalfDay: boolean;
  leaveTypeCode?: string;
  leaveTypeName?: string;
}

export interface TeamCalendarDay {
  date: string;
  approvedCount: number;
  holidays: Array<{
    id: string;
    date: string;
    name: string;
    optional: boolean;
  }>;
  entries: TeamCalendarEntry[];
}

export function parseStrictCalendarMonthQuery(
  query: Record<string, unknown>,
  now: Date = new Date()
):
  | {
      ok: true;
      month: string;
      year: number;
      monthNum: number;
      daysInMonth: number;
      monthStartStr: string;
      monthEndStr: string;
    }
  | { ok: false; message: string } {
  for (const [key, val] of Object.entries(query)) {
    if (key !== 'month') {
      return { ok: false, message: `Unsupported query parameter: ${key}` };
    }
    if (val !== undefined && typeof val !== 'string') {
      return { ok: false, message: 'Query parameter "month" must be a plain string' };
    }
  }

  const ktmTodayStr = getKathmanduDateTime(now).dateStr;
  const curYear = parseInt(ktmTodayStr.slice(0, 4), 10);
  const curMonth = parseInt(ktmTodayStr.slice(5, 7), 10);

  const rawMonth = query['month'];
  const monthStr =
    typeof rawMonth === 'string' ? rawMonth.trim() : ktmTodayStr.slice(0, 7);

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr)) {
    return {
      ok: false,
      message: 'Query parameter "month" must be in YYYY-MM format',
    };
  }

  const reqYear = parseInt(monthStr.slice(0, 4), 10);
  const reqMonth = parseInt(monthStr.slice(5, 7), 10);
  const monthDiff = reqYear * 12 + (reqMonth - 1) - (curYear * 12 + (curMonth - 1));

  if (monthDiff < -12 || monthDiff > 12) {
    return {
      ok: false,
      message: 'Requested month must be within 12 months back and 12 months ahead (Asia/Kathmandu)',
    };
  }

  const daysInMonth = new Date(Date.UTC(reqYear, reqMonth, 0)).getUTCDate();
  const monthStartStr = `${monthStr}-01`;
  const monthEndStr = `${monthStr}-${String(daysInMonth).padStart(2, '0')}`;

  return {
    ok: true,
    month: monthStr,
    year: reqYear,
    monthNum: reqMonth,
    daysInMonth,
    monthStartStr,
    monthEndStr,
  };
}

/**
 * GET /api/leave/calendar?month=YYYY-MM
 * Returns per-day approved leave counts plus display names visible to the caller,
 * and holiday dates in that month.
 * Never returns reason, decision note, or leave type for other employees.
 */
leaveCalendarRouter.get(
  '/calendar',
  requirePermission('leaveCalendar:read'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictCalendarMonthQuery(
      req.query as Record<string, unknown>
    );
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const monthStartUtc = parseCalendarDateUtc(parsed.monthStartStr);
    const monthEndUtc = parseCalendarDateUtc(parsed.monthEndStr);

    const [approvedRequests, holidayRows] = await Promise.all([
      db.leaveRequest.findMany({
        where: {
          status: 'approved',
          startDate: { lte: monthEndUtc },
          endDate: { gte: monthStartUtc },
          employeeProfile: {
            user: { isActive: true },
          },
        },
        select: {
          id: true,
          employeeProfileId: true,
          startDate: true,
          endDate: true,
          startHalf: true,
          endHalf: true,
          leaveType: {
            select: {
              code: true,
              name: true,
            },
          },
          employeeProfile: {
            select: {
              id: true,
              userId: true,
              managerUserId: true,
              workingDaysPerWeek: true,
              user: {
                select: {
                  id: true,
                  displayName: true,
                  isActive: true,
                },
              },
            },
          },
        },
      }),
      db.holiday.findMany({
        where: {
          date: {
            gte: monthStartUtc,
            lte: monthEndUtc,
          },
        },
        orderBy: [{ date: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          date: true,
          name: true,
          optional: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    const holidays = holidayRows.map((h) => formatHoliday(h));
    const nonOptionalHolidayDates = new Set<string>(
      holidays.filter((h) => !h.optional).map((h) => h.date)
    );

    const daysByDate = new Map<string, TeamCalendarDay>();
    let cur = parsed.monthStartStr;
    while (cur <= parsed.monthEndStr) {
      daysByDate.set(cur, {
        date: cur,
        approvedCount: 0,
        holidays: [],
        entries: [],
      });
      cur = addCalendarDays(cur, 1);
    }

    for (const h of holidays) {
      const day = daysByDate.get(h.date);
      if (day) {
        day.holidays.push({
          id: h.id,
          date: h.date,
          name: h.name,
          optional: h.optional,
        });
      }
    }

    const caller = req.user!;
    const isAdminOrHr =
      caller.systemRole === 'system_admin' || caller.systemRole === 'hr_admin';

    for (const row of approvedRequests) {
      const reqStartStr = row.startDate.toISOString().slice(0, 10);
      const reqEndStr = row.endDate.toISOString().slice(0, 10);
      const overlapStart =
        reqStartStr > parsed.monthStartStr ? reqStartStr : parsed.monthStartStr;
      const overlapEnd =
        reqEndStr < parsed.monthEndStr ? reqEndStr : parsed.monthEndStr;

      const isOwn = row.employeeProfile.userId === caller.id;
      const canSeePerson =
        isOwn ||
        isAdminOrHr ||
        row.employeeProfile.managerUserId === caller.id;
      const workingDaysPerWeek = row.employeeProfile.workingDaysPerWeek ?? 5;

      let dStr = overlapStart;
      while (dStr <= overlapEnd) {
        const [y, m, d] = dStr.split('-').map((n) => parseInt(n, 10));
        const dayOfWeek = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
        const isWorking =
          isWorkingDayForProfile(dayOfWeek, workingDaysPerWeek) &&
          !nonOptionalHolidayDates.has(dStr);

        if (isWorking) {
          const day = daysByDate.get(dStr);
          if (day) {
            day.approvedCount += 1;
            if (canSeePerson) {
              const isHalfDay =
                (dStr === reqStartStr && row.startHalf) ||
                (dStr === reqEndStr && row.endHalf);
              const entry: TeamCalendarEntry = {
                employeeProfileId: row.employeeProfileId,
                displayName: row.employeeProfile.user.displayName,
                isOwn,
                isHalfDay,
                ...(isOwn
                  ? {
                      leaveTypeCode: row.leaveType.code,
                      leaveTypeName: row.leaveType.name,
                    }
                  : {}),
              };
              day.entries.push(entry);
            }
          }
        }

        dStr = addCalendarDays(dStr, 1);
      }
    }

    const days = Array.from(daysByDate.values()).map((day) => ({
      ...day,
      entries: day.entries.sort((a, b) =>
        a.displayName.localeCompare(b.displayName)
      ),
    }));

    return res.status(200).json({
      month: parsed.month,
      daysInMonth: parsed.daysInMonth,
      holidays: holidays.map((h) => ({
        id: h.id,
        date: h.date,
        name: h.name,
        optional: h.optional,
      })),
      days,
    });
  })
);
