import type { OvertimeRequestItem, SystemRole } from '../types/index.js';
import { getKathmanduTodayDateStr } from './leaveHelpers.js';
import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';

export function canAccessOvertimeRequests(systemRole?: SystemRole | string | null): boolean {
  return Boolean(systemRole && systemRole !== 'viewer');
}

export function getOvertimeBasePath(systemRole?: SystemRole | string | null): string {
  if (systemRole === 'system_admin' || systemRole === 'hr_admin') {
    return '/admin';
  }
  return '/employee';
}

export function isQuarterHourStep(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const quadrupled = value * 4;
  return Math.abs(quadrupled - Math.round(quadrupled)) < 1e-9;
}

export function formatOvertimeHours(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}` : String(rounded);
}

export function canCancelOvertimeRequest(
  req: Pick<OvertimeRequestItem, 'status' | 'workDate'>,
  ktmTodayStr: string = getKathmanduTodayDateStr()
): boolean {
  if (req.status === 'pending') return true;
  if (req.status === 'approved') return req.workDate > ktmTodayStr;
  return false;
}

export interface ResolvedOvertimeError {
  code: string;
  messageKey: string;
  defaultMessage: string;
  isNetworkError: boolean;
  status?: number;
}

const OVERTIME_ERROR_MAP: Record<string, { key: string; defaultMessage: string }> = {
  overtime_on_approved_leave: {
    key: 'overtime.errors.onApprovedLeave',
    defaultMessage: 'Overtime cannot be requested for a date covered by approved leave.',
  },
  overtime_duplicate_date: {
    key: 'overtime.errors.duplicateDate',
    defaultMessage: 'An active pending or approved overtime request already exists for this date.',
  },
  overtime_daily_limit_exceeded: {
    key: 'overtime.errors.dailyLimitExceeded',
    defaultMessage: 'Requested hours exceed the configured daily overtime maximum.',
  },
  overtime_weekly_limit_exceeded: {
    key: 'overtime.errors.weeklyLimitExceeded',
    defaultMessage: 'Total pending and approved hours for this week exceed the weekly overtime maximum.',
  },
  date_out_of_range: {
    key: 'overtime.errors.dateOutOfRange',
    defaultMessage: 'Work date is outside the allowed submission window.',
  },
  no_employee_profile: {
    key: 'overtime.errors.noProfile',
    defaultMessage: 'An employee profile is required to submit an overtime request.',
  },
  self_approval_not_allowed: {
    key: 'overtime.errors.selfApproval',
    defaultMessage: 'You cannot approve or reject your own overtime request.',
  },
  cannot_cancel_started_overtime: {
    key: 'overtime.errors.cannotCancelStarted',
    defaultMessage: 'Approved overtime for today or a past date cannot be cancelled.',
  },
};

export function resolveOvertimeError(error: unknown): ResolvedOvertimeError {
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

  if (base.code && base.code in OVERTIME_ERROR_MAP) {
    const mapped = OVERTIME_ERROR_MAP[base.code]!;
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
      messageKey: 'overtime.errors.conflict',
      defaultMessage: 'This overtime request was already updated. Please refresh and try again.',
      isNetworkError: false,
      status: 409,
    };
  }

  if (base.status === 403) {
    return {
      code: 'forbidden',
      messageKey: 'overtime.errors.forbidden',
      defaultMessage: 'You do not have permission to perform this overtime action.',
      isNetworkError: false,
      status: 403,
    };
  }

  if (base.status === 404) {
    return {
      code: 'not_found',
      messageKey: 'overtime.errors.notFound',
      defaultMessage: 'Overtime request was not found.',
      isNetworkError: false,
      status: 404,
    };
  }

  if (base.status === 400) {
    return {
      code: base.code || 'validation_error',
      messageKey: 'overtime.errors.validation',
      defaultMessage: 'Please check your overtime request details and try again.',
      isNetworkError: false,
      status: 400,
    };
  }

  return {
    code: base.code || 'unknown_error',
    messageKey: 'overtime.errors.generic',
    defaultMessage: 'Could not complete the overtime request action. Please try again.',
    isNetworkError: false,
    status: base.status,
  };
}
