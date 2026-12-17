import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test } from '@playwright/test';
import {
  failWithScreenshot,
  openRoleContext,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import { apiRequestJson } from './tier2-fixtures.js';

assertQaDatabaseUrl();

const DUMMY_UUID = '00000000-0000-4000-8000-000000000000';

test.describe('Tier 2 Read-Only Refusals', () => {
  test('PW2-LV-01: HR and PM have no Leave Approvals nav/control and get 403/404 + API 403', async ({
    browser,
  }, testInfo) => {
    const area = 'Leave';
    const roles = ['demo_hr', 'demo_pm'] as const;
    const observations: string[] = [];

    for (const role of roles) {
      const { context, page } = await openRoleContext(browser, role);
      try {
        const landing = role === 'demo_hr' ? '/admin' : '/employee';
        await page.goto(landing);
        await waitForAuthHydration(page);

        const nav = page.locator('aside nav[aria-label="Main navigation"]');
        await expect(nav).toBeVisible();
        const leaveApprovalLinks = await nav.locator('a[href*="leave-approvals"]').count();
        if (leaveApprovalLinks > 0) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-LV-01',
            area,
            role: 'demo_hr, demo_pm',
            summary: 'HR and PM have no Leave Approvals nav, approve control, or API access',
            actual: `${role} sidebar unexpectedly renders ${leaveApprovalLinks} leave-approvals link(s)`,
          });
        }

        const typedUrl = role === 'demo_hr' ? '/admin/leave-approvals' : '/employee/leave-approvals';
        await page.goto(typedUrl);
        await waitForAuthHydration(page);

        const deniedHeading = page.getByRole('heading', { level: 1, name: /^(403|404)$/ });
        const hasDeniedHeading = await deniedHeading.isVisible().catch(() => false);
        const approveBtns = await page.getByRole('button', { name: /Approve/i }).count();

        if (!hasDeniedHeading || approveBtns > 0) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-LV-01',
            area,
            role: 'demo_hr, demo_pm',
            summary: 'HR and PM have no Leave Approvals nav, approve control, or API access',
            actual: `${role} at ${typedUrl}: deniedHeading=${hasDeniedHeading}, approveButtons=${approveBtns}`,
          });
        }

        const listApi = await apiRequestJson(context.request, 'GET', '/api/leave/requests/approvals');
        const approveApi = await apiRequestJson(
          context.request,
          'POST',
          `/api/leave/requests/${DUMMY_UUID}/approve`,
          {}
        );

        if (listApi.status !== 403 || approveApi.status !== 403) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-LV-01',
            area,
            role: 'demo_hr, demo_pm',
            summary: 'HR and PM have no Leave Approvals nav, approve control, or API access',
            actual: `${role} API check expected 403/403, got GET=${listApi.status}, POST approve=${approveApi.status}`,
          });
        }

        const headingText = (await deniedHeading.innerText()).trim();
        observations.push(
          `${role}: navLinks=0, ${typedUrl}->h1(${headingText}), approveBtns=0, GET approvals=${listApi.status}, POST approve=${approveApi.status}`
        );
      } finally {
        await context.close();
      }
    }

    await recordPass(testInfo, {
      id: 'PW2-LV-01',
      area,
      role: 'demo_hr, demo_pm',
      summary: 'HR and PM have no Leave Approvals nav/control, denied UI on typed URL, and 403 on approve API',
      actual: observations.join(' | '),
    });
  });

  test('PW2-WL-01: Viewer is refused on work log UI routes and POST /api/work-logs', async ({
    browser,
  }, testInfo) => {
    const area = 'Work Log';
    const { context, page } = await openRoleContext(browser, 'demo_viewer');
    try {
      await page.goto('/employee');
      await waitForAuthHydration(page);

      const nav = page.locator('aside nav[aria-label="Main navigation"]');
      await expect(nav).toBeVisible();
      const wlNavCount = await nav.locator('a[href*="/work-log"]').count();
      if (wlNavCount > 0) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-01',
          area,
          role: 'demo_viewer',
          summary: 'Viewer is refused access to work log routes and POST /api/work-logs',
          actual: `demo_viewer sidebar unexpectedly shows ${wlNavCount} work-log link(s)`,
        });
      }

      for (const route of [
        '/employee/work-log',
        '/employee/work-log/history',
        '/employee/work-log/export',
      ]) {
        await page.goto(route);
        await waitForAuthHydration(page);
        const h403 = page.getByRole('heading', { level: 1, name: '403' });
        if (!(await h403.isVisible().catch(() => false))) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-WL-01',
            area,
            role: 'demo_viewer',
            summary: 'Viewer is refused access to work log routes and POST /api/work-logs',
            actual: `Expected 403 heading on ${route} for demo_viewer, but not shown`,
          });
        }
      }

      const apiRes = await apiRequestJson(context.request, 'POST', '/api/work-logs', {
        date: '2026-01-01',
        entries: [],
      });
      if (apiRes.status !== 403) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-01',
          area,
          role: 'demo_viewer',
          summary: 'Viewer is refused access to work log routes and POST /api/work-logs',
          actual: `Expected POST /api/work-logs -> 403 for demo_viewer, got ${apiRes.status}: ${apiRes.rawText}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-WL-01',
        area,
        role: 'demo_viewer',
        summary: 'Viewer has no work log nav items, sees 403 on all 3 routes, and gets 403 on POST /api/work-logs',
        actual: `navLinks=0 | /employee/work-log,/history,/export -> h1(403) | POST /api/work-logs -> ${apiRes.status}`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-WL-02: HR is refused on /employee/work-log (403) + POST /api/work-logs recorded as INFO', async ({
    browser,
  }, testInfo) => {
    const area = 'Work Log';
    const { context, page } = await openRoleContext(browser, 'demo_hr');
    try {
      await page.goto('/employee/work-log');
      await waitForAuthHydration(page);

      const h403 = page.getByRole('heading', { level: 1, name: '403' });
      const has403 = await h403.isVisible().catch(() => false);
      if (!has403) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-02',
          area,
          role: 'demo_hr',
          summary: 'HR is refused on /employee/work-log with 403 (API status recorded as INFO)',
          actual: 'Expected 403 heading on /employee/work-log for demo_hr, but it was not visible',
        });
      }

      // Recorded as INFO only (never PASS/FAIL) per Tier 2 approval condition 2
      const hrPostRes = await apiRequestJson(context.request, 'POST', '/api/work-logs', {
        date: '2026-01-01',
        entries: [{ workRoleId: DUMMY_UUID, hours: 1 }],
      });

      await recordPass(testInfo, {
        id: 'PW2-WL-02',
        area,
        role: 'demo_hr',
        summary: 'HR is refused on /employee/work-log (403); POST /api/work-logs recorded as INFO',
        actual: `/employee/work-log -> h1(403) | INFO: POST /api/work-logs (demo_hr) -> HTTP ${hrPostRes.status}`,
      });
    } finally {
      await context.close();
    }
  });
});
