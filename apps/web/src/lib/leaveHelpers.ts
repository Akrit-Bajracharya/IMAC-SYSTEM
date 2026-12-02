import axios from 'axios';

const KATHMANDU_OFFSET_MS = 345 * 60 * 1000;

export function getCurrentKathmanduYear(now: Date = new Date()): number {
  const ktm = new Date(now.getTime() + KATHMANDU_OFFSET_MS);
  return ktm.getUTCFullYear();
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
