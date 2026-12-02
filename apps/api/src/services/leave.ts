import type { LeaveAccrualMode } from '@imac/shared';
import { getKathmanduDateTime } from './workLogReminder.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Converts a numeric or Prisma Decimal value to integer hundredths (2 decimal places).
 * Prevents IEEE-754 floating-point drift on decimal/half-day balance math.
 */
export function toHundredths(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/**
 * Converts integer hundredths back to a plain JS number with at most 2 decimals.
 */
export function fromHundredths(hundredths: number): number {
  return Math.round(hundredths) / 100;
}

/**
 * Computes remaining leave balance = allocated + adjusted - used using integer hundredths.
 */
export function computeRemainingDays(
  allocated: unknown,
  adjusted: unknown,
  used: unknown
): number {
  const remainingHundredths =
    toHundredths(allocated) + toHundredths(adjusted) - toHundredths(used);
  return fromHundredths(remainingHundredths);
}

/**
 * Applies a credit ('add') or debit ('deduct') adjustment to a balance using exact hundredths.
 */
export function applyBalanceAdjustment(params: {
  allocated: unknown;
  adjusted: unknown;
  used: unknown;
  direction: 'add' | 'deduct';
  amount: number;
}): {
  oldAdjusted: number;
  newAdjusted: number;
  delta: number;
  oldRemaining: number;
  newRemaining: number;
} {
  const allocCents = toHundredths(params.allocated);
  const oldAdjCents = toHundredths(params.adjusted);
  const usedCents = toHundredths(params.used);
  const amountCents = toHundredths(params.amount);
  const deltaCents = params.direction === 'deduct' ? -amountCents : amountCents;
  const newAdjCents = oldAdjCents + deltaCents;

  return {
    oldAdjusted: fromHundredths(oldAdjCents),
    newAdjusted: fromHundredths(newAdjCents),
    delta: fromHundredths(deltaCents),
    oldRemaining: fromHundredths(allocCents + oldAdjCents - usedCents),
    newRemaining: fromHundredths(allocCents + newAdjCents - usedCents),
  };
}

/**
 * Returns the current calendar year in Asia/Kathmandu (UTC+05:45).
 */
export function getKathmanduYear(now: Date = new Date()): number {
  const { dateStr } = getKathmanduDateTime(now);
  return parseInt(dateStr.slice(0, 4), 10);
}

/**
 * Returns inclusive start and exclusive end UTC Date-only bounds for a Kathmandu calendar year.
 * Matches PostgreSQL DATE (@db.Date) storage convention: YYYY-01-01 <= date < (YYYY+1)-01-01.
 */
export function getKathmanduYearDateRange(year: number): {
  startDate: Date;
  endExclusiveDate: Date;
} {
  return {
    startDate: new Date(Date.UTC(year, 0, 1)),
    endExclusiveDate: new Date(Date.UTC(year + 1, 0, 1)),
  };
}

/**
 * Parses and strictly validates query parameters for year-filtered leave endpoints.
 * Rejects any unexpected query parameter key or invalid/duplicate year value.
 */
export function parseStrictYearQuery(
  query: Record<string, unknown>,
  allowedKeys: readonly string[],
  now: Date = new Date()
): { ok: true; year: number } | { ok: false; message: string } {
  for (const key of Object.keys(query)) {
    if (!allowedKeys.includes(key)) {
      return { ok: false, message: `Unsupported query parameter: ${key}` };
    }
  }

  const rawYear = query['year'];
  if (rawYear === undefined) {
    return { ok: true, year: getKathmanduYear(now) };
  }

  if (typeof rawYear !== 'string' || !/^\d{4}$/.test(rawYear.trim())) {
    return { ok: false, message: 'Query parameter "year" must be a 4-digit integer (2000-2100)' };
  }

  const parsed = parseInt(rawYear.trim(), 10);
  if (parsed < 2000 || parsed > 2100) {
    return { ok: false, message: 'Query parameter "year" must be between 2000 and 2100' };
  }

  return { ok: true, year: parsed };
}

export function formatUtcDateOnly(date: Date): string {
  return new Date(Math.floor(date.getTime() / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Parses a validated YYYY-MM-DD calendar string into UTC midnight Date for PostgreSQL @db.Date.
 */
export function parseCalendarDateUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y!, m! - 1, d!));
}

export function formatLeaveType(lt: {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  annualAllowanceDays: unknown;
  accrualMode: LeaveAccrualMode | string;
  carryOverMaxDays: unknown;
  requiresDocumentAfterDays: number | null;
  allowsHalfDay: boolean;
  preventNegativeBalance: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: lt.id,
    code: lt.code,
    name: lt.name,
    paid: lt.paid,
    annualAllowanceDays: fromHundredths(toHundredths(lt.annualAllowanceDays)),
    accrualMode: lt.accrualMode as LeaveAccrualMode,
    carryOverMaxDays: fromHundredths(toHundredths(lt.carryOverMaxDays)),
    requiresDocumentAfterDays: lt.requiresDocumentAfterDays,
    allowsHalfDay: lt.allowsHalfDay,
    preventNegativeBalance: lt.preventNegativeBalance,
    active: lt.active,
    createdAt: lt.createdAt,
    updatedAt: lt.updatedAt,
  };
}

export function formatHoliday(h: {
  id: string;
  date: Date;
  name: string;
  optional: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: h.id,
    date: h.date.toISOString().slice(0, 10),
    name: h.name,
    optional: h.optional,
    createdAt: h.createdAt,
    updatedAt: h.updatedAt,
  };
}

export function formatLeaveBalance<
  T extends {
    id: string;
    employeeProfileId: string;
    leaveTypeId: string;
    year: number;
    allocated: unknown;
    used: unknown;
    adjusted: unknown;
    createdAt: Date;
    updatedAt: Date;
    leaveType?: {
      id: string;
      code: string;
      name: string;
      paid: boolean;
      annualAllowanceDays: unknown;
      accrualMode: LeaveAccrualMode | string;
      carryOverMaxDays: unknown;
      requiresDocumentAfterDays: number | null;
      allowsHalfDay: boolean;
      preventNegativeBalance: boolean;
      active: boolean;
      createdAt: Date;
      updatedAt: Date;
    };
  },
>(row: T) {
  const allocated = fromHundredths(toHundredths(row.allocated));
  const used = fromHundredths(toHundredths(row.used));
  const adjusted = fromHundredths(toHundredths(row.adjusted));
  const remaining = computeRemainingDays(allocated, adjusted, used);

  return {
    id: row.id,
    employeeProfileId: row.employeeProfileId,
    leaveTypeId: row.leaveTypeId,
    year: row.year,
    allocated,
    used,
    adjusted,
    remaining,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.leaveType ? { leaveType: formatLeaveType(row.leaveType) } : {}),
  };
}
