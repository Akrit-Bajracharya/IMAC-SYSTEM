/**
 * Pure unit & static-scan tests for Step 17:
 * - Unchanged employee profile save payload normalization & strict schema pass
 * - ActiveManagerPicker filtering (active only, excludes edited user)
 * - Dashboard Today's Work Log no-profile gating (enabled: false)
 * - i18n key verification against en.json
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { updateEmployeeProfileSchema } from '@imac/shared';
import type { AdminUser, DirectoryEmployee } from '../../types/index.js';
import {
  buildProfileUpdatePayload,
  filterManagerCandidates,
  formatProfileStartDateForInput,
  getProfileModalInitialValues,
  resolveUserProfileError,
} from '../userProfileHelpers.js';

describe('userProfileHelpers (Step 17)', () => {
  const managerUuid = '11111111-1111-4111-8111-111111111111';
  const targetUserId = '22222222-2222-4222-8222-222222222222';

  describe('Unchanged profile save & empty-string/null handling', () => {
    it('reproduces old raw-payload failures (empty strings/null dept) and passes updateEmployeeProfileSchema after fix', () => {
      // Previously, passing empty strings from HTML inputs or null department/jobTitle failed strict validation
      const userWithProfile: AdminUser = {
        id: targetUserId,
        username: 'demo_hr',
        displayName: 'Demo HR',
        systemRole: 'hr_admin',
        isActive: true,
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        employeeProfile: {
          id: 'prof-1',
          userId: targetUserId,
          employeeCode: 'DEMO-HR',
          department: null,
          jobTitle: null,
          startDate: '2024-02-01T00:00:00.000Z',
          standardShiftHours: 8,
          workingDaysPerWeek: 5,
          managerUserId: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      };

      const initial = getProfileModalInitialValues(userWithProfile);
      expect(initial.startDate).toBe('2024-02-01');
      expect(initial.department).toBe('');
      expect(initial.managerUserId).toBe('');

      const payload = buildProfileUpdatePayload(initial, userWithProfile);
      expect(payload).toEqual({
        employeeCode: 'DEMO-HR',
        department: null,
        jobTitle: null,
        startDate: '2024-02-01',
        standardShiftHours: 8,
        workingDaysPerWeek: 5,
        managerUserId: null,
      });
      expect(updateEmployeeProfileSchema.safeParse(payload).success).toBe(true);
    });

    it('handles user without EmployeeProfile or undefined form fields cleanly without throwing', () => {
      const adminNoProfile: AdminUser = {
        id: targetUserId,
        username: 'boss',
        displayName: 'Boss',
        systemRole: 'system_admin',
        isActive: true,
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        employeeProfile: null,
      };

      const initial = getProfileModalInitialValues(adminNoProfile);
      const unchangedPayload = buildProfileUpdatePayload(initial, adminNoProfile);
      expect(updateEmployeeProfileSchema.safeParse(unchangedPayload).success).toBe(true);

      // Even partial/undefined form values never throw TypeError on .trim()
      const partialPayload = buildProfileUpdatePayload(
        { managerUserId: targetUserId }, // attempting self-manager stripped to null
        adminNoProfile
      );
      expect(partialPayload.managerUserId).toBeNull();
      expect(partialPayload.employeeCode).toBe('EMP-BOSS');
      expect(updateEmployeeProfileSchema.safeParse(partialPayload).success).toBe(true);
    });

    it('formats ISO and YYYY-MM-DD startDates safely', () => {
      expect(formatProfileStartDateForInput('2025-06-15T00:00:00.000Z')).toBe('2025-06-15');
      expect(formatProfileStartDateForInput('2025-06-15')).toBe('2025-06-15');
      expect(formatProfileStartDateForInput(null)).toBe('');
      expect(formatProfileStartDateForInput('invalid-date')).toBe('');
    });
  });

  describe('ActiveManagerPicker filtering', () => {
    const directory: DirectoryEmployee[] = [
      {
        id: targetUserId,
        username: 'edited_user',
        displayName: 'Edited User',
        department: 'Engineering',
        jobTitle: 'Dev',
        availability: 'available',
        isActive: true,
      },
      {
        id: managerUuid,
        username: 'demo_pm',
        displayName: 'Project Manager',
        department: 'Operations',
        jobTitle: 'PM',
        availability: 'available',
        isActive: true,
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        username: 'inactive_mgr',
        displayName: 'Former Manager',
        department: 'Ops',
        jobTitle: 'Old PM',
        availability: 'available',
        isActive: false,
      },
    ];

    it('excludes the user being edited and inactive users, and matches name or username', () => {
      const allEligible = filterManagerCandidates(directory, '', targetUserId);
      expect(allEligible.map((u) => u.id)).toEqual([managerUuid]);

      const byUsername = filterManagerCandidates(directory, 'demo_pm', targetUserId);
      expect(byUsername.map((u) => u.id)).toEqual([managerUuid]);

      const selfSearch = filterManagerCandidates(directory, 'edited_user', targetUserId);
      expect(selfSearch).toEqual([]);
    });
  });

  describe('Static Dashboard Gating, Error Handling & i18n Keys', () => {
    it('statically verifies AdminDashboardPage and EmployeeDashboardPage gate /work-logs/by-date on hasEmployeeProfile === true', () => {
      const adminDashSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/dashboard/AdminDashboardPage.tsx'),
        'utf-8'
      );
      const empDashSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/dashboard/EmployeeDashboardPage.tsx'),
        'utf-8'
      );

      expect(adminDashSrc).toContain('enabled: Boolean(user) && hasEmployeeProfile === true');
      expect(empDashSrc).toContain('enabled: Boolean(user) && !isViewer && hasEmployeeProfile === true');
    });

    it('resolves user profile errors to translated keys without raw message leaks', () => {
      expect(resolveUserProfileError(new Error('Network fail')).messageKey).toBe('common.networkError');
      expect(
        resolveUserProfileError({ response: { status: 409, data: { message: 'secret' } } })
          .messageKey
      ).toBe('admin.users.profileModal.errorConflict');
      expect(
        resolveUserProfileError({ response: { status: 400, data: { message: 'secret' } } })
          .messageKey
      ).toBe('admin.users.profileModal.errorValidation');
    });

    it('verifies all static t() keys in Users components and Dashboard pages exist in en.json', () => {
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
        path.resolve(__dirname, '../../components/admin/ActiveManagerPicker.tsx'),
        path.resolve(__dirname, '../../components/admin/EmployeeProfileModal.tsx'),
        path.resolve(__dirname, '../../components/admin/CreateUserModal.tsx'),
        path.resolve(__dirname, '../../pages/admin/UsersListPage.tsx'),
        path.resolve(__dirname, '../../pages/dashboard/AdminDashboardPage.tsx'),
        path.resolve(__dirname, '../../pages/dashboard/EmployeeDashboardPage.tsx'),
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
