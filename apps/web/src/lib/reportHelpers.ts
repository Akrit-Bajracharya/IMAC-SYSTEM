import type { SystemRole } from '../types/index.js';
import { getKathmanduTodayDateStr } from './leaveHelpers.js';
import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';

export {
  escapeCsvCell,
  buildCsvString,
  buildLeaveReportTypesCsv,
  buildLeaveReportEmployeesCsv,
  buildOvertimeReportEmployeesCsv,
  buildOvertimeReportWeeksCsv,
} from '@imac/shared';

export function canAccessTeamCalendar(systemRole?: SystemRole | string | null): boolean {
  return Boolean(systemRole && systemRole !== 'viewer');
}

export function canAccessAdminReports(systemRole?: SystemRole | string | null): boolean {
  return systemRole === 'system_admin' || systemRole === 'hr_admin';
}

export function canAccessReports(systemRole?: SystemRole | string | null): boolean {
  return (
    systemRole === 'system_admin' ||
    systemRole === 'hr_admin' ||
    systemRole === 'project_manager'
  );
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
