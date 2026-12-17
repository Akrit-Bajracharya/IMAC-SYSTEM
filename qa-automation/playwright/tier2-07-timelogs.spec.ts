import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test } from '@playwright/test';
import {
  failWithScreenshot,
  loadTier2Meta,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import {
  apiRequestJson,
  ensureTier2TimeLogFixture,
  type Tier2TimeLogFixture,
} from './tier2-fixtures.js';

assertQaDatabaseUrl();

const TL_RUN_TAG = `T2TL-${Date.now().toString(36)}`;

test.describe('Tier 2 Time Logs Workflows', () => {
  let tlFixture: Tier2TimeLogFixture | null = null;
  let createdTimeLogId = '';
  const noteText = `QA FIXTURES: Tier 2 designer time log ${TL_RUN_TAG}`;

  test('PW2-TL-01: Designer logs time on task via UI and API confirms creation', async ({
    browser,
  }, testInfo) => {
    const area = 'Time Logs';
    const meta = loadTier2Meta();
    const adminCtx = await openRoleContext(browser, 'demo_admin');
    const pmCtx = await openRoleContext(browser, 'demo_pm');
    const designerCtx = await openRoleContext(browser, 'demo_designer');

    try {
      tlFixture = await ensureTier2TimeLogFixture(
        adminCtx.context.request,
        pmCtx.context.request,
        designerCtx.context.request,
        meta.users
      );

      if (!tlFixture.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-TL-01',
          area,
          role: 'demo_designer',
          summary: 'Designer logs time on a task via UI',
          actual: tlFixture.reason ?? 'TimeLog fixture setup failed',
        });
        return;
      }

      const { projectId, taskId, workDate } = tlFixture;
      await designerCtx.page.goto(`/employee/projects/${projectId}/tasks/${taskId}`);
      await waitForAuthHydration(designerCtx.page);
      await expect(
        designerCtx.page.getByRole('heading', { level: 1 })
      ).toBeVisible();

      const logTimeBtn = designerCtx.page.getByRole('button', { name: 'Log Time' });
      await expect(logTimeBtn).toBeVisible();
      await logTimeBtn.click();

      await expect(
        designerCtx.page.getByRole('heading', { name: 'Log Time' })
      ).toBeVisible();

      const modal = designerCtx.page
        .locator('div.fixed')
        .filter({ has: designerCtx.page.getByRole('heading', { name: 'Log Time' }) });
      await modal.locator('input[type="date"]').fill(workDate);
      await modal.locator('input[type="number"]').fill('1.5');
      await modal.locator('textarea').fill(noteText);

      const [createTlRes] = await Promise.all([
        designerCtx.page.waitForResponse(
          (res) =>
            res.url().endsWith(`/api/projects/${projectId}/time-logs`) &&
            res.request().method() === 'POST'
        ),
        modal.getByRole('button', { name: 'Save Time Log' }).click(),
      ]);

      const tlJson = (await createTlRes.json().catch(() => null)) as {
        id?: string;
        hours?: number | string;
      } | null;

      if (
        createTlRes.status() !== 201 ||
        !tlJson?.id ||
        Number(tlJson.hours) !== 1.5
      ) {
        await failWithScreenshot(designerCtx.page, testInfo, {
          id: 'PW2-TL-01',
          area,
          role: 'demo_designer',
          summary: 'Designer logs time on a task via UI',
          actual: `POST time-logs expected 201 with hours=1.5, got ${createTlRes.status()}: ${JSON.stringify(tlJson)}`,
        });
      }
      createdTimeLogId = tlJson!.id!;

      await expect(designerCtx.page.getByText(noteText)).toBeVisible();

      await recordPass(testInfo, {
        id: 'PW2-TL-01',
        area,
        role: 'demo_designer',
        summary: 'demo_designer logs 1.5h on task via UI and API persists time log',
        actual: `timeLogId=${createdTimeLogId}, projectId=${projectId}, taskId=${taskId}, workDate=${workDate}, hours=1.5`,
      });
    } finally {
      await adminCtx.context.close();
      await pmCtx.context.close();
      await designerCtx.context.close();
    }
  });

  test('PW2-TL-02: Non-author (PM and Admin) sees no edit or delete control and API returns 403', async ({
    browser,
  }, testInfo) => {
    const area = 'Time Logs';
    if (!tlFixture?.ok || !createdTimeLogId) {
      await recordBlocked(testInfo, {
        id: 'PW2-TL-02',
        area,
        role: 'demo_pm, demo_admin',
        summary: 'Non-author sees no edit or delete control on time log',
        actual: 'Blocked because PW2-TL-01 did not create a time log',
      });
      return;
    }

    const { projectId, taskId } = tlFixture;
    const checks: Array<{ role: 'demo_pm' | 'demo_admin'; url: string }> = [
      { role: 'demo_pm', url: `/employee/projects/${projectId}/tasks/${taskId}` },
      { role: 'demo_admin', url: `/admin/projects/${projectId}/tasks/${taskId}` },
    ];

    const summaryParts: string[] = [];

    for (const c of checks) {
      const { context, page } = await openRoleContext(browser, c.role);
      try {
        await page.goto(c.url);
        await waitForAuthHydration(page);
        await expect(page.getByText(noteText)).toBeVisible();

        // Scope to the specific time log row containing our unique noteText
        const row = page
          .locator('div.divide-y > div')
          .filter({ hasText: noteText })
          .first();
        await expect(row).toBeVisible();

        const editBtns = await row.locator('button[title="Edit"]').count();
        const deleteBtns = await row.locator('button[title="Delete"]').count();
        if (editBtns > 0 || deleteBtns > 0) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-TL-02',
            area,
            role: 'demo_pm, demo_admin',
            summary: 'Non-author sees no edit or delete control on time log',
            actual: `${c.role} unexpectedly saw edit=${editBtns}, delete=${deleteBtns} on ${createdTimeLogId}`,
          });
        }

        const patchRes = await apiRequestJson(
          context.request,
          'PATCH',
          `/api/projects/${projectId}/time-logs/${createdTimeLogId}`,
          { hours: 2 }
        );
        const delRes = await apiRequestJson(
          context.request,
          'DELETE',
          `/api/projects/${projectId}/time-logs/${createdTimeLogId}`
        );

        if (patchRes.status !== 403 || delRes.status !== 403) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-TL-02',
            area,
            role: 'demo_pm, demo_admin',
            summary: 'Non-author sees no edit or delete control on time log',
            actual: `${c.role} API expected 403/403, got PATCH=${patchRes.status}, DELETE=${delRes.status}`,
          });
        }

        summaryParts.push(`${c.role}: UI edit=0/del=0, API PATCH=403/DELETE=403`);
      } finally {
        await context.close();
      }
    }

    await recordPass(testInfo, {
      id: 'PW2-TL-02',
      area,
      role: 'demo_pm, demo_admin',
      summary: 'Non-authors see zero edit/delete controls in UI and receive 403 on PATCH/DELETE',
      actual: `timeLogId=${createdTimeLogId} | ${summaryParts.join(' | ')}`,
    });
  });
});
