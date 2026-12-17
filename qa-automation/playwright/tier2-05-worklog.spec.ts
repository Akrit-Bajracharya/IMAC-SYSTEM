import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test } from '@playwright/test';
import {
  failWithScreenshot,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import { apiRequestJson, findFreeWorkLogDate, WEB_BASE_URL } from './tier2-fixtures.js';

assertQaDatabaseUrl();

const WL_RUN_TAG = `T2WL-${Date.now().toString(36)}`;

test.describe('Tier 2 Work Log Workflows', () => {
  let submittedDate = '';
  let submittedWorkLogId = '';

  test('PW2-WL-03: Employee (demo_dev) fills and submits daily work log', async ({
    browser,
  }, testInfo) => {
    const area = 'Work Log';
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const slot = await findFreeWorkLogDate(context.request);
      if (!slot.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-WL-03',
          area,
          role: 'demo_dev',
          summary: 'demo_dev fills and submits daily work log',
          actual: slot.reason ?? 'No free working date available for work log',
        });
        return;
      }
      submittedDate = slot.date;

      const [byDateRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/work-logs/by-date?date=${submittedDate}`) &&
            res.request().method() === 'GET'
        ),
        page.goto(`/employee/work-log?date=${submittedDate}`),
      ]);
      await waitForAuthHydration(page);
      expect(byDateRes.status()).toBe(200);

      await expect(
        page.getByRole('heading', { level: 1, name: 'Daily Work Log' })
      ).toBeVisible();

      // Desktop table view (.hidden.md:block)
      const desktopRow = page.locator('.hidden.md\\:block tbody tr').first();
      await expect(desktopRow).toBeVisible();
      const roleSelect = desktopRow.locator('select').first();
      await expect(roleSelect.locator(`option[value="${slot.roleId}"]`)).toBeAttached();
      await roleSelect.selectOption(slot.roleId);
      await desktopRow.locator('input[type="number"]').fill('8');
      await desktopRow
        .locator('input[type="text"]')
        .fill(`QA FIXTURES: Tier 2 daily work log ${WL_RUN_TAG}`);

      const [saveRes, submitRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url() === `${WEB_BASE_URL}/api/work-logs` &&
            res.request().method() === 'POST'
        ),
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/work-logs/') &&
            res.url().endsWith('/submit') &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Submit Log' }).click(),
      ]);

      if ((saveRes.status() !== 200 && saveRes.status() !== 201) || submitRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-03',
          area,
          role: 'demo_dev',
          summary: 'demo_dev fills and submits daily work log',
          actual: `Expected save(200/201)+submit(200), got save=${saveRes.status()}, submit=${submitRes.status()}`,
        });
      }

      const submitJson = (await submitRes.json().catch(() => null)) as {
        workLog?: { id?: string; status?: string };
      } | null;
      submittedWorkLogId = submitJson?.workLog?.id ?? '';

      await expect(page.getByText('Work log submitted successfully.')).toBeVisible();

      const verifyRes = await apiRequestJson<{
        workLog?: { id: string; status: string } | null;
        totalHours?: number;
      }>(context.request, 'GET', `/api/work-logs/by-date?date=${submittedDate}`);
      if (
        verifyRes.status !== 200 ||
        !verifyRes.data?.workLog ||
        verifyRes.data.workLog.status !== 'submitted' ||
        Number(verifyRes.data.totalHours) !== 8
      ) {
        return await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-03',
          area,
          role: 'demo_dev',
          summary: 'demo_dev fills and submits daily work log',
          actual: `API verify failed for ${submittedDate}: ${verifyRes.rawText}`,
        });
      }
      submittedWorkLogId = verifyRes.data.workLog.id;

      await recordPass(testInfo, {
        id: 'PW2-WL-03',
        area,
        role: 'demo_dev',
        summary: 'demo_dev fills and submits daily work log; API confirms status=submitted and totalHours=8',
        actual: `workLogId=${submittedWorkLogId}, date=${submittedDate}, role=${slot.roleName}, hours=8, status=submitted`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-WL-04: Work log History and Export pages load cleanly for demo_dev', async ({
    browser,
  }, testInfo) => {
    const area = 'Work Log';
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const [monthRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/work-logs/by-month') &&
            res.request().method() === 'GET'
        ),
        page.goto('/employee/work-log/history'),
      ]);
      await waitForAuthHydration(page);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Work Log History & Summaries' })
      ).toBeVisible();
      if (monthRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-04',
          area,
          role: 'demo_dev',
          summary: 'Work log history and export pages load',
          actual: `GET /api/work-logs/by-month returned HTTP ${monthRes.status()}`,
        });
      }

      await page.goto('/employee/work-log/export');
      await waitForAuthHydration(page);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Export Work Logs' })
      ).toBeVisible();

      const downloadBtn = page.getByRole('button', { name: /Export|Download/i });
      await expect(downloadBtn).toBeVisible();

      const [exportRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/work-logs/export') &&
            res.request().method() === 'GET'
        ),
        downloadBtn.click(),
      ]);

      if (exportRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-WL-04',
          area,
          role: 'demo_dev',
          summary: 'Work log history and export pages load',
          actual: `GET /api/work-logs/export returned HTTP ${exportRes.status()}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-WL-04',
        area,
        role: 'demo_dev',
        summary: 'History and Export work log pages load and export endpoint returns 200 xlsx',
        actual: `history(by-month)=${monthRes.status()}, export=${exportRes.status()} (${submittedDate ? `after ${submittedDate}` : 'current month'})`,
      });
    } finally {
      await context.close();
    }
  });
});
