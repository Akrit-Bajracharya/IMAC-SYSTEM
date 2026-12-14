import { describe, it, expect } from 'vitest';
import {
  clampPercent,
  getInitials,
  normalizeRequestStatus,
  paginateItems,
} from '../uiHelpers.js';

describe('uiHelpers (Step 25a)', () => {
  describe('getInitials', () => {
    it('extracts two uppercase initials for multi-word names', () => {
      expect(getInitials('Demo Dev')).toBe('DD');
      expect(getInitials('  sita   maya   shrestha ')).toBe('SM');
    });

    it('extracts up to two characters for single-word names', () => {
      expect(getInitials('Akrit')).toBe('AK');
      expect(getInitials('X')).toBe('X');
    });

    it('returns fallback ? for empty, whitespace, or nullish names', () => {
      expect(getInitials('')).toBe('?');
      expect(getInitials('   ')).toBe('?');
      expect(getInitials(null)).toBe('?');
      expect(getInitials(undefined)).toBe('?');
    });
  });

  describe('clampPercent', () => {
    it('clamps values to [0, 100] and rounds integers', () => {
      expect(clampPercent(-15)).toBe(0);
      expect(clampPercent(0)).toBe(0);
      expect(clampPercent(40.4)).toBe(40);
      expect(clampPercent(68.7)).toBe(69);
      expect(clampPercent(150)).toBe(100);
    });

    it('returns 0 for non-finite numbers', () => {
      expect(clampPercent(Number.NaN)).toBe(0);
      expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(0);
    });
  });

  describe('normalizeRequestStatus', () => {
    it('normalizes valid statuses case-insensitively', () => {
      expect(normalizeRequestStatus('Pending')).toBe('pending');
      expect(normalizeRequestStatus('APPROVED')).toBe('approved');
      expect(normalizeRequestStatus(' rejected ')).toBe('rejected');
      expect(normalizeRequestStatus('Cancelled')).toBe('cancelled');
    });

    it('falls back to pending for unknown or empty statuses', () => {
      expect(normalizeRequestStatus('')).toBe('pending');
      expect(normalizeRequestStatus('unknown')).toBe('pending');
      expect(normalizeRequestStatus(null)).toBe('pending');
    });
  });

  describe('paginateItems', () => {
    const sample = Array.from({ length: 23 }, (_, i) => `row-${i + 1}`);

    it('slices first, middle, and final pages accurately', () => {
      const p1 = paginateItems(sample, 1, 10);
      expect(p1.items).toHaveLength(10);
      expect(p1.items[0]).toBe('row-1');
      expect(p1.startItem).toBe(1);
      expect(p1.endItem).toBe(10);
      expect(p1.totalPages).toBe(3);

      const p3 = paginateItems(sample, 3, 10);
      expect(p3.items).toEqual(['row-21', 'row-22', 'row-23']);
      expect(p3.startItem).toBe(21);
      expect(p3.endItem).toBe(23);
    });

    it('clamps out-of-range page numbers and handles empty arrays', () => {
      const over = paginateItems(sample, 99, 10);
      expect(over.page).toBe(3);
      expect(over.items).toHaveLength(3);

      const empty = paginateItems([], 2, 10);
      expect(empty.items).toEqual([]);
      expect(empty.page).toBe(1);
      expect(empty.totalPages).toBe(1);
      expect(empty.startItem).toBe(0);
      expect(empty.endItem).toBe(0);
    });
  });
});
