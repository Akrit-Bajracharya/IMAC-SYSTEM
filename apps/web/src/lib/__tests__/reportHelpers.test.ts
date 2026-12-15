/**
 * Pure unit & static-scan tests for Step 16 Team Calendar & Admin Reports helpers,
 * CSV formula-injection escaping, viewer query gating, and i18n key coverage.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  buildCsvString,
  buildLeaveReportEmployeesCsv,
  buildLeaveReportTypesCsv,
  buildOvertimeReportEmployeesCsv,
  buildOvertimeReportWeeksCsv,
  canAccessAdminReports,
  canAccessReports,
  canAccessTeamCalendar,
  escapeCsvCell,
  isMonthWithinCalendarRange,
  resolveReportError,
  shiftMonthString,
} from '../reportHelpers.js';

describe('reportHelpers (Step 16)', () => {
  describe('CSV escaping & formula-injection prevention', () => {
    it('escapes cells beginning with =, +, -, or @ (with or without leading whitespace)', () => {
      expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
      expect(escapeCsvCell('=1+1')).toBe("'=1+1");
      expect(escapeCsvCell('+1+1')).toBe("'+1+1");
      expect(escapeCsvCell('-A1')).toBe("'-A1");
      expect(escapeCsvCell('@SUM(1,2)')).toBe(`"'@SUM(1,2)"`);
      expect(escapeCsvCell('  =1+1')).toBe("'  =1+1");
      expect(escapeCsvCell('\t+1')).toBe("'\t+1");
    });

    it('quotes commas, quotes, and newlines properly and leaves safe values untouched', () => {
      expect(escapeCsvCell('Alice Dev')).toBe('Alice Dev');
      expect(escapeCsvCell('Dev, Senior')).toBe('"Dev, Senior"');
      expect(escapeCsvCell('Line "A"')).toBe('"Line ""A"""');
      expect(escapeCsvCell(null)).toBe('');
      expect(escapeCsvCell(undefined)).toBe('');
      expect(escapeCsvCell(12.5)).toBe('12.5');
    });

    it('leaves numbers (including negative numbers) unprefixed while escaping text formula prefixes', () => {
      expect(escapeCsvCell(-2)).toBe('-2');
      expect(escapeCsvCell(-1.5)).toBe('-1.5');
      expect(escapeCsvCell(0)).toBe('0');
      expect(escapeCsvCell(12.5)).toBe('12.5');
      expect(escapeCsvCell('-2')).toBe("'-2");
    });

    it('pins exact headers for all 4 CSV exports and formats negative adjustments without a quote prefix', () => {
      const typesCsv = buildLeaveReportTypesCsv([], 2026);
      expect(typesCsv).toBe(
        'Year,Leave Type Code,Leave Type Name,Paid,Active,Approved Days,Pending Requests,Approved Requests,Rejected Requests,Cancelled Requests'
      );

      const leaveEmpCsv = buildLeaveReportEmployeesCsv(
        [
          {
            employeeProfileId: 'ep-1',
            displayName: 'Alice Dev',
            employeeCode: 'DEV-01',
            department: '=Engineering',
            totalAllocated: 18,
            totalAdjusted: -2.5,
            totalUsed: 1,
            totalRemaining: 14.5,
            balances: [
              {
                leaveTypeId: 'lt-1',
                leaveTypeCode: 'ANNUAL',
                leaveTypeName: 'Annual Leave',
                allocated: 18,
                adjusted: -2.5,
                used: 1,
                remaining: 14.5,
              },
            ],
          },
        ],
        2026
      );
      const leaveEmpLines = leaveEmpCsv.split('\r\n');
      expect(leaveEmpLines[0]).toBe(
        'Year,Employee Name,Employee Code,Department,Leave Type Code,Leave Type Name,Allocated,Adjusted,Used,Remaining'
      );
      expect(leaveEmpLines[1]).toBe(
        "2026,Alice Dev,DEV-01,'=Engineering,ANNUAL,Annual Leave,18,-2.5,1,14.5"
      );

      const otEmpCsv = buildOvertimeReportEmployeesCsv([], '2026-12-01', '2026-12-10');
      expect(otEmpCsv).toBe(
        'From,To,Employee Name,Employee Code,Department,Paid Hours,Compensatory Hours,Total Approved Hours,Approved Requests'
      );

      const otWeekCsv = buildOvertimeReportWeeksCsv([], '2026-12-01', '2026-12-10');
      expect(otWeekCsv).toBe(
        'From,To,Week Start,Week End,Paid Hours,Compensatory Hours,Total Approved Hours,Approved Requests'
      );
    });

    it('builds safe CSV output for leave and overtime reports without reason fields', () => {
      const csv = buildCsvString(
        ['Employee', 'Formula'],
        [['Alice, Bob', '=HYPERLINK("http://evil")']]
      );
      const lines = csv.split('\r\n');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toBe(`"Alice, Bob","'=HYPERLINK(""http://evil"")"`);

      const leaveCsv = buildLeaveReportTypesCsv(
        [
          {
            leaveTypeId: 'lt-1',
            code: '=ANNUAL',
            name: 'Annual Leave',
            paid: true,
            active: true,
            approvedDays: 3.5,
            countsByStatus: { pending: 1, approved: 2, rejected: 0, cancelled: 0 },
          },
        ],
        2026
      );
      expect(leaveCsv).toContain("'=ANNUAL");

      const otCsv = buildOvertimeReportEmployeesCsv(
        [
          {
            employeeProfileId: 'ep-1',
            displayName: '@Alice',
            employeeCode: 'DEV-1',
            department: 'Engineering',
            paidHours: 2.5,
            compensatoryHours: 1,
            totalHours: 3.5,
            requestCount: 2,
          },
        ],
        '2026-12-01',
        '2026-12-04'
      );
      expect(otCsv).toContain("'@Alice");
    });
  });

  describe('Month range helpers & Role Gating', () => {
    it('shifts YYYY-MM months and validates 12-month bounds cleanly', () => {
      expect(shiftMonthString('2026-12', 1)).toBe('2027-01');
      expect(shiftMonthString('2026-01', -1)).toBe('2025-12');
      expect(shiftMonthString('2026-12', -12)).toBe('2025-12');
      expect(shiftMonthString('2026-12', 12)).toBe('2027-12');

      expect(isMonthWithinCalendarRange('2025-12', '2025-12', '2027-12')).toBe(true);
      expect(isMonthWithinCalendarRange('2025-11', '2025-12', '2027-12')).toBe(false);
      expect(isMonthWithinCalendarRange('2028-01', '2025-12', '2027-12')).toBe(false);
    });

    it('gates TeamCalendar and Admin Reports accurately by role and in TSX pages', () => {
      expect(canAccessTeamCalendar('viewer')).toBe(false);
      expect(canAccessTeamCalendar('employee')).toBe(true);
      expect(canAccessTeamCalendar('project_manager')).toBe(true);
      expect(canAccessTeamCalendar('hr_admin')).toBe(true);
      expect(canAccessTeamCalendar('system_admin')).toBe(true);

      expect(canAccessAdminReports('system_admin')).toBe(true);
      expect(canAccessAdminReports('hr_admin')).toBe(true);
      expect(canAccessAdminReports('project_manager')).toBe(false);
      expect(canAccessAdminReports('employee')).toBe(false);
      expect(canAccessAdminReports('viewer')).toBe(false);

      expect(canAccessReports('system_admin')).toBe(true);
      expect(canAccessReports('hr_admin')).toBe(true);
      expect(canAccessReports('project_manager')).toBe(true);
      expect(canAccessReports('employee')).toBe(false);
      expect(canAccessReports('viewer')).toBe(false);

      const calSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/leave/TeamCalendarPage.tsx'),
        'utf-8'
      );
      expect(calSrc).toContain('canAccessTeamCalendar(user?.systemRole)');
      expect(calSrc).toContain('enabled: Boolean(user && canView)');

      const leaveRepSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/leave/LeaveReportPage.tsx'),
        'utf-8'
      );
      expect(leaveRepSrc).toContain('canAccessReports(user?.systemRole)');
      expect(leaveRepSrc).toContain('enabled: Boolean(user && canView)');

      const otRepSrc = fs.readFileSync(
        path.resolve(__dirname, '../../pages/overtime/OvertimeReportPage.tsx'),
        'utf-8'
      );
      expect(otRepSrc).toContain('canAccessReports(user?.systemRole)');
      expect(otRepSrc).toContain('enabled: Boolean(user && canView && rangeOk)');
    });
  });

  describe('resolveReportError & i18n keys', () => {
    it('resolves error classes cleanly and verifies every static t() key exists in en.json', () => {
      expect(resolveReportError(new Error('Network down')).messageKey).toBe('common.networkError');
      expect(resolveReportError({ response: { status: 403 } }).messageKey).toBe(
        'reports.errors.forbidden'
      );
      expect(resolveReportError({ response: { status: 400 } }).messageKey).toBe(
        'reports.errors.validation'
      );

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
        path.resolve(__dirname, '../../pages/leave/TeamCalendarPage.tsx'),
        path.resolve(__dirname, '../../pages/leave/LeaveReportPage.tsx'),
        path.resolve(__dirname, '../../pages/overtime/OvertimeReportPage.tsx'),
        path.resolve(__dirname, '../dashboardHelpers.ts'),
        path.resolve(__dirname, '../../components/dashboard/DashboardSummarySection.tsx'),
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
      // Also check dashboard summary card titleKeys and units
      const labelRegex = /['"](dashboard\.summary\.[a-zA-Z0-9_.]+)['"]/g;
      const dashHelpers = fs.readFileSync(
        path.resolve(__dirname, '../dashboardHelpers.ts'),
        'utf-8'
      );
      let lm: RegExpExecArray | null;
      while ((lm = labelRegex.exec(dashHelpers)) !== null) {
        foundKeys.add(lm[1]!);
      }

      expect(foundKeys.size).toBeGreaterThan(0);
      const missing = [...foundKeys].filter((k) => !hasKey(en, k));
      expect(missing).toEqual([]);
    });
  });
});
