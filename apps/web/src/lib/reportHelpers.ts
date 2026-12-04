import type {
  LeaveReportEmployeeSummary,
  LeaveReportTypeSummary,
  OvertimeReportEmployeeRow,
  OvertimeReportWeekRow,
  SystemRole,
} from '../types/index.js';
import { getKathmanduTodayDateStr } from './leaveHelpers.js';
import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';

export function canAccessTeamCalendar(systemRole?: SystemRole | string | null): boolean {
  return Boolean(systemRole && systemRole !== 'viewer');
}

export function canAccessAdminReports(systemRole?: SystemRole | string | null): boolean {
  return systemRole === 'system_admin' || systemRole === 'hr_admin';
}

export function shiftCalendarDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function shiftMonthString(monthStr: string, deltaMonths: number): string {
  const [y, m] = monthStr.split('-').map((n) => parseInt(n, 10));
  const totalMonths = y! * 12 + (m! - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
}

export function getKathmanduMonthBounds(
  todayStr: string = getKathmanduTodayDateStr()
): {
  currentMonth: string;
  minMonth: string;
  maxMonth: string;
} {
  const currentMonth = todayStr.slice(0, 7);
  return {
    currentMonth,
    minMonth: shiftMonthString(currentMonth, -12),
    maxMonth: shiftMonthString(currentMonth, 12),
  };
}

export function isMonthWithinCalendarRange(
  monthStr: string,
  minMonth: string,
  maxMonth: string
): boolean {
  return monthStr >= minMonth && monthStr <= maxMonth;
}

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula injection:
 * any value starting with '=', '+', '-', or '@' (including after leading tabs/spaces/CR)
 * is prefixed with a leading single quote (') before quoting.
 */
export function escapeCsvCell(
  value: string | number | boolean | null | undefined
): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);
  if (/^[\t\r ]*[=+\-@]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

export function buildCsvString(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildLeaveReportTypesCsv(
  rows: readonly LeaveReportTypeSummary[],
  year: number
): string {
  const headers = [
    'Year',
    'Leave Type Code',
    'Leave Type Name',
    'Paid',
    'Active',
    'Approved Days',
    'Pending Requests',
    'Approved Requests',
    'Rejected Requests',
    'Cancelled Requests',
  ];
  const csvRows = rows.map((r) => [
    year,
    r.code,
    r.name,
    r.paid ? 'Yes' : 'No',
    r.active ? 'Yes' : 'No',
    r.approvedDays,
    r.countsByStatus.pending,
    r.countsByStatus.approved,
    r.countsByStatus.rejected,
    r.countsByStatus.cancelled,
  ]);
  return buildCsvString(headers, csvRows);
}

export function buildLeaveReportEmployeesCsv(
  rows: readonly LeaveReportEmployeeSummary[],
  year: number
): string {
  const headers = [
    'Year',
    'Employee Name',
    'Employee Code',
    'Department',
    'Leave Type Code',
    'Leave Type Name',
    'Allocated',
    'Adjusted',
    'Used',
    'Remaining',
  ];
  const csvRows: Array<Array<string | number | null>> = [];
  for (const emp of rows) {
    for (const bal of emp.balances) {
      csvRows.push([
        year,
        emp.displayName,
        emp.employeeCode,
        emp.department ?? '',
        bal.leaveTypeCode,
        bal.leaveTypeName,
        bal.allocated,
        bal.adjusted,
        bal.used,
        bal.remaining,
      ]);
    }
  }
  return buildCsvString(headers, csvRows);
}

export function buildOvertimeReportEmployeesCsv(
  rows: readonly OvertimeReportEmployeeRow[],
  from: string,
  to: string
): string {
  const headers = [
    'From',
    'To',
    'Employee Name',
    'Employee Code',
    'Department',
    'Paid Hours',
    'Compensatory Hours',
    'Total Approved Hours',
    'Approved Requests',
  ];
  const csvRows = rows.map((r) => [
    from,
    to,
    r.displayName,
    r.employeeCode,
    r.department ?? '',
    r.paidHours,
    r.compensatoryHours,
    r.totalHours,
    r.requestCount,
  ]);
  return buildCsvString(headers, csvRows);
}

export function buildOvertimeReportWeeksCsv(
  rows: readonly OvertimeReportWeekRow[],
  from: string,
  to: string
): string {
  const headers = [
    'From',
    'To',
    'Week Start',
    'Week End',
    'Paid Hours',
    'Compensatory Hours',
    'Total Approved Hours',
    'Approved Requests',
  ];
  const csvRows = rows.map((r) => [
    from,
    to,
    r.weekStart,
    r.weekEnd,
    r.paidHours,
    r.compensatoryHours,
    r.totalHours,
    r.requestCount,
  ]);
  return buildCsvString(headers, csvRows);
}

export interface ResolvedReportError {
  code: string;
  messageKey: string;
  defaultMessage: string;
  isNetworkError: boolean;
  status?: number;
}

export function resolveReportError(error: unknown): ResolvedReportError {
  const base = resolveWorkLogErrorInfo(error);

  if (base.isNetworkError) {
    return {
      code: 'network_error',
      messageKey: 'common.networkError',
      defaultMessage:
        'Unable to connect to the server. Please check your connection and try again.',
      isNetworkError: true,
      status: base.status,
    };
  }

  if (base.status === 403) {
    return {
      code: 'forbidden',
      messageKey: 'reports.errors.forbidden',
      defaultMessage: 'You do not have permission to view this report or calendar.',
      isNetworkError: false,
      status: 403,
    };
  }

  if (base.status === 400) {
    return {
      code: base.code || 'validation_error',
      messageKey: 'reports.errors.validation',
      defaultMessage: 'Please verify your selected filters or date range and try again.',
      isNetworkError: false,
      status: 400,
    };
  }

  return {
    code: base.code || 'unknown_error',
    messageKey: 'reports.errors.generic',
    defaultMessage: 'Could not load the requested data. Please try again.',
    isNetworkError: false,
    status: base.status,
  };
}
