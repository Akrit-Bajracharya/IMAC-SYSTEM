import {
  buildLeaveReportEmployeesCsv,
  buildLeaveReportTypesCsv,
  buildOvertimeReportEmployeesCsv,
  buildOvertimeReportWeeksCsv,
  type LeaveReportEmployeeSummary,
  type LeaveReportResponse,
  type LeaveReportTypeSummary,
  type OvertimeReportEmployeeRow,
  type OvertimeReportResponse,
  type OvertimeReportWeekRow,
  type SystemRole,
} from '@imac/shared';
import { db } from '../db.js';
import { isValidUuid } from './projectAccess.js';
import {
  addCalendarDays,
  computeRemainingDays,
  fromHundredths,
  getKathmanduYearDateRange,
  parseCalendarDateUtc,
  parseStrictYearQuery,
  toHundredths,
} from './leave.js';
import { getKathmanduWeekRange } from './overtime.js';
import { getKathmanduDateTime } from './workLogReminder.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_OVERTIME_REPORT_DAYS = 366;
const MAX_DEPARTMENT_LEN = 100;

export type LeaveReportCsvSection = 'types' | 'employees';
export type OvertimeReportCsvSection = 'employees' | 'weeks';

export class ReportAccessError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string
  ) {
    super(message);
    this.name = 'ReportAccessError';
  }
}

function isStrictCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = parseCalendarDateUtc(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseOptionalFilters(query: Record<string, unknown>):
  | { ok: true; employeeProfileId?: string; department?: string }
  | { ok: false; message: string } {
  const rawEmpId = query['employeeProfileId'];
  let employeeProfileId: string | undefined;
  if (rawEmpId !== undefined) {
    if (typeof rawEmpId !== 'string' || !isValidUuid(rawEmpId.trim())) {
      return {
        ok: false,
        message: 'Query parameter "employeeProfileId" must be a valid UUID',
      };
    }
    employeeProfileId = rawEmpId.trim();
  }

  const rawDept = query['department'];
  let department: string | undefined;
  if (rawDept !== undefined) {
    if (
      typeof rawDept !== 'string' ||
      rawDept.trim().length === 0 ||
      rawDept.trim().length > MAX_DEPARTMENT_LEN
    ) {
      return {
        ok: false,
        message: `Query parameter "department" must be a non-empty string (max ${MAX_DEPARTMENT_LEN} chars)`,
      };
    }
    department = rawDept.trim();
  }

  return { ok: true, employeeProfileId, department };
}

export function parseLeaveReportQuery(
  query: Record<string, unknown>,
  options: { allowSection?: boolean } = {}
):
  | {
      ok: true;
      year: number;
      employeeProfileId?: string;
      department?: string;
      section: LeaveReportCsvSection;
    }
  | { ok: false; message: string } {
  const allowedKeys = options.allowSection
    ? ['year', 'employeeProfileId', 'department', 'section']
    : ['year', 'employeeProfileId', 'department'];

  const yearParsed = parseStrictYearQuery(query, allowedKeys);
  if (!yearParsed.ok) {
    return yearParsed;
  }

  const filters = parseOptionalFilters(query);
  if (!filters.ok) {
    return filters;
  }

  let section: LeaveReportCsvSection = 'employees';
  if (options.allowSection && query['section'] !== undefined) {
    const rawSection = query['section'];
    if (rawSection !== 'types' && rawSection !== 'employees') {
      return {
        ok: false,
        message: 'Query parameter "section" must be "types" or "employees"',
      };
    }
    section = rawSection;
  }

  return {
    ok: true,
    year: yearParsed.year,
    employeeProfileId: filters.employeeProfileId,
    department: filters.department,
    section,
  };
}

export function parseStrictOvertimeReportRange(
  query: Record<string, unknown>,
  now: Date = new Date()
):
  | { ok: true; from: string; to: string; fromUtc: Date; toUtc: Date }
  | { ok: false; message: string } {
  return parseOvertimeReportRangeInternal(query, ['from', 'to'], now);
}

function parseOvertimeReportRangeInternal(
  query: Record<string, unknown>,
  allowedKeys: readonly string[],
  now: Date = new Date()
):
  | { ok: true; from: string; to: string; fromUtc: Date; toUtc: Date }
  | { ok: false; message: string } {
  for (const [key, val] of Object.entries(query)) {
    if (!allowedKeys.includes(key)) {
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

export function parseOvertimeReportQuery(
  query: Record<string, unknown>,
  options: { allowSection?: boolean } = {},
  now: Date = new Date()
):
  | {
      ok: true;
      from: string;
      to: string;
      fromUtc: Date;
      toUtc: Date;
      employeeProfileId?: string;
      department?: string;
      section: OvertimeReportCsvSection;
    }
  | { ok: false; message: string } {
  const allowedKeys = options.allowSection
    ? ['from', 'to', 'employeeProfileId', 'department', 'section']
    : ['from', 'to', 'employeeProfileId', 'department'];

  const rangeParsed = parseOvertimeReportRangeInternal(query, allowedKeys, now);
  if (!rangeParsed.ok) {
    return rangeParsed;
  }

  const filters = parseOptionalFilters(query);
  if (!filters.ok) {
    return filters;
  }

  let section: OvertimeReportCsvSection = 'employees';
  if (options.allowSection && query['section'] !== undefined) {
    const rawSection = query['section'];
    if (rawSection !== 'employees' && rawSection !== 'weeks') {
      return {
        ok: false,
        message: 'Query parameter "section" must be "employees" or "weeks"',
      };
    }
    section = rawSection;
  }

  return {
    ok: true,
    from: rangeParsed.from,
    to: rangeParsed.to,
    fromUtc: rangeParsed.fromUtc,
    toUtc: rangeParsed.toUtc,
    employeeProfileId: filters.employeeProfileId,
    department: filters.department,
    section,
  };
}

function assertReportRole(role: SystemRole): { isManagerOnly: boolean } {
  if (role === 'system_admin' || role === 'hr_admin') {
    return { isManagerOnly: false };
  }
  if (role === 'project_manager') {
    return { isManagerOnly: true };
  }
  throw new ReportAccessError(403, 'forbidden', 'You do not have permission to view this report');
}

function matchesScopeAndFilters(
  profile:
    | {
        id?: string;
        managerUserId?: string | null;
        department?: string | null;
        user?: { isActive?: boolean };
      }
    | undefined,
  params: {
    isManagerOnly: boolean;
    callerUserId: string;
    employeeProfileId?: string;
    department?: string;
  },
  fallbackProfileId?: string
): boolean {
  if (params.isManagerOnly) {
    if (!profile || profile.managerUserId !== params.callerUserId) {
      return false;
    }
    if (profile.user?.isActive === false) {
      return false;
    }
  }
  if (params.employeeProfileId) {
    const resolvedProfileId = profile?.id ?? fallbackProfileId;
    if (resolvedProfileId !== params.employeeProfileId) {
      return false;
    }
  }
  if (params.department) {
    if (!profile || profile.department !== params.department) {
      return false;
    }
  }
  return true;
}

export async function buildLeaveReport(params: {
  callerUserId: string;
  callerRole: SystemRole;
  year: number;
  employeeProfileId?: string;
  department?: string;
}): Promise<LeaveReportResponse> {
  const { isManagerOnly } = assertReportRole(params.callerRole);
  const { startDate, endExclusiveDate } = getKathmanduYearDateRange(params.year);
  const hasFilter = Boolean(params.employeeProfileId || params.department);
  const isScopedQuery = isManagerOnly || hasFilter;

  const employeeProfileWhere = {
    user: { isActive: true },
    ...(isManagerOnly ? { managerUserId: params.callerUserId } : {}),
    ...(params.employeeProfileId ? { id: params.employeeProfileId } : {}),
    ...(params.department ? { department: params.department } : {}),
  };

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
        ...(isScopedQuery ? { employeeProfile: employeeProfileWhere } : {}),
      },
      select: {
        leaveTypeId: true,
        status: true,
        days: true,
        ...(isScopedQuery
          ? {
              employeeProfileId: true,
              employeeProfile: {
                select: {
                  id: true,
                  managerUserId: true,
                  department: true,
                  user: {
                    select: {
                      isActive: true,
                    },
                  },
                },
              },
            }
          : {}),
      },
    }),
    db.leaveBalance.findMany({
      where: {
        year: params.year,
        employeeProfile: employeeProfileWhere,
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
            managerUserId: true,
            user: {
              select: {
                displayName: true,
                isActive: true,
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

  for (const r of requests as Array<{
    leaveTypeId: string;
    status: string;
    days: unknown;
    employeeProfileId?: string;
    employeeProfile?: {
      id?: string;
      managerUserId?: string | null;
      department?: string | null;
      user?: { isActive?: boolean };
    };
  }>) {
    if (
      isScopedQuery &&
      !matchesScopeAndFilters(
        r.employeeProfile,
        {
          isManagerOnly,
          callerUserId: params.callerUserId,
          employeeProfileId: params.employeeProfileId,
          department: params.department,
        },
        r.employeeProfileId
      )
    ) {
      continue;
    }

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

  const byLeaveType: LeaveReportTypeSummary[] = Array.from(typeMap.values()).map((b) => ({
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
      balances: LeaveReportEmployeeSummary['balances'];
    }
  >();

  for (const b of balances) {
    if (
      !matchesScopeAndFilters(
        b.employeeProfile,
        {
          isManagerOnly,
          callerUserId: params.callerUserId,
          employeeProfileId: params.employeeProfileId,
          department: params.department,
        },
        b.employeeProfileId
      )
    ) {
      continue;
    }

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

  const byEmployee: LeaveReportEmployeeSummary[] = Array.from(empMap.values())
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

  return {
    year: params.year,
    byLeaveType,
    byEmployee,
  };
}

export async function buildOvertimeReport(params: {
  callerUserId: string;
  callerRole: SystemRole;
  from: string;
  to: string;
  fromUtc: Date;
  toUtc: Date;
  employeeProfileId?: string;
  department?: string;
}): Promise<OvertimeReportResponse> {
  const { isManagerOnly } = assertReportRole(params.callerRole);

  const employeeProfileWhere = {
    user: { isActive: true },
    ...(isManagerOnly ? { managerUserId: params.callerUserId } : {}),
    ...(params.employeeProfileId ? { id: params.employeeProfileId } : {}),
    ...(params.department ? { department: params.department } : {}),
  };

  const rows = await db.overtimeRequest.findMany({
    where: {
      status: 'approved',
      workDate: {
        gte: params.fromUtc,
        lte: params.toUtc,
      },
      employeeProfile: employeeProfileWhere,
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
          managerUserId: true,
          user: {
            select: {
              displayName: true,
              isActive: true,
            },
          },
        },
      },
    },
  });

  let totalPaidCents = 0;
  let totalCompCents = 0;
  let scopedRequestCount = 0;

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
    if (
      !matchesScopeAndFilters(
        row.employeeProfile,
        {
          isManagerOnly,
          callerUserId: params.callerUserId,
          employeeProfileId: params.employeeProfileId,
          department: params.department,
        },
        row.employeeProfileId
      )
    ) {
      continue;
    }

    scopedRequestCount += 1;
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

  const byEmployee: OvertimeReportEmployeeRow[] = Array.from(empMap.values())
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

  const byWeek: OvertimeReportWeekRow[] = Array.from(weekMap.values())
    .map((w) => ({
      weekStart: w.weekStart,
      weekEnd: w.weekEnd,
      paidHours: fromHundredths(w.paidCents),
      compensatoryHours: fromHundredths(w.compCents),
      totalHours: fromHundredths(w.paidCents + w.compCents),
      requestCount: w.requestCount,
    }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));

  return {
    from: params.from,
    to: params.to,
    totals: {
      paidHours: fromHundredths(totalPaidCents),
      compensatoryHours: fromHundredths(totalCompCents),
      totalHours: fromHundredths(totalPaidCents + totalCompCents),
      requestCount: scopedRequestCount,
    },
    byEmployee,
    byWeek,
  };
}

export function formatLeaveReportCsv(
  report: LeaveReportResponse,
  section: LeaveReportCsvSection
): { filename: string; csv: string } {
  if (section === 'types') {
    return {
      filename: `leave-report-types-${report.year}.csv`,
      csv: buildLeaveReportTypesCsv(report.byLeaveType, report.year),
    };
  }
  return {
    filename: `leave-report-employees-${report.year}.csv`,
    csv: buildLeaveReportEmployeesCsv(report.byEmployee, report.year),
  };
}

export function formatOvertimeReportCsv(
  report: OvertimeReportResponse,
  section: OvertimeReportCsvSection
): { filename: string; csv: string } {
  if (section === 'weeks') {
    return {
      filename: `overtime-report-weeks-${report.from}-to-${report.to}.csv`,
      csv: buildOvertimeReportWeeksCsv(report.byWeek, report.from, report.to),
    };
  }
  return {
    filename: `overtime-report-employees-${report.from}-to-${report.to}.csv`,
    csv: buildOvertimeReportEmployeesCsv(report.byEmployee, report.from, report.to),
  };
}
