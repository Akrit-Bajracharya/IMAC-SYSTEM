import { expect, test, type Page } from '@playwright/test';
import { TIER1_ROLES, type Tier1Meta, type Tier1Role } from './global-setup.js';
import {
  failWithScreenshot,
  loadTier1Meta,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';

type RouteOutcome = 'allow' | 'refuse' | 'not_found' | { redirectTo: string };

interface RouteCheckDef {
  id: string;
  group: string;
  path: (meta: Tier1Meta) => string;
  needsFixture?: boolean;
  permissionCitation: string;
  expectedByRole: Record<Tier1Role, RouteOutcome>;
}

const ROUTE_MATRIX: RouteCheckDef[] = [
  // Auth & Top-level redirects
  {
    id: 'PW-URL-CHANGE-PW',
    group: 'Auth & Redirects',
    path: () => '/change-password',
    permissionCitation: 'router/index.tsx:161-163 (all authenticated roles)',
    expectedByRole: {
      demo_admin: 'allow',
      demo_hr: 'allow',
      demo_pm: 'allow',
      demo_dev: 'allow',
      demo_viewer: 'allow',
    },
  },
  {
    id: 'PW-URL-ROOT',
    group: 'Auth & Redirects',
    path: () => '/',
    permissionCitation: 'permissions.ts:100 (dashboard:read -> /admin or /employee)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin' },
      demo_hr: { redirectTo: '/admin' },
      demo_pm: { redirectTo: '/employee' },
      demo_dev: { redirectTo: '/employee' },
      demo_viewer: { redirectTo: '/employee' },
    },
  },
  {
    id: 'PW-URL-REDIR-PROJECTS',
    group: 'Auth & Redirects',
    path: () => '/projects',
    permissionCitation: 'permissions.ts:94 (project:read) + Step 20b excludes hr_admin from projects',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/projects' },
      demo_hr: { redirectTo: '/admin' },
      demo_pm: { redirectTo: '/employee/projects' },
      demo_dev: { redirectTo: '/employee/projects' },
      demo_viewer: { redirectTo: '/employee/projects' },
    },
  },
  {
    id: 'PW-URL-REDIR-PROJ-DETAIL',
    group: 'Auth & Redirects',
    path: (m) => `/projects/${m.fixtureProjectId}`,
    needsFixture: true,
    permissionCitation: 'permissions.ts:94 + Step 20b excludes hr_admin from /admin/projects/:id',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/projects/' },
      demo_hr: { redirectTo: '/admin' },
      demo_pm: { redirectTo: '/employee/projects/' },
      demo_dev: { redirectTo: '/employee/projects/' },
      demo_viewer: { redirectTo: '/employee/projects/' },
    },
  },
  {
    id: 'PW-URL-REDIR-TASK-DETAIL',
    group: 'Auth & Redirects',
    path: (m) => `/projects/${m.fixtureProjectId}/tasks/${m.fixtureTaskId}`,
    needsFixture: true,
    permissionCitation: 'permissions.ts:95 (task:read) + Step 20b excludes hr_admin',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/projects/' },
      demo_hr: { redirectTo: '/admin' },
      demo_pm: { redirectTo: '/employee/projects/' },
      demo_dev: { redirectTo: '/employee/projects/' },
      demo_viewer: { redirectTo: '/employee/projects/' },
    },
  },
  {
    id: 'PW-URL-REDIR-WORKLOG',
    group: 'Auth & Redirects',
    path: () => '/work-log',
    permissionCitation: 'permissions.ts:80 (worklog:writeOwn excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/work-log' },
      demo_hr: { redirectTo: '/admin/work-log' },
      demo_pm: { redirectTo: '/employee/work-log' },
      demo_dev: { redirectTo: '/employee/work-log' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-WORKLOG-HIST',
    group: 'Auth & Redirects',
    path: () => '/work-log/history',
    permissionCitation: 'permissions.ts:77 + Step 14 excludes viewer from Work Log UI',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/work-log/history' },
      demo_hr: { redirectTo: '/admin/work-log/history' },
      demo_pm: { redirectTo: '/employee/work-log/history' },
      demo_dev: { redirectTo: '/employee/work-log/history' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-WORKLOG-EXP',
    group: 'Auth & Redirects',
    path: () => '/work-log/export',
    permissionCitation: 'permissions.ts:86 (worklog:exportOwn excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/work-log/export' },
      demo_hr: { redirectTo: '/admin/work-log/export' },
      demo_pm: { redirectTo: '/employee/work-log/export' },
      demo_dev: { redirectTo: '/employee/work-log/export' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-NOTIF',
    group: 'Auth & Redirects',
    path: () => '/notifications',
    permissionCitation: 'permissions.ts:98 (notification:read -> all 5 roles)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/notifications' },
      demo_hr: { redirectTo: '/admin/notifications' },
      demo_pm: { redirectTo: '/employee/notifications' },
      demo_dev: { redirectTo: '/employee/notifications' },
      demo_viewer: { redirectTo: '/employee/notifications' },
    },
  },
  {
    id: 'PW-URL-REDIR-LEAVE',
    group: 'Auth & Redirects',
    path: () => '/leave',
    permissionCitation: 'permissions.ts:156 (leaveRequest:readOwn excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/leave' },
      demo_hr: { redirectTo: '/admin/leave' },
      demo_pm: { redirectTo: '/employee/leave' },
      demo_dev: { redirectTo: '/employee/leave' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-LEAVEAPP',
    group: 'Auth & Redirects',
    path: () => '/leave-approvals',
    permissionCitation: 'permissions.ts:161 (leaveRequest:readApprovals = system_admin only)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/leave-approvals' },
      demo_hr: { redirectTo: '/admin' },
      demo_pm: { redirectTo: '/employee' },
      demo_dev: { redirectTo: '/employee' },
      demo_viewer: { redirectTo: '/employee' },
    },
  },
  {
    id: 'PW-URL-REDIR-LEAVECAL',
    group: 'Auth & Redirects',
    path: () => '/leave-calendar',
    permissionCitation: 'permissions.ts:174 (leaveCalendar:read excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/leave-calendar' },
      demo_hr: { redirectTo: '/admin/leave-calendar' },
      demo_pm: { redirectTo: '/employee/leave-calendar' },
      demo_dev: { redirectTo: '/employee/leave-calendar' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-LEAVEREPORT',
    group: 'Auth & Redirects',
    path: () => '/leave-report',
    permissionCitation: 'permissions.ts:177 (admin/HR) + 182 (PM leaveReport:readTeam; Step 26)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/leave-report' },
      demo_hr: { redirectTo: '/admin/leave-report' },
      demo_pm: { redirectTo: '/employee/leave-report' },
      demo_dev: { redirectTo: '/employee' },
      demo_viewer: { redirectTo: '/employee' },
    },
  },
  {
    id: 'PW-URL-REDIR-OT',
    group: 'Auth & Redirects',
    path: () => '/overtime',
    permissionCitation: 'permissions.ts:166 (overtime:readOwn excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/overtime' },
      demo_hr: { redirectTo: '/admin/overtime' },
      demo_pm: { redirectTo: '/employee/overtime' },
      demo_dev: { redirectTo: '/employee/overtime' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-OTAPP',
    group: 'Auth & Redirects',
    path: () => '/overtime-approvals',
    permissionCitation: 'permissions.ts:169 (overtime:readApprovals excludes viewer)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/overtime-approvals' },
      demo_hr: { redirectTo: '/admin/overtime-approvals' },
      demo_pm: { redirectTo: '/employee/overtime-approvals' },
      demo_dev: { redirectTo: '/employee/overtime-approvals' },
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-REDIR-OTREPORT',
    group: 'Auth & Redirects',
    path: () => '/overtime-report',
    permissionCitation: 'permissions.ts:178 (admin/HR) + 183 (PM overtimeReport:readTeam; Step 26)',
    expectedByRole: {
      demo_admin: { redirectTo: '/admin/overtime-report' },
      demo_hr: { redirectTo: '/admin/overtime-report' },
      demo_pm: { redirectTo: '/employee/overtime-report' },
      demo_dev: { redirectTo: '/employee' },
      demo_viewer: { redirectTo: '/employee' },
    },
  },

  // Admin portal routes (system_admin + hr_admin shared vs system_admin only)
  ...[
    { id: 'PW-URL-ADM-HOME', p: '/admin', cite: 'permissions.ts:100 (dashboard:read)' },
    { id: 'PW-URL-ADM-USERS', p: '/admin/users', cite: 'permissions.ts:141 (user:read = admin/hr)' },
    { id: 'PW-URL-ADM-DIR', p: '/admin/directory', cite: 'permissions.ts:100 + admin layout' },
    { id: 'PW-URL-ADM-WL', p: '/admin/work-log', cite: 'permissions.ts:80 (worklog:writeOwn)' },
    { id: 'PW-URL-ADM-WL-HIST', p: '/admin/work-log/history', cite: 'permissions.ts:77 (worklog:readOwn)' },
    { id: 'PW-URL-ADM-WL-EXP', p: '/admin/work-log/export', cite: 'permissions.ts:86 (worklog:exportOwn)' },
    { id: 'PW-URL-ADM-LEAVE', p: '/admin/leave', cite: 'permissions.ts:156 (leaveRequest:readOwn)' },
    { id: 'PW-URL-ADM-LCAL', p: '/admin/leave-calendar', cite: 'permissions.ts:174 (leaveCalendar:read)' },
    { id: 'PW-URL-ADM-OT', p: '/admin/overtime', cite: 'permissions.ts:166 (overtime:readOwn)' },
    { id: 'PW-URL-ADM-OTAPP', p: '/admin/overtime-approvals', cite: 'permissions.ts:169 (overtime:readApprovals)' },
    { id: 'PW-URL-ADM-LPOL', p: '/admin/leave-policies', cite: 'permissions.ts:143-145 (leaveType:read/holiday:manage = admin/hr)' },
    { id: 'PW-URL-ADM-LREP', p: '/admin/leave-report', cite: 'permissions.ts:177 (leaveReport:read = admin/hr)' },
    { id: 'PW-URL-ADM-OTREP', p: '/admin/overtime-report', cite: 'permissions.ts:178 (overtimeReport:read = admin/hr)' },
    { id: 'PW-URL-ADM-NOTIF', p: '/admin/notifications', cite: 'permissions.ts:98 (notification:read)' },
  ].map((r): RouteCheckDef => ({
    id: r.id,
    group: 'Admin Shared',
    path: () => r.p,
    permissionCitation: r.cite,
    expectedByRole: {
      demo_admin: 'allow',
      demo_hr: 'allow',
      demo_pm: 'refuse',
      demo_dev: 'refuse',
      demo_viewer: 'refuse',
    },
  })),

  // Admin system_admin-only routes (static + parameterized)
  ...[
    { id: 'PW-URL-ADM-WROLES', p: () => '/admin/work-roles', cite: 'permissions.ts:130 (workrole:read = system_admin)' },
    { id: 'PW-URL-ADM-PROJ', p: () => '/admin/projects', cite: 'permissions.ts:94 + Step 20b excludes hr_admin' },
    { id: 'PW-URL-ADM-LAPP', p: () => '/admin/leave-approvals', cite: 'permissions.ts:161 (leaveRequest:readApprovals = system_admin only)' },
    { id: 'PW-URL-ADM-SETTINGS', p: () => '/admin/settings', cite: 'permissions.ts:126 (settings:read = system_admin)' },
    { id: 'PW-URL-ADM-AUDIT', p: () => '/admin/audit-log', cite: 'permissions.ts:128 (auditlog:read = system_admin)' },
    {
      id: 'PW-URL-ADM-USER-WR',
      p: (m: Tier1Meta) => `/admin/users/${m.users.demo_dev.id}/work-roles`,
      needsFixture: true,
      cite: 'permissions.ts:135 (workrole:readEmployee = system_admin)',
    },
    {
      id: 'PW-URL-ADM-ASSIGN-WR',
      p: (m: Tier1Meta) => `/admin/work-roles/assign/${m.users.demo_dev.id}`,
      needsFixture: true,
      cite: 'permissions.ts:133,135 (workrole:assign = system_admin)',
    },
    {
      id: 'PW-URL-ADM-PROJ-ID',
      p: (m: Tier1Meta) => `/admin/projects/${m.fixtureProjectId}`,
      needsFixture: true,
      cite: 'permissions.ts:94 + Step 20b excludes hr_admin',
    },
    {
      id: 'PW-URL-ADM-TASK-ID',
      p: (m: Tier1Meta) => `/admin/projects/${m.fixtureProjectId}/tasks/${m.fixtureTaskId}`,
      needsFixture: true,
      cite: 'permissions.ts:95 + Step 20b excludes hr_admin',
    },
  ].map((r): RouteCheckDef => ({
    id: r.id,
    group: 'Admin SystemOnly',
    path: r.p,
    needsFixture: r.needsFixture,
    permissionCitation: r.cite,
    expectedByRole: {
      demo_admin: 'allow',
      demo_hr: 'refuse',
      demo_pm: 'refuse',
      demo_dev: 'refuse',
      demo_viewer: 'refuse',
    },
  })),

  // Employee portal common (pm, dev, viewer allowed; admin, hr refused)
  ...[
    { id: 'PW-URL-EMP-HOME', p: () => '/employee', cite: 'permissions.ts:100 (dashboard:read)', needsFixture: false },
    { id: 'PW-URL-EMP-PROJ', p: () => '/employee/projects', cite: 'permissions.ts:94 (project:read)', needsFixture: false },
    {
      id: 'PW-URL-EMP-PROJ-ID',
      p: (m: Tier1Meta) => `/employee/projects/${m.fixtureProjectId}`,
      cite: 'permissions.ts:94 (project:read)',
      needsFixture: true,
    },
    {
      id: 'PW-URL-EMP-TASK-ID',
      p: (m: Tier1Meta) => `/employee/projects/${m.fixtureProjectId}/tasks/${m.fixtureTaskId}`,
      cite: 'permissions.ts:95 (task:read)',
      needsFixture: true,
    },
    { id: 'PW-URL-EMP-DIR', p: () => '/employee/directory', cite: 'router/index.tsx:388 (pm/dev/viewer)', needsFixture: false },
    { id: 'PW-URL-EMP-NOTIF', p: () => '/employee/notifications', cite: 'permissions.ts:98 (notification:read)', needsFixture: false },
  ].map((r): RouteCheckDef => ({
    id: r.id,
    group: 'Employee Common',
    path: r.p,
    needsFixture: r.needsFixture,
    permissionCitation: r.cite,
    expectedByRole: {
      demo_admin: 'refuse',
      demo_hr: 'refuse',
      demo_pm: 'allow',
      demo_dev: 'allow',
      demo_viewer: 'allow',
    },
  })),

  // Employee portal non-viewer routes (pm & dev allowed; viewer, admin, hr refused)
  ...[
    { id: 'PW-URL-EMP-WL', p: '/employee/work-log', cite: 'permissions.ts:80 (worklog:writeOwn)' },
    { id: 'PW-URL-EMP-WL-HIST', p: '/employee/work-log/history', cite: 'permissions.ts:77 + Step 14 excludes viewer' },
    { id: 'PW-URL-EMP-WL-EXP', p: '/employee/work-log/export', cite: 'permissions.ts:86 (worklog:exportOwn)' },
    { id: 'PW-URL-EMP-LEAVE', p: '/employee/leave', cite: 'permissions.ts:156 (leaveRequest:readOwn)' },
    { id: 'PW-URL-EMP-LCAL', p: '/employee/leave-calendar', cite: 'permissions.ts:174 (leaveCalendar:read)' },
    { id: 'PW-URL-EMP-OT', p: '/employee/overtime', cite: 'permissions.ts:166 (overtime:readOwn)' },
    { id: 'PW-URL-EMP-OTAPP', p: '/employee/overtime-approvals', cite: 'permissions.ts:169 (overtime:readApprovals)' },
  ].map((r): RouteCheckDef => ({
    id: r.id,
    group: 'Employee NonViewer',
    path: () => r.p,
    permissionCitation: r.cite,
    expectedByRole: {
      demo_admin: 'refuse',
      demo_hr: 'refuse',
      demo_pm: 'allow',
      demo_dev: 'allow',
      demo_viewer: 'refuse',
    },
  })),

  // Employee portal PM-only report routes (Step 26)
  ...[
    { id: 'PW-URL-EMP-LREP', p: '/employee/leave-report', cite: 'permissions.ts:182 (leaveReport:readTeam = PM)' },
    { id: 'PW-URL-EMP-OTREP', p: '/employee/overtime-report', cite: 'permissions.ts:183 (overtimeReport:readTeam = PM)' },
  ].map((r): RouteCheckDef => ({
    id: r.id,
    group: 'Employee PMOnly',
    path: () => r.p,
    permissionCitation: r.cite,
    expectedByRole: {
      demo_admin: 'refuse',
      demo_hr: 'refuse',
      demo_pm: 'allow',
      demo_dev: 'refuse',
      demo_viewer: 'refuse',
    },
  })),

  // 404 wildcard routes
  {
    id: 'PW-URL-404-ADMIN',
    group: 'NotFound Wildcards',
    path: () => '/admin/nonexistent-qa-route',
    permissionCitation: 'router/index.tsx:237, 353-355',
    expectedByRole: {
      demo_admin: 'not_found',
      demo_hr: 'not_found',
      demo_pm: 'refuse',
      demo_dev: 'refuse',
      demo_viewer: 'refuse',
    },
  },
  {
    id: 'PW-URL-404-EMP',
    group: 'NotFound Wildcards',
    path: () => '/employee/nonexistent-qa-route',
    permissionCitation: 'router/index.tsx:363-365, 442-444',
    expectedByRole: {
      demo_admin: 'refuse',
      demo_hr: 'refuse',
      demo_pm: 'not_found',
      demo_dev: 'not_found',
      demo_viewer: 'not_found',
    },
  },
  {
    id: 'PW-URL-404-TOP',
    group: 'NotFound Wildcards',
    path: () => '/top-level-nonexistent-qa-route',
    permissionCitation: 'router/index.tsx:452-454',
    expectedByRole: {
      demo_admin: 'not_found',
      demo_hr: 'not_found',
      demo_pm: 'not_found',
      demo_dev: 'not_found',
      demo_viewer: 'not_found',
    },
  },
];

