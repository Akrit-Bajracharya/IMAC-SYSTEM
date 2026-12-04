import type { OvertimeCompensation, OvertimeRequestStatus } from '@imac/shared';
import { db } from '../db.js';
import {
  addCalendarDays,
  fromHundredths,
  parseCalendarDateUtc,
  toHundredths,
} from './leave.js';
import { getSetting } from './settings.js';
import { getKathmanduDateTime } from './workLogReminder.js';

export const OVERTIME_SETTING_KEYS = {
  DAILY_MAX_HOURS: 'overtime.dailyMaxHours',
  WEEKLY_MAX_HOURS: 'overtime.weeklyMaxHours',
  MAX_DAYS_PAST: 'overtime.maxDaysPast',
  MAX_DAYS_AHEAD: 'overtime.maxDaysAhead',
} as const;

export interface OvertimePolicy {
  dailyMaxHours: number;
  weeklyMaxHours: number;
  maxDaysPast: number;
  maxDaysAhead: number;
}

/**
 * Documented placeholder defaults awaiting HR configuration (Amendment B).
 * Used whenever SystemSetting rows are missing or invalid.
 */
export const DEFAULT_OVERTIME_POLICY: Readonly<OvertimePolicy> = {
  dailyMaxHours: 4,
  weeklyMaxHours: 12,
  maxDaysPast: 30,
  maxDaysAhead: 7,
};

/**
 * Parses a decimal hour string in 0.25 steps using integer hundredths (never parseInt).
 */
export function parseOvertimeHoursSetting(
  raw: string | null | undefined,
  minHours: number,
  maxHours: number
): { ok: true; value: number; hundredths: number } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Setting value must be a numeric string' };
  }
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return {
      ok: false,
      message: `Hours must be a positive number between ${minHours} and ${maxHours} in 0.25 steps`,
    };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { ok: false, message: 'Hours must be a finite number' };
  }
  const hundredths = Math.round(num * 100);
  const minHundredths = Math.round(minHours * 100);
  const maxHundredths = Math.round(maxHours * 100);
  if (hundredths < minHundredths || hundredths > maxHundredths) {
    return {
      ok: false,
      message: `Hours must be between ${minHours} and ${maxHours}`,
    };
  }
  if (hundredths % 25 !== 0) {
    return {
      ok: false,
      message: 'Hours must be in 0.25-hour increments',
    };
  }
  return { ok: true, value: hundredths / 100, hundredths };
}

export function parseOvertimeDaysSetting(
  raw: string | null | undefined,
  minDays: number,
  maxDays: number
): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Days setting must be an integer string' };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: `Days must be a whole number between ${minDays} and ${maxDays}`,
    };
  }
  const num = parseInt(trimmed, 10);
  if (!Number.isFinite(num) || num < minDays || num > maxDays) {
    return {
      ok: false,
      message: `Days must be a whole number between ${minDays} and ${maxDays}`,
    };
  }
  return { ok: true, value: num };
}

/**
 * Reads overtime policy from SystemSetting, falling back to documented defaults
 * whenever any row is absent or invalid (Amendment B).
 */
export async function getOvertimePolicies(): Promise<OvertimePolicy> {
  const [rawDaily, rawWeekly, rawPast, rawAhead] = await Promise.all([
    getSetting(OVERTIME_SETTING_KEYS.DAILY_MAX_HOURS, String(DEFAULT_OVERTIME_POLICY.dailyMaxHours)),
    getSetting(OVERTIME_SETTING_KEYS.WEEKLY_MAX_HOURS, String(DEFAULT_OVERTIME_POLICY.weeklyMaxHours)),
    getSetting(OVERTIME_SETTING_KEYS.MAX_DAYS_PAST, String(DEFAULT_OVERTIME_POLICY.maxDaysPast)),
    getSetting(OVERTIME_SETTING_KEYS.MAX_DAYS_AHEAD, String(DEFAULT_OVERTIME_POLICY.maxDaysAhead)),
  ]);

  const dailyParsed = parseOvertimeHoursSetting(rawDaily, 0.25, 24);
  const weeklyParsed = parseOvertimeHoursSetting(rawWeekly, 0.25, 168);
  const pastParsed = parseOvertimeDaysSetting(rawPast, 0, 366);
  const aheadParsed = parseOvertimeDaysSetting(rawAhead, 0, 366);

  const dailyMaxHours = dailyParsed.ok
    ? dailyParsed.value
    : DEFAULT_OVERTIME_POLICY.dailyMaxHours;
  const weeklyMaxHours = weeklyParsed.ok
    ? Math.max(dailyMaxHours, weeklyParsed.value)
    : Math.max(dailyMaxHours, DEFAULT_OVERTIME_POLICY.weeklyMaxHours);

  return {
    dailyMaxHours,
    weeklyMaxHours,
    maxDaysPast: pastParsed.ok ? pastParsed.value : DEFAULT_OVERTIME_POLICY.maxDaysPast,
    maxDaysAhead: aheadParsed.ok ? aheadParsed.value : DEFAULT_OVERTIME_POLICY.maxDaysAhead,
  };
}

