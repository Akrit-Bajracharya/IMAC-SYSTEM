import {
  getKathmanduDateTime,
  isWorkingDayForProfile,
  startOfKathmanduDayUtc,
} from './workLogReminder.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_SHORT_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export interface WeeklyHoursPoint {
  date: string;
  label: string;
  hours: number;
  isWorkingDay: boolean;
}

export interface WeeklyTaskCompletionPoint {
  weekStart: string;
  label: string;
  count: number;
}

export interface DashboardChartsResponse {
  standardShiftHours: number;
  workingDays: WeeklyHoursPoint[];
  completedTasksByWeek: WeeklyTaskCompletionPoint[];
}

function formatUtcDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortMonthDay(date: Date): string {
  const mon = MONTH_SHORT_LABELS[date.getUTCMonth()] ?? '';
  const day = date.getUTCDate();
  return `${mon} ${day}`;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildDashboardChartsData(params: {
  weekStartUtc: Date;
  workingDaysPerWeek: number;
  standardShiftHours: number;
  workLogDays: Array<{ date: Date; entries: Array<{ hours: number }> }>;
  completedTaskDates: Date[];
}): DashboardChartsResponse {
  const {
    weekStartUtc,
    workingDaysPerWeek,
    standardShiftHours,
    workLogDays,
    completedTaskDates,
  } = params;

  // 1. Hours logged per day this week (all configured working days + any non-working day with hours > 0)
  const hoursByDate = new Map<string, number>();
  for (const day of workLogDays) {
    const key = formatUtcDateStr(day.date);
    const total = day.entries.reduce((sum, e) => sum + (Number.isFinite(e.hours) ? e.hours : 0), 0);
    hoursByDate.set(key, roundTwo((hoursByDate.get(key) ?? 0) + total));
  }

  const workingDays: WeeklyHoursPoint[] = [];
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(weekStartUtc.getTime() + i * DAY_MS);
    const dateStr = formatUtcDateStr(dayDate);
    const dayOfWeek = dayDate.getUTCDay();
    const isWorking = isWorkingDayForProfile(dayOfWeek, workingDaysPerWeek);
    const hours = hoursByDate.get(dateStr) ?? 0;

    if (isWorking || hours > 0) {
      workingDays.push({
        date: dateStr,
        label: DAY_SHORT_LABELS[dayOfWeek] ?? dateStr,
        hours,
        isWorkingDay: isWorking,
      });
    }
  }

  // 2. Tasks completed per week for the last 5 weeks (oldest -> current week)
  const weekBuckets: Array<{
    weekStart: string;
    label: string;
    startMs: number;
    endMs: number;
    count: number;
  }> = [];

  for (let offset = -4; offset <= 0; offset++) {
    const wStartDate = new Date(weekStartUtc.getTime() + offset * 7 * DAY_MS);
    const weekStartStr = formatUtcDateStr(wStartDate);
    const startMs = startOfKathmanduDayUtc(weekStartStr).getTime();
    const endMs = startMs + 7 * DAY_MS;
    weekBuckets.push({
      weekStart: weekStartStr,
      label: formatShortMonthDay(wStartDate),
      startMs,
      endMs,
      count: 0,
    });
  }

  for (const completedAt of completedTaskDates) {
    const ktmStr = getKathmanduDateTime(completedAt).dateStr;
    const ktmDayMs = startOfKathmanduDayUtc(ktmStr).getTime();
    for (const bucket of weekBuckets) {
      if (ktmDayMs >= bucket.startMs && ktmDayMs < bucket.endMs) {
        bucket.count += 1;
        break;
      }
    }
  }

  return {
    standardShiftHours,
    workingDays,
    completedTasksByWeek: weekBuckets.map(({ weekStart, label, count }) => ({
      weekStart,
      label,
      count,
    })),
  };
}