async function verifySingleRoute(
  page: Page,
  targetUrl: string,
  expected: RouteOutcome
): Promise<string | null> {
  await page.goto(targetUrl);
  await waitForAuthHydration(page);

  const has403 = (await page.getByRole('heading', { level: 1, name: '403' }).count()) > 0;
  const has404 = (await page.getByRole('heading', { level: 1, name: '404' }).count()) > 0;
  const currentPath = new URL(page.url()).pathname;

  if (expected === 'refuse') {
    if (!has403) {
      return `${targetUrl}: expected 403 UnauthorizedPage, landed on "${currentPath}" (403=${has403}, 404=${has404})`;
    }
    return null;
  }

  if (expected === 'not_found') {
    if (!has404) {
      return `${targetUrl}: expected 404 NotFoundPage, landed on "${currentPath}" (403=${has403}, 404=${has404})`;
    }
    return null;
  }

  if (expected === 'allow') {
    if (has403 || has404 || currentPath === '/login') {
      return `${targetUrl}: expected route to load, got path="${currentPath}" (403=${has403}, 404=${has404})`;
    }
    return null;
  }

  // redirectTo
  const targetPrefix = expected.redirectTo;
  const matchesRedirect = targetPrefix.endsWith('/')
    ? currentPath.startsWith(targetPrefix)
    : currentPath === targetPrefix;
  if (!matchesRedirect || has403 || has404) {
    return `${targetUrl}: expected redirect to "${targetPrefix}", got "${currentPath}" (403=${has403}, 404=${has404})`;
  }
  return null;
}

