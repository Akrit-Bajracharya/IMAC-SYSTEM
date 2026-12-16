import { expect, test } from '@playwright/test';
import { type Tier1Role } from './global-setup.js';
import {
  failWithScreenshot,
  getKathmanduTodayStr,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';

const ROLES: Tier1Role[] = ['demo_admin', 'demo_hr', 'demo_pm', 'demo_dev', 'demo_viewer'];

test.describe('Playwright Tier 1 — Area 4: Step 26 Reports & Overtime Approvals', () => {
  // ── Leave Report ──────────────────────────────────────────────────────────
  for (const role of ROLES) {
    const checkId = `PW-REP-LEAVE-${role.replace('demo_', '').toUpperCase()}`;
    test(`${checkId} (${role}) Leave Report access & data scoping`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, role);
      try {
        if (role === 'demo_dev' || role === 'demo_viewer') {
          for (const url of ['/employee/leave-report', '/admin/leave-report']) {
            await page.goto(url);
            await waitForAuthHydration(page);
            if ((await page.getByRole('heading', { level: 1, name: '403' }).count()) === 0) {
              await failWithScreenshot(page, testInfo, {
                id: checkId,
                area: 'Area 4: Reports & OT Approvals',
                role,
                summary: `${role} refused 403 on ${url} (permissions.ts:177,182)`,
                actual: `Expected 403 Unauthorized on ${url}, landed on ${page.url()}`,
              });
            }
          }
          await recordPass(testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} receives 403 on /employee/leave-report & /admin/leave-report`,
            actual: 'Both report URLs rendered 403 UnauthorizedPage.',
          });
          return;
        }

        // Cross-portal guard check for admin/hr/pm
        const deniedUrl = role === 'demo_pm' ? '/admin/leave-report' : '/employee/leave-report';
        await page.goto(deniedUrl);
        await waitForAuthHydration(page);
        if ((await page.getByRole('heading', { level: 1, name: '403' }).count()) === 0) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} refused 403 on cross-portal ${deniedUrl}`,
            actual: `Expected 403 on ${deniedUrl}, landed on ${page.url()}`,
          });
        }

        const allowedUrl = role === 'demo_pm' ? '/employee/leave-report' : '/admin/leave-report';
        const apiPath = role === 'demo_pm' ? '/api/leave/report' : '/api/admin/leave/report';

        const reportResPromise = page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === apiPath && res.request().method() === 'GET'
        );

        await page.goto(allowedUrl);
        const reportRes = await reportResPromise;
        if (reportRes.status() !== 200) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} loads ${allowedUrl} (${apiPath})`,
            actual: `GET ${apiPath} returned HTTP ${reportRes.status()}`,
          });
        }

        const body = (await reportRes.json()) as {
          year?: number;
          byLeaveType?: Array<{ leaveTypeCode: string }>;
          byEmployee?: Array<{ username: string; displayName: string }>;
        };
        const currentKtmYear = Number(getKathmanduTodayStr().slice(0, 4));
        if (body.year !== currentKtmYear) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `Leave Report defaults to current Asia/Kathmandu year (${currentKtmYear})`,
            actual: `Expected year=${currentKtmYear}, got ${body.year}`,
          });
        }

        await expect(page.getByRole('heading', { level: 1, name: 'Leave Report' })).toBeVisible({
          timeout: 10_000,
        });

        const byEmployee = body.byEmployee ?? [];
        if (byEmployee.length === 0) {
          await recordBlocked(testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} Leave Report scoping & table check on ${allowedUrl}`,
            actual: `${apiPath} returned 0 rows in byEmployee for year ${currentKtmYear}; cannot verify scoping non-vacuously.`,
          });
          return;
        }

        const pageText = await page.locator('main').innerText();
        for (const row of byEmployee) {
          if (!pageText.includes(row.displayName) && !pageText.includes(row.username)) {
            await failWithScreenshot(page, testInfo, {
              id: checkId,
              area: 'Area 4: Reports & OT Approvals',
              role,
              summary: `Leave Report renders employee rows from ${apiPath}`,
              actual: `Row "${row.displayName}" (${row.username}) from ${apiPath} not visible on screen.`,
            });
          }
        }

        if (role === 'demo_pm') {
          const usernames = byEmployee.map((e) => e.username);
          if (usernames.includes('demo_hr') || usernames.includes('demo_viewer')) {
            await failWithScreenshot(page, testInfo, {
              id: checkId,
              area: 'Area 4: Reports & OT Approvals',
              role,
              summary: 'PM Leave Report scoped strictly to direct reports (Step 26)',
              actual: `Non-direct report appeared in PM report: [${usernames.join(', ')}]`,
            });
          }
        }

        if (errors.pageErrors.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: 'Zero page errors on Leave Report',
            actual: errors.pageErrors.join(' ; '),
          });
        }

        await recordPass(testInfo, {
          id: checkId,
          area: 'Area 4: Reports & OT Approvals',
          role,
          summary: `${role} Leave Report renders (${byEmployee.length} employee rows) and cross-portal URL refused`,
          actual: `GET ${apiPath} -> 200 (${byEmployee.length} employee rows for ${currentKtmYear}); ${deniedUrl} -> 403.`,
        });
      } finally {
        await context.close();
      }
    });
  }

  // ── Overtime Report ───────────────────────────────────────────────────────
  for (const role of ROLES) {
    const checkId = `PW-REP-OT-${role.replace('demo_', '').toUpperCase()}`;
    test(`${checkId} (${role}) Overtime Report access & data scoping`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, role);
      try {
        if (role === 'demo_dev' || role === 'demo_viewer') {
          for (const url of ['/employee/overtime-report', '/admin/overtime-report']) {
            await page.goto(url);
            await waitForAuthHydration(page);
            if ((await page.getByRole('heading', { level: 1, name: '403' }).count()) === 0) {
              await failWithScreenshot(page, testInfo, {
                id: checkId,
                area: 'Area 4: Reports & OT Approvals',
                role,
                summary: `${role} refused 403 on ${url} (permissions.ts:178,183)`,
                actual: `Expected 403 Unauthorized on ${url}, landed on ${page.url()}`,
              });
            }
          }
          await recordPass(testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} receives 403 on /employee/overtime-report & /admin/overtime-report`,
            actual: 'Both overtime report URLs rendered 403 UnauthorizedPage.',
          });
          return;
        }

        const deniedUrl = role === 'demo_pm' ? '/admin/overtime-report' : '/employee/overtime-report';
        await page.goto(deniedUrl);
        await waitForAuthHydration(page);
        if ((await page.getByRole('heading', { level: 1, name: '403' }).count()) === 0) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} refused 403 on cross-portal ${deniedUrl}`,
            actual: `Expected 403 on ${deniedUrl}, landed on ${page.url()}`,
          });
        }

        const allowedUrl = role === 'demo_pm' ? '/employee/overtime-report' : '/admin/overtime-report';
        const apiPath = role === 'demo_pm' ? '/api/overtime/report' : '/api/admin/overtime/report';

        const reportResPromise = page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === apiPath && res.request().method() === 'GET'
        );

        await page.goto(allowedUrl);
        const reportRes = await reportResPromise;
        if (reportRes.status() !== 200) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} loads ${allowedUrl} (${apiPath})`,
            actual: `GET ${apiPath} returned HTTP ${reportRes.status()}`,
          });
        }

        const body = (await reportRes.json()) as {
          byEmployee?: Array<{ username: string; displayName: string }>;
          totals?: { requestCount?: number };
        };

        await expect(page.getByRole('heading', { level: 1, name: 'Overtime Report' })).toBeVisible({
          timeout: 10_000,
        });

        const byEmployee = body.byEmployee ?? [];
        if (byEmployee.length === 0) {
          await recordBlocked(testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} Overtime Report scoping & table check on ${allowedUrl}`,
            actual: `${apiPath} returned 0 rows in byEmployee for default 30-day window; cannot verify scoping non-vacuously.`,
          });
          return;
        }

        const pageText = await page.locator('main').innerText();
        for (const row of byEmployee) {
          if (!pageText.includes(row.displayName) && !pageText.includes(row.username)) {
            await failWithScreenshot(page, testInfo, {
              id: checkId,
              area: 'Area 4: Reports & OT Approvals',
              role,
              summary: `Overtime Report renders employee rows from ${apiPath}`,
              actual: `Row "${row.displayName}" (${row.username}) from ${apiPath} not visible on screen.`,
            });
          }
        }

        if (role === 'demo_pm') {
          const usernames = byEmployee.map((e) => e.username);
          if (usernames.includes('demo_hr') || usernames.includes('demo_viewer')) {
            await failWithScreenshot(page, testInfo, {
              id: checkId,
              area: 'Area 4: Reports & OT Approvals',
              role,
              summary: 'PM Overtime Report scoped strictly to direct reports (Step 26)',
              actual: `Non-direct report appeared in PM report: [${usernames.join(', ')}]`,
            });
          }
        }

        if (errors.pageErrors.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: 'Zero page errors on Overtime Report',
            actual: errors.pageErrors.join(' ; '),
          });
        }

        await recordPass(testInfo, {
          id: checkId,
          area: 'Area 4: Reports & OT Approvals',
          role,
          summary: `${role} Overtime Report renders (${byEmployee.length} employee rows) and cross-portal URL refused`,
          actual: `GET ${apiPath} -> 200 (${byEmployee.length} employee rows); ${deniedUrl} -> 403.`,
        });
      } finally {
        await context.close();
      }
    });
  }

  // ── Overtime Approvals Page ───────────────────────────────────────────────
  for (const role of ROLES) {
    const checkId = `PW-OTAPP-${role.replace('demo_', '').toUpperCase()}`;
    test(`${checkId} (${role}) Overtime Approvals page access`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, role);
      try {
        if (role === 'demo_viewer') {
          for (const url of ['/employee/overtime-approvals', '/admin/overtime-approvals']) {
            await page.goto(url);
            await waitForAuthHydration(page);
            if ((await page.getByRole('heading', { level: 1, name: '403' }).count()) === 0) {
              await failWithScreenshot(page, testInfo, {
                id: checkId,
                area: 'Area 4: Reports & OT Approvals',
                role,
                summary: 'viewer refused 403 on Overtime Approvals (permissions.ts:171)',
                actual: `Expected 403 on ${url}, landed on ${page.url()}`,
              });
            }
          }
          await recordPass(testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: 'viewer receives 403 on Overtime Approvals routes',
            actual: 'Both Overtime Approvals URLs rendered 403 UnauthorizedPage.',
          });
          return;
        }

        const isAdminRole = role === 'demo_admin' || role === 'demo_hr';
        const allowedUrl = isAdminRole ? '/admin/overtime-approvals' : '/employee/overtime-approvals';

        const approvalsResPromise = page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/api/overtime/requests/approvals' &&
            res.request().method() === 'GET'
        );

        await page.goto(allowedUrl);
        const approvalsRes = await approvalsResPromise;
        if (approvalsRes.status() !== 200) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: `${role} loads ${allowedUrl} (permissions.ts:169-171)`,
            actual: `GET /api/overtime/requests/approvals returned HTTP ${approvalsRes.status()}`,
          });
        }

        const pendingBody = (await approvalsRes.json()) as {
          items?: Array<{ id: string; status: string }>;
          total?: number;
        };

        await expect(page.getByRole('heading', { level: 1, name: 'Overtime Approvals' })).toBeVisible({
          timeout: 10_000,
        });

        // For admin/hr/pm, verify non-empty approvals data in pending or all tab
        if (role !== 'demo_dev' && (pendingBody.items?.length ?? 0) === 0) {
          const allResPromise = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/overtime/requests/approvals' &&
              new URL(res.url()).searchParams.get('status') === 'all' &&
              res.request().method() === 'GET'
          );
          await page.getByRole('tab', { name: /^All/i }).click();
          const allRes = await allResPromise;
          const allBody = (await allRes.json()) as { items?: Array<{ id: string }> };
          if ((allBody.items?.length ?? 0) === 0) {
            await recordBlocked(testInfo, {
              id: checkId,
              area: 'Area 4: Reports & OT Approvals',
              role,
              summary: `${role} Overtime Approvals list non-empty check`,
              actual: 'GET /api/overtime/requests/approvals returned 0 items in both pending and all filters.',
            });
            return;
          }
        }

        if (errors.pageErrors.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: checkId,
            area: 'Area 4: Reports & OT Approvals',
            role,
            summary: 'Zero page errors on Overtime Approvals',
            actual: errors.pageErrors.join(' ; '),
          });
        }

        await recordPass(testInfo, {
          id: checkId,
          area: 'Area 4: Reports & OT Approvals',
          role,
          summary: `${role} Overtime Approvals loads cleanly (permissions.ts:169-171)`,
          actual: `GET /api/overtime/requests/approvals -> 200 (pending total=${pendingBody.total ?? 0}) on ${allowedUrl}.`,
        });
      } finally {
        await context.close();
      }
    });
  }
});
