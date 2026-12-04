import { Router } from 'express';
import { db } from '../../db.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import {
  addCalendarDays,
  computeRemainingDays,
  fromHundredths,
  getKathmanduYearDateRange,
  parseCalendarDateUtc,
  parseStrictYearQuery,
  toHundredths,
} from '../../services/leave.js';
import { getKathmanduWeekRange } from '../../services/overtime.js';
import { getKathmanduDateTime } from '../../services/workLogReminder.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OVERTIME_REPORT_DAYS = 366;

export const adminLeaveReportRouter = Router();
adminLeaveReportRouter.use(requireAuth);
adminLeaveReportRouter.use(requirePasswordChanged);

export const adminOvertimeReportRouter = Router();
adminOvertimeReportRouter.use(requireAuth);
adminOvertimeReportRouter.use(requirePasswordChanged);

function isStrictCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = parseCalendarDateUtc(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseStrictOvertimeReportRange(
  query: Record<string, unknown>,
  now: Date = new Date()
):
  | { ok: true; from: string; to: string; fromUtc: Date; toUtc: Date }
  | { ok: false; message: string } {
  for (const [key, val] of Object.entries(query)) {
    if (key !== 'from' && key !== 'to') {
      return { ok: false, message: `Unsupported query parameter: ${key}` };
    }
    if (val !== undefined && typeof val !== 'string') {
      return { ok: false, message: `Query parameter "${key}" must be a plain string` };
    }
  }

  const rawFrom = query['from'];
  const rawTo = query['to'];

  if (rawFrom === undefined && rawTo === undefined) {
    const ktmToday = getKathmanduDateTime(now).dateStr;
    const defaultFrom = addCalendarDays(ktmToday, -29);
    return {
      ok: true,
      from: defaultFrom,
      to: ktmToday,
      fromUtc: parseCalendarDateUtc(defaultFrom),
      toUtc: parseCalendarDateUtc(ktmToday),
    };
  }

  if (typeof rawFrom !== 'string' || typeof rawTo !== 'string') {
    return {
      ok: false,
      message: 'Both "from" and "to" query parameters must be provided together',
    };
  }

  const from = rawFrom.trim();
  const to = rawTo.trim();

  if (!isStrictCalendarDate(from) || !isStrictCalendarDate(to)) {
    return {
      ok: false,
      message: 'Query parameters "from" and "to" must be valid YYYY-MM-DD dates',
    };
  }

  if (to < from) {
    return {
      ok: false,
      message: '"to" date must be on or after "from" date',
    };
  }

  const fromUtc = parseCalendarDateUtc(from);
  const toUtc = parseCalendarDateUtc(to);
  const inclusiveDays = Math.round((toUtc.getTime() - fromUtc.getTime()) / DAY_MS) + 1;

  if (inclusiveDays > MAX_OVERTIME_REPORT_DAYS) {
    return {
      ok: false,
      message: `Date range cannot exceed ${MAX_OVERTIME_REPORT_DAYS} days`,
    };
  }

  return { ok: true, from, to, fromUtc, toUtc };
}

/**
 * GET /api/admin/leave/report?year=YYYY
 * HR/System Admin report returning per-leave-type approved days & status counts,
 * and per-employee allocated vs used leave balances. Never selects or returns reason text.
 */
adminLeaveReportRouter.get(
  '/report',
  requirePermission('leaveReport:read'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictYearQuery(req.query as Record<string, unknown>, ['year']);
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const { startDate, endExclusiveDate } = getKathmanduYearDateRange(parsed.year);

    const [leaveTypes, requests, balances] = await Promise.all([
      db.leaveType.findMany({
        orderBy: [{ code: 'asc' }],
        select: {
          id: true,
          code: true,
          name: true,
          paid: true,
          active: true,
        },
      }),
      db.leaveRequest.findMany({
        where: {
          startDate: {
            gte: startDate,
            lt: endExclusiveDate,
          },
        },
        select: {
          leaveTypeId: true,
          status: true,
          days: true,
        },
      }),
      db.leaveBalance.findMany({
        where: {
          year: parsed.year,
          employeeProfile: {
            user: { isActive: true },
          },
        },
        orderBy: [{ employeeProfileId: 'asc' }],
        select: {
          employeeProfileId: true,
          leaveTypeId: true,
          allocated: true,
          adjusted: true,
          used: true,
          leaveType: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          employeeProfile: {
            select: {
              id: true,
              employeeCode: true,
              department: true,
              user: {
                select: {
                  displayName: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const typeMap = new Map<
      string,
      {
        leaveTypeId: string;
        code: string;
        name: string;
        paid: boolean;
        active: boolean;
        approvedDaysCents: number;
        countsByStatus: {
          pending: number;
          approved: number;
          rejected: number;
          cancelled: number;
        };
      }
    >();

    for (const lt of leaveTypes) {
      typeMap.set(lt.id, {
        leaveTypeId: lt.id,
        code: lt.code,
        name: lt.name,
        paid: lt.paid,
        active: lt.active,
        approvedDaysCents: 0,
        countsByStatus: {
          pending: 0,
          approved: 0,
          rejected: 0,
          cancelled: 0,
        },
      });
    }

    for (const r of requests) {
      const bucket = typeMap.get(r.leaveTypeId);
      if (!bucket) continue;
      if (r.status === 'approved') {
        bucket.approvedDaysCents += toHundredths(r.days);
        bucket.countsByStatus.approved += 1;
      } else if (r.status === 'pending') {
        bucket.countsByStatus.pending += 1;
      } else if (r.status === 'rejected') {
        bucket.countsByStatus.rejected += 1;
      } else if (r.status === 'cancelled') {
        bucket.countsByStatus.cancelled += 1;
      }
    }

    const byLeaveType = Array.from(typeMap.values()).map((b) => ({
      leaveTypeId: b.leaveTypeId,
      code: b.code,
      name: b.name,
      paid: b.paid,
      active: b.active,
      approvedDays: fromHundredths(b.approvedDaysCents),
      countsByStatus: b.countsByStatus,
    }));

    const empMap = new Map<
      string,
      {
        employeeProfileId: string;
        displayName: string;
        employeeCode: string;
        department: string | null;
        allocatedCents: number;
        adjustedCents: number;
        usedCents: number;
        balances: Array<{
          leaveTypeId: string;
          leaveTypeCode: string;
          leaveTypeName: string;
          allocated: number;
          adjusted: number;
          used: number;
          remaining: number;
        }>;
      }
    >();

    for (const b of balances) {
      let emp = empMap.get(b.employeeProfileId);
      if (!emp) {
        emp = {
          employeeProfileId: b.employeeProfileId,
          displayName: b.employeeProfile.user.displayName,
          employeeCode: b.employeeProfile.employeeCode,
          department: b.employeeProfile.department,
          allocatedCents: 0,
          adjustedCents: 0,
          usedCents: 0,
          balances: [],
        };
        empMap.set(b.employeeProfileId, emp);
      }

      const allocCents = toHundredths(b.allocated);
      const adjCents = toHundredths(b.adjusted);
      const usedCents = toHundredths(b.used);

      emp.allocatedCents += allocCents;
      emp.adjustedCents += adjCents;
      emp.usedCents += usedCents;

      emp.balances.push({
        leaveTypeId: b.leaveTypeId,
        leaveTypeCode: b.leaveType.code,
        leaveTypeName: b.leaveType.name,
        allocated: fromHundredths(allocCents),
        adjusted: fromHundredths(adjCents),
        used: fromHundredths(usedCents),
        remaining: computeRemainingDays(allocCents / 100, adjCents / 100, usedCents / 100),
      });
    }

    const byEmployee = Array.from(empMap.values())
      .map((emp) => ({
        employeeProfileId: emp.employeeProfileId,
        displayName: emp.displayName,
        employeeCode: emp.employeeCode,
        department: emp.department,
        totalAllocated: fromHundredths(emp.allocatedCents),
        totalAdjusted: fromHundredths(emp.adjustedCents),
        totalUsed: fromHundredths(emp.usedCents),
        totalRemaining: fromHundredths(emp.allocatedCents + emp.adjustedCents - emp.usedCents),
        balances: emp.balances.sort((a, b) =>
          a.leaveTypeCode.localeCompare(b.leaveTypeCode)
        ),
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return res.status(200).json({
      year: parsed.year,
      byLeaveType,
      byEmployee,
    });
  })
);

/**
 * GET /api/admin/overtime/report?from=&to=
 * HR/System Admin report returning approved overtime hours per employee and per week,
 * split by compensation (paid vs compensatory). Max 366 days. Never returns reason text.
 */
adminOvertimeReportRouter.get(
  '/report',
  requirePermission('overtimeReport:read'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictOvertimeReportRange(
      req.query as Record<string, unknown>
    );
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const rows = await db.overtimeRequest.findMany({
      where: {
        status: 'approved',
        workDate: {
          gte: parsed.fromUtc,
          lte: parsed.toUtc,
        },
        employeeProfile: {
          user: { isActive: true },
        },
      },
      orderBy: [{ workDate: 'asc' }],
      select: {
        employeeProfileId: true,
        workDate: true,
        hours: true,
        compensation: true,
        employeeProfile: {
          select: {
            id: true,
            employeeCode: true,
            department: true,
            user: {
              select: {
                displayName: true,
              },
            },
          },
        },
      },
    });

    let totalPaidCents = 0;
    let totalCompCents = 0;

    const empMap = new Map<
      string,
      {
        employeeProfileId: string;
        displayName: string;
        employeeCode: string;
        department: string | null;
        paidCents: number;
        compCents: number;
        requestCount: number;
      }
    >();

    const weekMap = new Map<
      string,
      {
        weekStart: string;
        weekEnd: string;
        paidCents: number;
        compCents: number;
        requestCount: number;
      }
    >();

    for (const row of rows) {
      const hoursCents = toHundredths(row.hours);
      const isPaid = row.compensation === 'paid';
      if (isPaid) totalPaidCents += hoursCents;
      else totalCompCents += hoursCents;

      let emp = empMap.get(row.employeeProfileId);
      if (!emp) {
        emp = {
          employeeProfileId: row.employeeProfileId,
          displayName: row.employeeProfile.user.displayName,
          employeeCode: row.employeeProfile.employeeCode,
          department: row.employeeProfile.department,
          paidCents: 0,
          compCents: 0,
          requestCount: 0,
        };
        empMap.set(row.employeeProfileId, emp);
      }
      if (isPaid) emp.paidCents += hoursCents;
      else emp.compCents += hoursCents;
      emp.requestCount += 1;

      const workDateStr = row.workDate.toISOString().slice(0, 10);
      const { weekStartStr, weekEndStr } = getKathmanduWeekRange(workDateStr);
      let wk = weekMap.get(weekStartStr);
      if (!wk) {
        wk = {
          weekStart: weekStartStr,
          weekEnd: weekEndStr,
          paidCents: 0,
          compCents: 0,
          requestCount: 0,
        };
        weekMap.set(weekStartStr, wk);
      }
      if (isPaid) wk.paidCents += hoursCents;
      else wk.compCents += hoursCents;
      wk.requestCount += 1;
    }

    const byEmployee = Array.from(empMap.values())
      .map((e) => ({
        employeeProfileId: e.employeeProfileId,
        displayName: e.displayName,
        employeeCode: e.employeeCode,
        department: e.department,
        paidHours: fromHundredths(e.paidCents),
        compensatoryHours: fromHundredths(e.compCents),
        totalHours: fromHundredths(e.paidCents + e.compCents),
        requestCount: e.requestCount,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    const byWeek = Array.from(weekMap.values())
      .map((w) => ({
        weekStart: w.weekStart,
        weekEnd: w.weekEnd,
        paidHours: fromHundredths(w.paidCents),
        compensatoryHours: fromHundredths(w.compCents),
        totalHours: fromHundredths(w.paidCents + w.compCents),
        requestCount: w.requestCount,
      }))
      .sort((a, b) => a.weekStart.localeCompare(b.weekStart));

    return res.status(200).json({
      from: parsed.from,
      to: parsed.to,
      totals: {
        paidHours: fromHundredths(totalPaidCents),
        compensatoryHours: fromHundredths(totalCompCents),
        totalHours: fromHundredths(totalPaidCents + totalCompCents),
        requestCount: rows.length,
      },
      byEmployee,
      byWeek,
    });
  })
);