/**
 * Validates updates to overtime.* SystemSetting keys via PATCH /api/admin/settings/:key.
 * Uses integer hundredths for 0.25 steps and refuses weeklyMax < dailyMax in either direction (Amendment C).
 */
export async function validateOvertimeSettingUpdate(
  key: string,
  value: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (key === OVERTIME_SETTING_KEYS.DAILY_MAX_HOURS) {
    const parsed = parseOvertimeHoursSetting(value, 0.25, 24);
    if (!parsed.ok) return parsed;

    const rawWeekly = await getSetting(
      OVERTIME_SETTING_KEYS.WEEKLY_MAX_HOURS,
      String(DEFAULT_OVERTIME_POLICY.weeklyMaxHours)
    );
    const weeklyParsed = parseOvertimeHoursSetting(rawWeekly, 0.25, 168);
    const weeklyHundredths = weeklyParsed.ok
      ? weeklyParsed.hundredths
      : Math.round(DEFAULT_OVERTIME_POLICY.weeklyMaxHours * 100);

    if (parsed.hundredths > weeklyHundredths) {
      return {
        ok: false,
        message: 'Daily maximum overtime hours cannot exceed weekly maximum overtime hours',
      };
    }
    return { ok: true };
  }

  if (key === OVERTIME_SETTING_KEYS.WEEKLY_MAX_HOURS) {
    const parsed = parseOvertimeHoursSetting(value, 0.25, 168);
    if (!parsed.ok) return parsed;

    const rawDaily = await getSetting(
      OVERTIME_SETTING_KEYS.DAILY_MAX_HOURS,
      String(DEFAULT_OVERTIME_POLICY.dailyMaxHours)
    );
    const dailyParsed = parseOvertimeHoursSetting(rawDaily, 0.25, 24);
    const dailyHundredths = dailyParsed.ok
      ? dailyParsed.hundredths
      : Math.round(DEFAULT_OVERTIME_POLICY.dailyMaxHours * 100);

    if (parsed.hundredths < dailyHundredths) {
      return {
        ok: false,
        message: 'Weekly maximum overtime hours cannot be less than daily maximum overtime hours',
      };
    }
    return { ok: true };
  }

  if (key === OVERTIME_SETTING_KEYS.MAX_DAYS_PAST) {
    const parsed = parseOvertimeDaysSetting(value, 0, 366);
    return parsed.ok ? { ok: true } : parsed;
  }

  if (key === OVERTIME_SETTING_KEYS.MAX_DAYS_AHEAD) {
    const parsed = parseOvertimeDaysSetting(value, 0, 366);
    return parsed.ok ? { ok: true } : parsed;
  }

  if (key === 'overtime.requiresApproval') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed !== 'true' && trimmed !== 'false') {
      return {
        ok: false,
        message: 'overtime.requiresApproval must be "true" or "false"',
      };
    }
    return { ok: true };
  }

  return { ok: true };
}

/**
 * Computes Monday..Sunday inclusive Kathmandu calendar bounds for the week containing workDateStr.
 * Matches dashboard.ts Monday week start convention.
 */
export function getKathmanduWeekRange(workDateStr: string): {
  weekStartStr: string;
  weekEndStr: string;
  weekStartUtc: Date;
  weekEndUtc: Date;
} {
  const [y, m, d] = workDateStr.split('-').map((n) => parseInt(n, 10));
  const dayOfWeek = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const weekStartStr = addCalendarDays(workDateStr, -daysSinceMonday);
  const weekEndStr = addCalendarDays(weekStartStr, 6);
  return {
    weekStartStr,
    weekEndStr,
    weekStartUtc: parseCalendarDateUtc(weekStartStr),
    weekEndUtc: parseCalendarDateUtc(weekEndStr),
  };
}

export function validateOvertimeWorkDateWindow(
  workDateStr: string,
  policy: OvertimePolicy,
  now: Date = new Date()
): { ok: true; ktmTodayStr: string } | { ok: false; error: string; message: string } {
  const ktmTodayStr = getKathmanduDateTime(now).dateStr;
  const minDateStr = addCalendarDays(ktmTodayStr, -policy.maxDaysPast);
  const maxDateStr = addCalendarDays(ktmTodayStr, policy.maxDaysAhead);

  if (workDateStr < minDateStr) {
    return {
      ok: false,
      error: 'date_out_of_range',
      message: `Work date cannot be older than ${policy.maxDaysPast} days in the past (Asia/Kathmandu)`,
    };
  }

  if (workDateStr > maxDateStr) {
    return {
      ok: false,
      error: 'date_out_of_range',
      message: `Work date cannot be more than ${policy.maxDaysAhead} days ahead (Asia/Kathmandu)`,
    };
  }

  return { ok: true, ktmTodayStr };
}

