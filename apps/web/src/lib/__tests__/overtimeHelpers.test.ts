/**
 * Pure unit & static-scan tests for Step 15 overtime request helpers,
 * viewer query gating, and i18n key coverage.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  canAccessOvertimeRequests,
  canCancelOvertimeRequest,
  formatOvertimeHours,
  getOvertimeBasePath,
  isQuarterHourStep,
  resolveOvertimeError,
} from '../overtimeHelpers.js';

describe('overtimeHelpers (Step 15)', () => {
  describe('Viewer query gating & role routing', () => {
    it('denies overtime access for viewer and allows all non-viewer roles', () => {
      expect(canAccessOvertimeRequests('viewer')).toBe(false);
      expect(canAccessOvertimeRequests(undefined)).toBe(false);
      expect(canAccessOvertimeRequests(null)).toBe(false);
      expect(canAccessOvertimeRequests('employee')).toBe(true);
      expect(canAccessOvertimeRequests('project_manager')).toBe(true);
      expect(canAccessOvertimeRequests('hr_admin')).toBe(true);
      expect(canAccessOvertimeRequests('system_admin')).toBe(true);
    });

    it('routes system_admin and hr_admin to /admin and project_manager/employee to /employee', () => {
      expect(getOvertimeBasePath('system_admin')).toBe('/admin');
      expect(getOvertimeBasePath('hr_admin')).toBe('/admin');
      expect(getOvertimeBasePath('project_manager')).toBe('/employee');
      expect(getOvertimeBasePath('employee')).toBe('/employee');
    });

    it('statically verifies MyOvertimePage and OvertimeApprovalsPage gate queries with canUseOvertime', () => {
      const myOvertimeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/overtime/MyOvertimePage.tsx'),
        'utf-8'
      );
      const approvalsSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/overtime/OvertimeApprovalsPage.tsx'),
        'utf-8'
      );

      expect(myOvertimeSrc).toContain('canAccessOvertimeRequests(user?.systemRole)');
      expect(myOvertimeSrc).toContain('enabled: Boolean(user && canUseOvertime)');
      expect(approvalsSrc).toContain('canAccessOvertimeRequests(user?.systemRole)');
      expect(approvalsSrc).toContain('enabled: Boolean(user && canUseOvertime)');
    });
  });

  describe('isQuarterHourStep & formatOvertimeHours', () => {
    it('validates 0.25-hour steps and formats whole/decimal numbers cleanly', () => {
      expect(isQuarterHourStep(0.25)).toBe(true);
      expect(isQuarterHourStep(1.5)).toBe(true);
      expect(isQuarterHourStep(4)).toBe(true);
      expect(isQuarterHourStep(1.1)).toBe(false);
      expect(isQuarterHourStep(Number.NaN)).toBe(false);

      expect(formatOvertimeHours(2)).toBe('2');
      expect(formatOvertimeHours(2.5)).toBe('2.5');
      expect(formatOvertimeHours(1.25)).toBe('1.25');
    });
  });

  describe('canCancelOvertimeRequest', () => {
    it('allows cancelling pending and future approved requests, but blocks today/past approved and final states', () => {
      expect(canCancelOvertimeRequest({ status: 'pending', workDate: '2026-06-15' }, '2026-06-15')).toBe(true);
      expect(canCancelOvertimeRequest({ status: 'approved', workDate: '2026-06-16' }, '2026-06-15')).toBe(true);
      expect(canCancelOvertimeRequest({ status: 'approved', workDate: '2026-06-15' }, '2026-06-15')).toBe(false);
      expect(canCancelOvertimeRequest({ status: 'approved', workDate: '2026-06-14' }, '2026-06-15')).toBe(false);
      expect(canCancelOvertimeRequest({ status: 'rejected', workDate: '2026-06-20' }, '2026-06-15')).toBe(false);
      expect(canCancelOvertimeRequest({ status: 'cancelled', workDate: '2026-06-20' }, '2026-06-15')).toBe(false);
    });
  });

  describe('resolveOvertimeError', () => {
    it('maps backend overtime error codes, statuses, and network failures cleanly', () => {
      expect(
        resolveOvertimeError({
          response: { status: 409, data: { error: 'overtime_on_approved_leave' } },
        }).messageKey
      ).toBe('overtime.errors.onApprovedLeave');

      expect(
        resolveOvertimeError({
          response: { status: 409, data: { error: 'overtime_duplicate_date' } },
        }).messageKey
      ).toBe('overtime.errors.duplicateDate');

      expect(
        resolveOvertimeError({
          response: { status: 400, data: { error: 'overtime_weekly_limit_exceeded' } },
        }).messageKey
      ).toBe('overtime.errors.weeklyLimitExceeded');

      expect(
        resolveOvertimeError({
          response: { status: 403, data: { error: 'self_approval_not_allowed' } },
        }).messageKey
      ).toBe('overtime.errors.selfApproval');

      expect(resolveOvertimeError(new Error('Network down')).messageKey).toBe(
        'common.networkError'
      );
    });
  });

  describe('i18n key check', () => {
    it('verifies every static t() key in overtime pages, settings page, and layouts exists in en.json', () => {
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
        path.resolve(__dirname, '../../pages/overtime/MyOvertimePage.tsx'),
        path.resolve(__dirname, '../../pages/overtime/OvertimeApprovalsPage.tsx'),
        path.resolve(__dirname, '../../pages/admin/WorkLogSettingsPage.tsx'),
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
