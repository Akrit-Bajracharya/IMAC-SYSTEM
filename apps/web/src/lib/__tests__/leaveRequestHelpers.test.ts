/**
 * Pure unit & static-scan tests for Step 14 leave request helpers, viewer query gating,
 * and i18n key coverage.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  canAccessLeaveRequests,
  canCancelLeaveRequest,
  canDecideLeaveRequests,
  estimateLeaveRequestDays,
  getLeaveBasePath,
  resolveLeaveRequestError,
} from '../leaveHelpers.js';

describe('leaveRequestHelpers (Step 14)', () => {
  describe('Viewer query gating & role routing (Amendments D & H)', () => {
    it('denies leave-request access for viewer and allows all non-viewer roles', () => {
      expect(canAccessLeaveRequests('viewer')).toBe(false);
      expect(canAccessLeaveRequests(undefined)).toBe(false);
      expect(canAccessLeaveRequests(null)).toBe(false);
      expect(canAccessLeaveRequests('employee')).toBe(true);
      expect(canAccessLeaveRequests('project_manager')).toBe(true);
      expect(canAccessLeaveRequests('hr_admin')).toBe(true);
      expect(canAccessLeaveRequests('system_admin')).toBe(true);
    });

    it('allows leave approval decisions ONLY for system_admin', () => {
      expect(canDecideLeaveRequests('system_admin')).toBe(true);
      expect(canDecideLeaveRequests('hr_admin')).toBe(false);
      expect(canDecideLeaveRequests('project_manager')).toBe(false);
      expect(canDecideLeaveRequests('employee')).toBe(false);
      expect(canDecideLeaveRequests('viewer')).toBe(false);
      expect(canDecideLeaveRequests(undefined)).toBe(false);
      expect(canDecideLeaveRequests(null)).toBe(false);
    });

    it('routes system_admin and hr_admin to /admin and project_manager/employee to /employee', () => {
      expect(getLeaveBasePath('system_admin')).toBe('/admin');
      expect(getLeaveBasePath('hr_admin')).toBe('/admin');
      expect(getLeaveBasePath('project_manager')).toBe('/employee');
      expect(getLeaveBasePath('employee')).toBe('/employee');
    });

    it('statically verifies MyLeavePage gates with canUseLeaveRequests and LeaveApprovalsPage gates with canApproveLeave', () => {
      const myLeaveSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/leave/MyLeavePage.tsx'),
        'utf-8'
      );
      const approvalsSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/leave/LeaveApprovalsPage.tsx'),
        'utf-8'
      );

      expect(myLeaveSrc).toContain('canAccessLeaveRequests(user?.systemRole)');
      expect(myLeaveSrc).toContain('enabled: Boolean(user && canUseLeaveRequests)');
      expect(approvalsSrc).toContain('canDecideLeaveRequests(user?.systemRole)');
      expect(approvalsSrc).toContain('enabled: Boolean(user && canApproveLeave)');
    });
  });

  describe('estimateLeaveRequestDays', () => {
    const holidays = [
      {
        id: 'h1',
        date: '2026-06-22',
        name: 'Public Holiday',
        optional: false,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'h2',
        date: '2026-06-23',
        name: 'Optional Holiday',
        optional: true,
        createdAt: '',
        updatedAt: '',
      },
    ];

    it('excludes only optional:false holidays and weekends', () => {
      // Mon 2026-06-22 (non-optional holiday) + Tue 2026-06-23 (optional holiday -> counted) + Wed 2026-06-24
      const res = estimateLeaveRequestDays({
        startDate: '2026-06-22',
        endDate: '2026-06-24',
        startHalf: false,
        endHalf: false,
        allowsHalfDay: true,
        workingDaysPerWeek: 5,
        holidays,
      });
      expect(res).toEqual({ valid: true, days: 2 });
    });

    it('rejects cross-year requests and zero working days', () => {
      expect(
        estimateLeaveRequestDays({
          startDate: '2026-12-31',
          endDate: '2027-01-01',
          startHalf: false,
          endHalf: false,
          allowsHalfDay: true,
          workingDaysPerWeek: 5,
          holidays: [],
        })
      ).toEqual({ valid: false, reasonKey: 'leave.errors.crossYearNotAllowed' });

      expect(
        estimateLeaveRequestDays({
          startDate: '2026-06-20',
          endDate: '2026-06-21',
          startHalf: false,
          endHalf: false,
          allowsHalfDay: true,
          workingDaysPerWeek: 5,
          holidays: [],
        })
      ).toEqual({ valid: false, reasonKey: 'leave.errors.zeroWorkingDays' });
    });
  });

  describe('canCancelLeaveRequest', () => {
    it('allows cancelling pending and future approved requests, but blocks started approved/rejected/cancelled', () => {
      expect(canCancelLeaveRequest({ status: 'pending', startDate: '2026-06-15' }, '2026-06-15')).toBe(true);
      expect(canCancelLeaveRequest({ status: 'approved', startDate: '2026-06-16' }, '2026-06-15')).toBe(true);
      expect(canCancelLeaveRequest({ status: 'approved', startDate: '2026-06-15' }, '2026-06-15')).toBe(false);
      expect(canCancelLeaveRequest({ status: 'approved', startDate: '2026-06-14' }, '2026-06-15')).toBe(false);
      expect(canCancelLeaveRequest({ status: 'rejected', startDate: '2026-06-20' }, '2026-06-15')).toBe(false);
      expect(canCancelLeaveRequest({ status: 'cancelled', startDate: '2026-06-20' }, '2026-06-15')).toBe(false);
    });
  });

  describe('resolveLeaveRequestError', () => {
    it('maps backend error codes and network errors cleanly', () => {
      expect(
        resolveLeaveRequestError({
          response: { status: 409, data: { error: 'leave_overlap' } },
        }).messageKey
      ).toBe('leave.errors.overlap');

      expect(
        resolveLeaveRequestError({
          response: { status: 400, data: { error: 'cross_year_not_allowed' } },
        }).messageKey
      ).toBe('leave.errors.crossYearNotAllowed');

      expect(
        resolveLeaveRequestError({
          response: { status: 403, data: { error: 'self_approval_not_allowed' } },
        }).messageKey
      ).toBe('leave.errors.selfApproval');

      expect(resolveLeaveRequestError(new Error('Network down')).messageKey).toBe(
        'common.networkError'
      );
    });
  });

  describe('i18n key check', () => {
    it('verifies every static t() key in leave pages and helpers exists in en.json', () => {
      const enPath = path.resolve(__dirname, '../../i18n/locales/en.json');
      const en = JSON.parse(fs.readFileSync(enPath, 'utf-8'));

      const hasKey = (obj: Record<string, unknown>, keyPath: string): boolean => {
        let cur: unknown = obj;
        for (const part of keyPath.split('.')) {
          if (!cur || typeof cur !== 'object' || !(part in cur)) return false;
          cur = (cur as Record<string, unknown>)[part];
        }
        return cur !== undefined;
      };

      const targetFiles = [
        path.resolve(__dirname, '../../pages/leave/MyLeavePage.tsx'),
        path.resolve(__dirname, '../../pages/leave/LeaveApprovalsPage.tsx'),
        path.resolve(__dirname, '../../components/layout/AdminLayout.tsx'),
        path.resolve(__dirname, '../../components/layout/EmployeeLayout.tsx'),
      ];

      const foundKeys = new Set<string>();
      const keyRegex = /\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g;
      for (const filePath of targetFiles) {
        const content = fs.readFileSync(filePath, 'utf-8');
        let m: RegExpExecArray | null;
        while ((m = keyRegex.exec(content)) !== null) {
          if (!m[1]!.endsWith('.')) foundKeys.add(m[1]!);
        }
      }

      expect(foundKeys.size).toBeGreaterThan(0);
      const missing = [...foundKeys].filter((k) => !hasKey(en, k));
      expect(missing).toEqual([]);
    });
  });
});
