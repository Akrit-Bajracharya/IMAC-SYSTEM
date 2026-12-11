import axios from 'axios';
import type { Holiday, LeaveRequestItem, SystemRole } from '../types/index.js';
import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';

const KATHMANDU_OFFSET_MS = 345 * 60 * 1000;

const WORKING_DAYS_BY_COUNT: Record<number, readonly number[]> = {
  1: [1],
  2: [1, 2],
  3: [1, 2, 3],
  4: [1, 2, 3, 4],
  5: [1, 2, 3, 4, 5],
  6: [1, 2, 3, 4, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

export function getCurrentKathmanduYear(now: Date = new Date()): number {
  const ktm = new Date(now.getTime() + KATHMANDU_OFFSET_MS);
  return ktm.getUTCFullYear();
}

export function getKathmanduTodayDateStr(now: Date = new Date()): string {
  const ktm = new Date(now.getTime() + KATHMANDU_OFFSET_MS);
  return ktm.toISOString().slice(0, 10);
}

export function canAccessLeaveRequests(systemRole?: SystemRole | string | null): boolean {
  return Boolean(systemRole && systemRole !== 'viewer');
}

export function canDecideLeaveRequests(systemRole?: SystemRole | string | null): boolean {
  return systemRole === 'system_admin';
}

export function getLeaveBasePath(systemRole?: SystemRole | string | null): string {
  if (systemRole === 'system_admin' || systemRole === 'hr_admin') {
    return '/admin';
  }
  return '/employee';
}

export function isWorkingDayForCount(dayOfWeek: number, workingDaysPerWeek: number): boolean {
  const days = WORKING_DAYS_BY_COUNT[workingDaysPerWeek];
  if (!days) return false;
  return days.includes(dayOfWeek);
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export function estimateLeaveRequestDays(params: {
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  allowsHalfDay: boolean;
  workingDaysPerWeek: number;
  holidays: Holiday[];
}): { valid: true; days: number } | { valid: false; reasonKey: string } {
  const { startDate, endDate, startHalf, endHalf, allowsHalfDay, workingDaysPerWeek, holidays } =
    params;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return { valid: false, reasonKey: 'leave.errors.invalidDate' };
  }
  if (endDate < startDate) {
    return { valid: false, reasonKey: 'leave.errors.endBeforeStart' };
  }
  if (startDate.slice(0, 4) !== endDate.slice(0, 4)) {
    return { valid: false, reasonKey: 'leave.errors.crossYearNotAllowed' };
  }
  if ((startHalf || endHalf) && !allowsHalfDay) {
    return { valid: false, reasonKey: 'leave.errors.halfDayNotAllowed' };
  }
  if (startDate === endDate && startHalf && endHalf) {
    return { valid: false, reasonKey: 'leave.errors.singleDayBothHalves' };
  }

  const holidayDates = new Set(holidays.filter((h) => !h.optional).map((h) => h.date));
  let workingDays = 0;
  let startIsWorking = false;
  let endIsWorking = false;

  let cur = startDate;
  let guard = 0;
  while (cur <= endDate && guard < 400) {
    guard += 1;
    const [y, m, d] = cur.split('-').map(Number);
    const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
    const isWorking = isWorkingDayForCount(dow, workingDaysPerWeek) && !holidayDates.has(cur);
    if (isWorking) {
      workingDays += 1;
      if (cur === startDate) startIsWorking = true;
      if (cur === endDate) endIsWorking = true;
    }
    cur = addDaysYmd(cur, 1);
  }

  if (startHalf && !startIsWorking) {
    return { valid: false, reasonKey: 'leave.errors.halfDayNonWorking' };
  }
  if (endHalf && !endIsWorking) {
    return { valid: false, reasonKey: 'leave.errors.halfDayNonWorking' };
  }

  const hundredths = workingDays * 100 - (startHalf ? 50 : 0) - (endHalf ? 50 : 0);
  if (hundredths <= 0) {
    return { valid: false, reasonKey: 'leave.errors.zeroWorkingDays' };
  }

  return { valid: true, days: Math.round(hundredths) / 100 };
}

export function canCancelLeaveRequest(
  req: Pick<LeaveRequestItem, 'status' | 'startDate'>,
  ktmTodayStr: string = getKathmanduTodayDateStr()
): boolean {
  if (req.status === 'pending') return true;
  if (req.status === 'approved') return req.startDate > ktmTodayStr;
  return false;
}

export interface ResolvedLeaveError {
  code: string;
  messageKey: string;
  defaultMessage: string;
  isNetworkError: boolean;
  status?: number;
}

const LEAVE_ERROR_MAP: Record<string, { key: string; defaultMessage: string }> = {
  leave_overlap: {
    key: 'leave.errors.overlap',
    defaultMessage: 'This request overlaps with an existing pending or approved leave request.',
  },
  insufficient_leave_balance: {
    key: 'leave.errors.insufficientBalance',
    defaultMessage: 'Insufficient remaining leave balance for this leave type.',
  },
  cross_year_not_allowed: {
    key: 'leave.errors.crossYearNotAllowed',
    defaultMessage: 'Leave requests cannot span across calendar years. Please split your request by year.',
  },
  zero_working_days: {
    key: 'leave.errors.zeroWorkingDays',
    defaultMessage: 'Selected dates contain zero working days.',
  },
  half_day_not_allowed: {
    key: 'leave.errors.halfDayNotAllowed',
    defaultMessage: 'Half-day leave is not allowed for this leave type.',
  },
  date_out_of_range: {
    key: 'leave.errors.dateOutOfRange',
    defaultMessage: 'Dates must be within 30 days in the past and 1 year ahead.',
  },
  inactive_leave_type: {
    key: 'leave.errors.inactiveLeaveType',
    defaultMessage: 'Selected leave type is inactive.',
  },
  no_employee_profile: {
    key: 'leave.errors.noProfile',
    defaultMessage: 'An employee profile is required to submit a leave request.',
  },
  self_approval_not_allowed: {
    key: 'leave.errors.selfApproval',
    defaultMessage: 'You cannot approve or reject your own leave request.',
  },
  cannot_cancel_started_leave: {
    key: 'leave.errors.cannotCancelStarted',
    defaultMessage: 'Approved leave that has already started cannot be cancelled.',
  },
};

export function resolveLeaveRequestError(error: unknown): ResolvedLeaveError {
  const base = resolveWorkLogErrorInfo(error);

  if (base.isNetworkError) {
    return {
      code: 'network_error',
      messageKey: 'common.networkError',
      defaultMessage: 'Unable to connect to the server. Please check your connection and try again.',
      isNetworkError: true,
      status: base.status,
    };
  }

  if (base.code && base.code in LEAVE_ERROR_MAP) {
    const mapped = LEAVE_ERROR_MAP[base.code]!;
    return {
      code: base.code,
      messageKey: mapped.key,
      defaultMessage: mapped.defaultMessage,
      isNetworkError: false,
      status: base.status,
    };
  }

  if (base.status === 409) {
    return {
      code: 'conflict',
      messageKey: 'leave.errors.conflict',
      defaultMessage: 'This leave request was already updated. Please refresh and try again.',
      isNetworkError: false,
      status: 409,
    };
  }

  if (base.status === 403) {
    return {
      code: 'forbidden',
      messageKey: 'leave.errors.forbidden',
      defaultMessage: 'You do not have permission to perform this leave action.',
      isNetworkError: false,
      status: 403,
    };
  }

  if (base.status === 404) {
    return {
      code: 'not_found',
      messageKey: 'leave.errors.notFound',
      defaultMessage: 'Leave request or leave type was not found.',
      isNetworkError: false,
      status: 404,
    };
  }

  if (base.status === 400) {
    return {
      code: base.code || 'validation_error',
      messageKey: 'leave.errors.validation',
      defaultMessage: 'Please check your leave request details and try again.',
      isNetworkError: false,
      status: 400,
    };
  }

  return {
    code: base.code || 'unknown_error',
    messageKey: 'leave.errors.generic',
    defaultMessage: 'Could not complete the leave request action. Please try again.',
    isNetworkError: false,
    status: base.status,
  };
}

export function computeRemainingDays(
  allocated: number,
  adjusted: number,
  used: number
): number {
  const cents = Math.round(allocated * 100) + Math.round(adjusted * 100) - Math.round(used * 100);
  return Math.round(cents) / 100;
}

export function isHalfDayStep(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const doubled = value * 2;
  return Math.abs(doubled - Math.round(doubled)) < 1e-9;
}

export function formatLeaveDays(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
}

export function extractLeaveApiErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string; details?: Array<{ message?: string }> } | undefined;
    if (data?.details && Array.isArray(data.details) && data.details[0]?.message) {
      return data.details[0].message;
    }
    if (data?.message) {
      return data.message;
    }
  }
  return fallback;
}