const ROUTE_GROUPS = Array.from(new Set(ROUTE_MATRIX.map((r) => r.group)));

test.describe('Playwright Tier 1 — Area 2: Direct URL Access Across All Router Paths', () => {
  for (const role of TIER1_ROLES) {
    for (const group of ROUTE_GROUPS) {
      const checksInGroup = ROUTE_MATRIX.filter((r) => r.group === group);
      const checkId = `PW-URL-${group.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}-${role.replace('demo_', '').toUpperCase()}`;

      test(`${checkId} (${role} -> ${group})`, async ({ browser }, testInfo) => {
        const meta = loadTier1Meta();
        if (
          checksInGroup.some((c) => c.needsFixture) &&
          (meta.fixtureBlockReason || !meta.fixtureProjectId || !meta.fixtureTaskId || !meta.users?.demo_dev?.id)
        ) {
          await recordBlocked(testInfo, {
            id: checkId,
            area: 'Area 2: Direct URL Access',
            role,
            summary: `Direct URL checks for ${group} (${role})`,
            actual: meta.fixtureBlockReason ?? 'QA FIXTURES project/task/user IDs missing in tier1-meta.json',
          });
          return;
        }

        const { context, page, errors } = await openRoleContext(browser, role);
        try {
          const failures: string[] = [];
          const verifiedUrls: string[] = [];

          for (const item of checksInGroup) {
            const url = item.path(meta);
            const expected = item.expectedByRole[role];
            const errMsg = await verifySingleRoute(page, url, expected);
            verifiedUrls.push(`${url}->${typeof expected === 'string' ? expected : expected.redirectTo}`);
            if (errMsg) {
              failures.push(`[${item.id} | ${item.permissionCitation}] ${errMsg}`);
            }
          }

          if (errors.pageErrors.length > 0) {
            failures.push(`Uncaught pageerror(s): ${errors.pageErrors.join(' ; ')}`);
          }

          if (failures.length > 0) {
            await failWithScreenshot(page, testInfo, {
              id: checkId,
              area: 'Area 2: Direct URL Access',
              role,
              summary: `Direct URL checks for ${group} (${role})`,
              actual: failures.join(' | '),
            });
          }

          await recordPass(testInfo, {
            id: checkId,
            area: 'Area 2: Direct URL Access',
            role,
            summary: `Direct URL checks for ${group} (${role})`,
            actual: `Verified ${checksInGroup.length} route(s): ${verifiedUrls.join(', ')}`,
          });
        } finally {
          await context.close();
        }
      });
    }

    // Standalone /dashboard route check (Finding F-8: must render inside portal layout or redirect to /admin or /employee)
    const dashCheckId = `PW-URL-DASHBOARD-${role.replace('demo_', '').toUpperCase()}`;
    test(`${dashCheckId} (${role} -> /dashboard)`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, role);
      try {
        await page.goto('/dashboard');

        const portalNav = page.locator('aside nav[aria-label="Main navigation"]');
        const dashContent = page.getByTestId('dashboard-page');
        const heading403 = page.getByRole('heading', { level: 1, name: '403' });
        const heading404 = page.getByRole('heading', { level: 1, name: '404' });

        await expect(
          portalNav.or(dashContent).or(heading403).or(heading404).first()
        ).toBeVisible({ timeout: 15_000 });

        const currentPath = new URL(page.url()).pathname;
        const expectedPortal = role === 'demo_admin' || role === 'demo_hr' ? '/admin' : '/employee';
        const hasSidebar = (await portalNav.count()) > 0;
        const hasDashboard = (await dashContent.count()) > 0;
        const has403 = (await heading403.count()) > 0;
        const has404 = (await heading404.count()) > 0;

        if (!hasSidebar || !hasDashboard || has403 || has404) {
          await failWithScreenshot(page, testInfo, {
            id: dashCheckId,
            area: 'Area 2: Direct URL Access',
            role,
            summary: `/dashboard renders role dashboard inside portal layout or redirects to ${expectedPortal} (permissions.ts:100)`,
            actual: `Finding F-8: URL stayed at "${currentPath}", sidebar visible=${hasSidebar}, dashboard-page visible=${hasDashboard}, 403=${has403}, 404=${has404} (expected portal layout sidebar or redirect to "${expectedPortal}").`,
          });
        }

        if (errors.pageErrors.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: dashCheckId,
            area: 'Area 2: Direct URL Access',
            role,
            summary: `/dashboard zero pageerror check (${role})`,
            actual: `Uncaught pageerror(s): ${errors.pageErrors.join(' ; ')}`,
          });
        }

        await recordPass(testInfo, {
          id: dashCheckId,
          area: 'Area 2: Direct URL Access',
          role,
          summary: `/dashboard renders role dashboard inside portal layout or redirects to ${expectedPortal}`,
          actual: `Landed on "${currentPath}" with portal sidebar=${hasSidebar} and dashboard=${hasDashboard}.`,
        });
      } finally {
        await context.close();
      }
    });
  }
});
