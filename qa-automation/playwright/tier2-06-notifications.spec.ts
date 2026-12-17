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
import { apiRequestJson, WEB_BASE_URL } from './tier2-fixtures.js';

assertQaDatabaseUrl();

const NTF_RUN_TAG = `T2N-${Date.now().toString(36)}`;

function formatExpectedBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

test.describe('Tier 2 Notifications Workflows', () => {
  let targetNotificationId = '';
  let targetTaskId = '';
  let baselineUnread = 0;

  test('PW2-NTF-01: Bell badge count matches API unread count after task.assigned notification', async ({
    browser,
  }, testInfo) => {
    const area = 'Notifications';
    const meta = loadTier2Meta();
    const projectId = meta.fixtureProjectId;
    if (!projectId) {
      await recordBlocked(testInfo, {
        id: 'PW2-NTF-01',
        area,
        role: 'demo_dev, demo_pm',
        summary: 'Bell badge count matches API unread count after task assignment notification',
        actual: meta.fixtureBlockReason ?? 'Tier fixture project unavailable',
      });
      return;
    }

    const devCtx = await openRoleContext(browser, 'demo_dev');
    const pmCtx = await openRoleContext(browser, 'demo_pm');
    try {
      const baseRes = await apiRequestJson<{ unreadCount?: number }>(
        devCtx.context.request,
        'GET',
        '/api/notifications/unread-count'
      );
      if (baseRes.status !== 200 || typeof baseRes.data?.unreadCount !== 'number') {
        await recordBlocked(testInfo, {
          id: 'PW2-NTF-01',
          area,
          role: 'demo_dev, demo_pm',
          summary: 'Bell badge count matches API unread count after task assignment notification',
          actual: `Baseline GET /api/notifications/unread-count failed: HTTP ${baseRes.status}`,
        });
        return;
      }
      baselineUnread = baseRes.data.unreadCount;

      // PM creates and assigns a task to demo_dev via UI to trigger task.assigned notification
      await pmCtx.page.goto(`/employee/projects/${projectId}?tab=tasks`);
      await waitForAuthHydration(pmCtx.page);
      await pmCtx.page.getByRole('button', { name: 'New Task' }).click();
      await expect(pmCtx.page.getByRole('heading', { name: 'Create New Task' })).toBeVisible();

      const taskTitle = `QA FIXTURES: Tier 2 Notif Task ${NTF_RUN_TAG}`;
      await pmCtx.page.getByPlaceholder('e.g. Implement user authentication').fill(taskTitle);
      const assigneeSelect = pmCtx.page
        .locator('form select')
        .filter({ has: pmCtx.page.locator(`option[value="${meta.users.demo_dev.id}"]`) })
        .first();
      await assigneeSelect.selectOption(meta.users.demo_dev.id);

      const [taskCreateRes] = await Promise.all([
        pmCtx.page.waitForResponse(
          (res) =>
            res.url().includes(`/api/projects/${projectId}/tasks`) &&
            res.request().method() === 'POST'
        ),
        pmCtx.page.getByRole('button', { name: 'Create Task' }).click(),
      ]);

      const taskBody = (await taskCreateRes.json().catch(() => null)) as { id?: string } | null;
      if (taskCreateRes.status() !== 201 || !taskBody?.id) {
        await failWithScreenshot(pmCtx.page, testInfo, {
          id: 'PW2-NTF-01',
          area,
          role: 'demo_dev, demo_pm',
          summary: 'Bell badge count matches API unread count after task assignment notification',
          actual: `PM task creation failed: HTTP ${taskCreateRes.status()}`,
        });
      }
      targetTaskId = taskBody!.id!;

      // Condition 6: verify the specific task.assigned notification (type + entityId) exists
      const listRes = await apiRequestJson<{
        unreadCount?: number;
        items?: Array<{ id: string; type: string; entityId?: string | null; readAt?: string | null }>;
      }>(devCtx.context.request, 'GET', '/api/notifications?unreadOnly=true&limit=20&offset=0');

      const matched = (listRes.data?.items ?? []).find(
        (n) => n.type === 'task.assigned' && n.entityId === targetTaskId && !n.readAt
      );
      if (!matched) {
        return await failWithScreenshot(pmCtx.page, testInfo, {
          id: 'PW2-NTF-01',
          area,
          role: 'demo_dev, demo_pm',
          summary: 'Bell badge count matches API unread count after task assignment notification',
          actual: `Expected unread notification with type=task.assigned and entityId=${targetTaskId}, not found in unread list`,
        });
      }
      targetNotificationId = matched.id;

      // Navigate as demo_dev and await /api/notifications/unread-count
      const [unreadApiRes] = await Promise.all([
        devCtx.page.waitForResponse(
          (res) =>
            res.url() === `${WEB_BASE_URL}/api/notifications/unread-count` &&
            res.request().method() === 'GET'
        ),
        devCtx.page.goto('/employee'),
      ]);
      await waitForAuthHydration(devCtx.page);

      const unreadJson = (await unreadApiRes.json().catch(() => null)) as {
        unreadCount?: number;
      } | null;
      const apiUnreadCount = unreadJson?.unreadCount ?? -1;
      if (unreadApiRes.status() !== 200 || apiUnreadCount < 1) {
        await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-NTF-01',
          area,
          role: 'demo_dev, demo_pm',
          summary: 'Bell badge count matches API unread count after task assignment notification',
          actual: `Expected unreadCount >= 1 from API, got HTTP ${unreadApiRes.status()} (${JSON.stringify(unreadJson)})`,
        });
      }

      // Condition 6: pass/fail decided on specific notification + badge == API unread count
      const bellBtn = devCtx.page.getByRole('button', {
        name: `Notifications (${apiUnreadCount} unread)`,
      });
      await expect(bellBtn).toBeVisible();
      const expectedBadgeText = formatExpectedBadge(apiUnreadCount);
      await expect(bellBtn.locator('span[aria-hidden="true"]')).toHaveText(expectedBadgeText);

      const deltaNote =
        apiUnreadCount === baselineUnread + 1
          ? `NOTE: delta matched baseline+1 (${baselineUnread}->${apiUnreadCount})`
          : `NOTE: delta observed ${baselineUnread}->${apiUnreadCount} (other background notifications may have arrived)`;

      await recordPass(testInfo, {
        id: 'PW2-NTF-01',
        area,
        role: 'demo_dev, demo_pm',
        summary: 'task.assigned notification created and bell badge matches API unreadCount',
        actual: `notificationId=${targetNotificationId}, type=task.assigned, entityId=${targetTaskId}, badge=${expectedBadgeText}, apiUnreadCount=${apiUnreadCount} | ${deltaNote}`,
      });
    } finally {
      await devCtx.context.close();
      await pmCtx.context.close();
    }
  });

  test('PW2-NTF-02: Marking notification as read updates bell badge and API unread count', async ({
    browser,
  }, testInfo) => {
    const area = 'Notifications';
    if (!targetNotificationId) {
      await recordBlocked(testInfo, {
        id: 'PW2-NTF-02',
        area,
        role: 'demo_dev',
        summary: 'Mark notification as read updates bell badge',
        actual: 'Blocked because PW2-NTF-01 did not locate a target task.assigned notification',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const preRes = await apiRequestJson<{ unreadCount?: number }>(
        context.request,
        'GET',
        '/api/notifications/unread-count'
      );
      const beforeUnread = preRes.data?.unreadCount ?? 0;

      await page.goto('/employee/notifications');
      await waitForAuthHydration(page);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Notifications' })
      ).toBeVisible();

      const targetRow = page
        .locator('div[role="button"]', { hasText: NTF_RUN_TAG })
        .first();
      await expect(targetRow).toBeVisible();

      const markReadBtn = targetRow.getByRole('button', { name: 'Mark as read' });
      await expect(markReadBtn).toBeVisible();

      const [readRes, unreadRefetchRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/notifications/${targetNotificationId}/read`) &&
            res.request().method() === 'POST'
        ),
        page.waitForResponse(
          (res) =>
            res.url() === `${WEB_BASE_URL}/api/notifications/unread-count` &&
            res.request().method() === 'GET'
        ),
        markReadBtn.click(),
      ]);

      if (readRes.status() !== 200 || unreadRefetchRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-NTF-02',
          area,
          role: 'demo_dev',
          summary: 'Mark notification as read updates bell badge',
          actual: `POST read=${readRes.status()}, GET unread-count=${unreadRefetchRes.status()}`,
        });
      }

      const afterJson = (await unreadRefetchRes.json().catch(() => null)) as {
        unreadCount?: number;
      } | null;
      const afterUnread = afterJson?.unreadCount ?? -1;

      const bellBtn = page.getByRole('button', {
        name: `Notifications (${afterUnread} unread)`,
      });
      await expect(bellBtn).toBeVisible();

      if (afterUnread > 0) {
        await expect(bellBtn.locator('span[aria-hidden="true"]')).toHaveText(
          formatExpectedBadge(afterUnread)
        );
      } else {
        await expect(bellBtn.locator('span[aria-hidden="true"]')).toHaveCount(0);
      }

      if (afterUnread !== beforeUnread - 1) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-NTF-02',
          area,
          role: 'demo_dev',
          summary: 'Mark notification as read updates bell badge',
          actual: `Expected unreadCount to decrement by 1 (${beforeUnread}->${beforeUnread - 1}), got ${afterUnread}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-NTF-02',
        area,
        role: 'demo_dev',
        summary: 'Marking notification as read updates bell badge and matches API unreadCount',
        actual: `notificationId=${targetNotificationId}, unreadCount=${beforeUnread}->${afterUnread}`,
      });
    } finally {
      await context.close();
    }
  });
});
