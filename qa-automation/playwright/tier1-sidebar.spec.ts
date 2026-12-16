import { test } from '@playwright/test';
import { type Tier1Role } from './global-setup.js';
import {
  failWithScreenshot,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';

/**
 * Expected sidebar link names derived strictly from `apps/api/src/lib/permissions.ts`
 * plus approved project decisions:
 * - dashboard:read -> all 5 roles (permissions.ts:100)
 * - user:read -> system_admin, hr_admin (permissions.ts:141,148)
 * - workrole:read -> system_admin only (permissions.ts:130,136)
 * - project:read -> system_admin, pm, employee, viewer; Step 20b excludes hr_admin from /admin/projects (permissions.ts:94)
 * - directory -> all 5 roles (directory endpoint)
 * - worklog:writeOwn / worklog:exportOwn / worklog:readOwn -> non-viewer per Step 14 (permissions.ts:76-86)
 * - leaveRequest:readOwn -> non-viewer (permissions.ts:156,159)
 * - leaveRequest:readApprovals -> system_admin only (permissions.ts:161,163; decision: HR & PM cannot approve leave)
 * - leaveType:read -> system_admin, hr_admin (permissions.ts:143,148)
 * - leaveCalendar:read -> non-viewer (permissions.ts:174-175)
 * - leaveReport:read (admin/HR, permissions.ts:177-179) & leaveReport:readTeam (PM, Step 26, permissions.ts:182-184)
 * - overtime:readOwn / overtime:readApprovals -> non-viewer (permissions.ts:166-171)
 * - overtimeReport:read (admin/HR, permissions.ts:178-179) & overtimeReport:readTeam (PM, Step 26, permissions.ts:183-184)
 * - notification:read -> all 5 roles (permissions.ts:98,101)
 * - settings:read -> system_admin only (permissions.ts:126,136)
 * - auditlog:read -> system_admin only (permissions.ts:128,136)
 */
const SIDEBAR_CASES: Array<{
  id: string;
  role: Tier1Role;
  landingUrl: string;
  expectedLinks: string[];
  mustNotSee: string[];
  permissionCitation: string;
}> = [
  {
    id: 'PW-NAV-ADMIN',
    role: 'demo_admin',
    landingUrl: '/admin',
    expectedLinks: [
      'Dashboard',
      'Users',
      'Work Roles',
      'Projects',
      'Directory',
      'Daily Log',
      'Work Log History',
      'Export Logs',
      'My Leave',
      'Leave Approvals',
      'Leave Policies',
      'Team Calendar',
      'Leave Report',
      'My Overtime',
      'Overtime Approvals',
      'Overtime Report',
      'Notifications',
      'Settings',
      'Audit Log',
    ],
    mustNotSee: [],
    permissionCitation: 'permissions.ts:76-101, 126-136, 141-195',
  },
  {
    id: 'PW-NAV-HR',
    role: 'demo_hr',
    landingUrl: '/admin',
    expectedLinks: [
      'Dashboard',
      'Users',
      'Directory',
      'Daily Log',
      'Work Log History',
      'Export Logs',
      'My Leave',
      'Leave Policies',
      'Team Calendar',
      'Leave Report',
      'My Overtime',
      'Overtime Approvals',
      'Overtime Report',
      'Notifications',
    ],
    mustNotSee: ['Work Roles', 'Projects', 'Leave Approvals', 'Settings', 'Audit Log'],
    permissionCitation:
      'permissions.ts:126-148 (no settings/auditlog/workrole), 161-163 (no leaveRequest:readApprovals), 177-179 (reports); Step 20b excludes Projects',
  },
  {
    id: 'PW-NAV-PM',
    role: 'demo_pm',
    landingUrl: '/employee',
    expectedLinks: [
      'Dashboard',
      'Projects',
      'Directory',
      'Daily Log',
      'Work Log History',
      'Export Logs',
      'Notifications',
      'My Leave',
      'Team Calendar',
      'My Overtime',
      'Overtime Approvals',
      'Leave Report',
      'Overtime Report',
    ],
    mustNotSee: ['Users', 'Work Roles', 'Leave Approvals', 'Leave Policies', 'Settings', 'Audit Log'],
    permissionCitation:
      'permissions.ts:76-101, 156-175, 182-184 (leaveReport:readTeam & overtimeReport:readTeam); 161-163 (no leaveRequest:readApprovals)',
  },
  {
    id: 'PW-NAV-DEV',
    role: 'demo_dev',
    landingUrl: '/employee',
    expectedLinks: [
      'Dashboard',
      'Projects',
      'Directory',
      'Daily Log',
      'Work Log History',
      'Export Logs',
      'Notifications',
      'My Leave',
      'Team Calendar',
      'My Overtime',
      'Overtime Approvals',
    ],
    mustNotSee: [
      'Leave Report',
      'Overtime Report',
      'Leave Approvals',
      'Users',
      'Work Roles',
      'Leave Policies',
      'Settings',
      'Audit Log',
    ],
    permissionCitation:
      'permissions.ts:76-101, 156-175; 177-184 (no report access); 161-163 (no leave approvals)',
  },
  {
    id: 'PW-NAV-VIEWER',
    role: 'demo_viewer',
    landingUrl: '/employee',
    expectedLinks: ['Dashboard', 'Projects', 'Directory', 'Notifications'],
    mustNotSee: [
      'Daily Log',
      'Work Log History',
      'Export Logs',
      'My Leave',
      'Leave Approvals',
      'Leave Policies',
      'Team Calendar',
      'Leave Report',
      'My Overtime',
      'Overtime Approvals',
      'Overtime Report',
      'Users',
      'Work Roles',
      'Settings',
      'Audit Log',
    ],
    permissionCitation:
      'permissions.ts:80,86,94,98,100,155-184 (viewer limited to Dashboard/Projects/Directory/Notifications per Step 14)',
  },
];

test.describe('Playwright Tier 1 — Area 1: Sidebar Navigation Menu', () => {
  for (const tc of SIDEBAR_CASES) {
    test(`${tc.id} (${tc.role}) sidebar links match permissions.ts + decisions`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, tc.role);
      try {
        await page.goto(tc.landingUrl);
        await waitForAuthHydration(page);

        const nav = page.locator('aside nav[aria-label="Main navigation"]');
        if ((await nav.count()) === 0) {
          await recordBlocked(testInfo, {
            id: tc.id,
            area: 'Area 1: Sidebar Menu',
            role: tc.role,
            summary: `Verify visible sidebar link names for ${tc.role}`,
            actual: 'Element `aside nav[aria-label="Main navigation"]` does not exist on page.',
          });
          return;
        }

        const linkLocator = nav.locator('a');
        await linkLocator.first().waitFor({ state: 'visible', timeout: 10_000 });
        const actualLinks = (await linkLocator.allInnerTexts()).map((s) => s.trim()).filter(Boolean);

        const missingExpected = tc.expectedLinks.filter((name) => !actualLinks.includes(name));
        const unexpectedPresent = actualLinks.filter((name) => !tc.expectedLinks.includes(name));
        const forbiddenVisible = tc.mustNotSee.filter((name) => actualLinks.includes(name));

        if (
          missingExpected.length > 0 ||
          unexpectedPresent.length > 0 ||
          forbiddenVisible.length > 0 ||
          JSON.stringify(actualLinks) !== JSON.stringify(tc.expectedLinks)
        ) {
          await failWithScreenshot(page, testInfo, {
            id: tc.id,
            area: 'Area 1: Sidebar Menu',
            role: tc.role,
            summary: `Verify visible sidebar link names for ${tc.role} (${tc.permissionCitation})`,
            actual: [
              `Citation: ${tc.permissionCitation}`,
              `Expected (permissions.ts + decisions): [${tc.expectedLinks.join(', ')}]`,
              `Actual rendered menu: [${actualLinks.join(', ')}]`,
              missingExpected.length ? `Missing expected: [${missingExpected.join(', ')}]` : '',
              unexpectedPresent.length ? `Unexpected visible: [${unexpectedPresent.join(', ')}]` : '',
              forbiddenVisible.length ? `Forbidden links shown: [${forbiddenVisible.join(', ')}]` : '',
            ]
              .filter(Boolean)
              .join(' | '),
          });
        }

        if (errors.pageErrors.length > 0 || errors.consoleErrors.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: tc.id,
            area: 'Area 1: Sidebar Menu',
            role: tc.role,
            summary: `Zero runtime console/page errors for ${tc.role}`,
            actual: `pageErrors=${JSON.stringify(errors.pageErrors)}, consoleErrors=${JSON.stringify(errors.consoleErrors)}`,
          });
        }

        await recordPass(testInfo, {
          id: tc.id,
          area: 'Area 1: Sidebar Menu',
          role: tc.role,
          summary: `Visible sidebar link names match ${tc.permissionCitation}`,
          actual: `Matched exact ${actualLinks.length} link(s): [${actualLinks.join(', ')}]`,
        });
      } finally {
        await context.close();
      }
    });
  }
});