export async function getEligibleOvertimeApproverIds(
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

/**
 * Enriches a list of overtime request rows with logged WorkLogDay and TimeLog hours
 * using at most ONE query for WorkLogDay/WorkLogEntry and ONE grouped query for TimeLog (Amendment E).
 */
export async function fetchLoggedHoursLookup(
  requests: Array<{
    employeeProfileId: string;
    workDate: Date;
    employeeProfile?: { userId: string } | null;
  }>,
  fallbackUserId?: string
): Promise<{
  workLogByProfileDate: Map<string, number>;
  timeLogByUserDate: Map<string, number>;
}> {
  const workLogByProfileDate = new Map<string, number>();
  const timeLogByUserDate = new Map<string, number>();

  if (requests.length === 0) {
    return { workLogByProfileDate, timeLogByUserDate };
  }

  const profileIds = Array.from(new Set(requests.map((r) => r.employeeProfileId)));
  const userIds = Array.from(
    new Set(
      requests
        .map((r) => r.employeeProfile?.userId ?? fallbackUserId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const uniqueDatesMap = new Map<string, Date>();
  for (const r of requests) {
    const dateStr = r.workDate.toISOString().slice(0, 10);
    if (!uniqueDatesMap.has(dateStr)) {
      uniqueDatesMap.set(dateStr, parseCalendarDateUtc(dateStr));
    }
  }
  const uniqueDates = Array.from(uniqueDatesMap.values());

  const [workLogDays, timeLogGroups] = await Promise.all([
    profileIds.length > 0 && uniqueDates.length > 0
      ? db.workLogDay.findMany({
          where: {
            employeeProfileId: { in: profileIds },
            date: { in: uniqueDates },
          },
          select: {
            employeeProfileId: true,
            date: true,
            entries: {
              select: { hours: true },
            },
          },
        })
      : Promise.resolve([]),
    userIds.length > 0 && uniqueDates.length > 0
      ? db.timeLog.groupBy({
          by: ['userId', 'workDate'],
          where: {
            userId: { in: userIds },
            workDate: { in: uniqueDates },
          },
          _sum: {
            hours: true,
          },
        })
      : Promise.resolve([]),
  ]);

  for (const wld of workLogDays ?? []) {
    const dateStr = wld.date.toISOString().slice(0, 10);
    const key = `${wld.employeeProfileId}:${dateStr}`;
    let cents = workLogByProfileDate.get(key) ?? 0;
    for (const entry of wld.entries ?? []) {
      cents += toHundredths(entry.hours);
    }
    workLogByProfileDate.set(key, cents);
  }

  for (const tg of timeLogGroups ?? []) {
    const dateStr = tg.workDate.toISOString().slice(0, 10);
    const key = `${tg.userId}:${dateStr}`;
    timeLogByUserDate.set(key, toHundredths(tg._sum?.hours ?? 0));
  }

  return { workLogByProfileDate, timeLogByUserDate };
}

export function formatOvertimeRequest<
  T extends {
    id: string;
    employeeProfileId: string;
    workDate: Date;
    hours: unknown;
    reason: string;
    compensation: OvertimeCompensation | string;
    status: OvertimeRequestStatus | string;
    decidedByUserId: string | null;
    decidedAt: Date | null;
    decisionNote: string | null;
    createdAt: Date;
    updatedAt: Date;
    decidedByUser?: {
      id: string;
      displayName: string;
      username: string;
    } | null;
    employeeProfile?: {
      id: string;
      userId: string;
      employeeCode: string;
      department: string | null;
      jobTitle: string | null;
      user: {
        id: string;
        username: string;
        displayName: string;
        systemRole: string;
        isActive: boolean;
      };
    };
  },
>(
  row: T,
  extra?: {
    canDecide?: boolean;
    workLogHours?: number;
    timeLogHours?: number;
  }
) {
  return {
    id: row.id,
    employeeProfileId: row.employeeProfileId,
    workDate: row.workDate.toISOString().slice(0, 10),
    hours: fromHundredths(toHundredths(row.hours)),
    reason: row.reason,
    compensation: row.compensation as OvertimeCompensation,
    status: row.status as OvertimeRequestStatus,
    decidedByUserId: row.decidedByUserId,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.decidedByUser !== undefined ? { decidedByUser: row.decidedByUser } : {}),
    ...(row.employeeProfile ? { employeeProfile: row.employeeProfile } : {}),
    ...(extra?.canDecide !== undefined ? { canDecide: extra.canDecide } : {}),
    ...(extra?.workLogHours !== undefined ? { workLogHours: extra.workLogHours } : {}),
    ...(extra?.timeLogHours !== undefined ? { timeLogHours: extra.timeLogHours } : {}),
  };
}

export { fromHundredths, toHundredths };
