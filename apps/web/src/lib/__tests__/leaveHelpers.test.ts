import { describe, it, expect } from 'vitest';
import {
  computeRemainingDays,
  formatLeaveDays,
  getCurrentKathmanduYear,
  isHalfDayStep,
} from '../leaveHelpers.js';

describe('leaveHelpers', () => {
  it('computes decimal and half-day remaining balances without float drift', () => {
    expect(computeRemainingDays(18, 1.5, 2.5)).toBe(17);
    expect(computeRemainingDays(0.1, 0.2, 0)).toBe(0.3);
    expect(computeRemainingDays(1, -2.5, 0.5)).toBe(-2);
  });

  it('validates 0.5-day steps cleanly', () => {
    expect(isHalfDayStep(0)).toBe(true);
    expect(isHalfDayStep(0.5)).toBe(true);
    expect(isHalfDayStep(12.5)).toBe(true);
    expect(isHalfDayStep(0.25)).toBe(false);
    expect(isHalfDayStep(1.3)).toBe(false);
  });

  it('formats integer and half-day counts cleanly', () => {
    expect(formatLeaveDays(12)).toBe('12');
    expect(formatLeaveDays(12.5)).toBe('12.5');
    expect(formatLeaveDays(-1.5)).toBe('-1.5');
  });

  it('resolves Kathmandu calendar year across midnight boundary (18:14 vs 18:15 UTC)', () => {
    expect(getCurrentKathmanduYear(new Date('2026-12-31T18:14:59.999Z'))).toBe(2026);
    expect(getCurrentKathmanduYear(new Date('2026-12-31T18:15:00.000Z'))).toBe(2027);
  });
});
