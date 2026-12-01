import { test, expect, request as playwrightRequest, type Page } from '@playwright/test';
import { getStorageStatePath, type DemoRole } from './global-setup.js';

interface ConsoleMonitor {
  pageErrors: Error[];
  consoleErrors: string[];
}

function attachErrorMonitors(page: Page): ConsoleMonitor {
  const monitor: ConsoleMonitor = {
    pageErrors: [],
    consoleErrors: [],
  };

  page.on('pageerror', (err) => {
    monitor.pageErrors.push(err);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      monitor.consoleErrors.push(msg.text());
    }
  });

  return monitor;
}

function assertNoRuntimeErrors(monitor: ConsoleMonitor): void {
  expect(
    monitor.pageErrors.map((e) => e.message),
    'Expected zero uncaught pageerror events'
  ).toEqual([]);
  expect(
    monitor.consoleErrors,
    'Expected zero console.error messages'
  ).toEqual([]);
}

async function assertDashboardLoadedCleanly(page: Page): Promise<void> {
  await expect(page.getByTestId('dashboard-page')).toBeVisible();
  await expect(page.getByTestId('dashboard-summary-section')).toBeVisible();
  await expect(page.getByTestId('dashboard-summary-error')).toHaveCount(0);
}

function matchesApiPrefix(rawUrl: string, prefix: string): boolean {
  const { pathname } = new URL(rawUrl);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

async function assertSummaryQueryValidationAndAuth(
  page: Page,
  role: DemoRole,
  baseURL: string | undefined
): Promise<void> {
  if (!baseURL) {
    throw new Error('Playwright baseURL must be configured');
  }

  // Authenticated role: invalid query param must return 400
  const badQueryRes = await page.request.get('/api/dashboard/summary?x=1');
  expect(
    badQueryRes.status(),
    `Expected GET /api/dashboard/summary?x=1 to return 400 for ${role}`
  ).toBe(400);

  // Unauthenticated context: plain URL must return 401
  const anonContext = await playwrightRequest.newContext({
    baseURL,
  });
  try {
    const unauthRes = await anonContext.get('/api/dashboard/summary');
    expect(
      unauthRes.status(),
      'Expected GET /api/dashboard/summary with no session to return 401'
    ).toBe(401);
  } finally {
    await anonContext.dispose();
  }
}

test.describe('Dashboard smoke tests (read-only)', () => {
  test('demo_pm: dashboard loads with summary cards and no errors', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: getStorageStatePath('demo_pm'),
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto('/');
      await assertDashboardLoadedCleanly(page);

      await expect(page.getByTestId('dashboard-card-myOpenTasks')).toBeVisible();
      await expect(page.getByTestId('dashboard-card-managedProjectsByStatus')).toBeVisible();

      await assertSummaryQueryValidationAndAuth(page, 'demo_pm', baseURL);
      assertNoRuntimeErrors(monitor);
    } finally {
      await context.close();
    }
  });

  test('demo_dev: dashboard loads with summary cards and no errors', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: getStorageStatePath('demo_dev'),
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto('/');
      await assertDashboardLoadedCleanly(page);

      await expect(page.getByTestId('dashboard-card-myOpenTasks')).toBeVisible();
      await expect(page.getByTestId('dashboard-card-todayWorkLogStatus')).toBeVisible();

      await assertSummaryQueryValidationAndAuth(page, 'demo_dev', baseURL);
      assertNoRuntimeErrors(monitor);
    } finally {
      await context.close();
    }
  });

  test('demo_admin: dashboard shows seed-stable counts (6 active users, 4 projects) and no errors', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: getStorageStatePath('demo_admin'),
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto('/');
      await assertDashboardLoadedCleanly(page);

      const usersCard = page.getByTestId('dashboard-card-activeUsersByRole');
      await expect(usersCard).toBeVisible();
      await expect(usersCard).toContainText('Active Users');
      await expect(usersCard).toContainText('6');

      const projectsCard = page.getByTestId('dashboard-card-projectsByStatus');
      await expect(projectsCard).toBeVisible();
      await expect(projectsCard).toContainText('Projects by Status');
      await expect(projectsCard).toContainText('4');

      await assertSummaryQueryValidationAndAuth(page, 'demo_admin', baseURL);
      assertNoRuntimeErrors(monitor);
    } finally {
      await context.close();
    }
  });

  test('demo_hr (hr_admin): no project/task/audit/settings links and no project API requests on dashboard', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: getStorageStatePath('demo_hr'),
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);
    const projectRequests: string[] = [];

    page.on('request', (req) => {
      if (matchesApiPrefix(req.url(), '/api/projects')) {
        projectRequests.push(req.url());
      }
    });

    try {
      await page.goto('/');
      await assertDashboardLoadedCleanly(page);

      await expect(page.getByTestId('dashboard-card-activeEmployees')).toBeVisible();

      // No links or cards to /projects, /tasks, audit, or settings on the dashboard
      const dashboard = page.getByTestId('dashboard-page');
      await expect(dashboard.getByText('Projects', { exact: true })).toHaveCount(0);
      await expect(dashboard.getByText('System Settings', { exact: true })).toHaveCount(0);
      await expect(dashboard.getByText('Audit Log', { exact: true })).toHaveCount(0);
      await expect(dashboard.getByTestId('dashboard-projects-card')).toHaveCount(0);
      await expect(dashboard.locator('a[href*="/projects"], a[href*="/tasks"], a[href*="audit"], a[href*="settings"]')).toHaveCount(0);

      expect(projectRequests, 'hr_admin dashboard must not request /api/projects').toEqual([]);

      await assertSummaryQueryValidationAndAuth(page, 'demo_hr', baseURL);
      assertNoRuntimeErrors(monitor);
    } finally {
      await context.close();
    }
  });

  test('demo_viewer (viewer): only My Projects & Unread Notifications cards, no work-log card or work-log API requests', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: getStorageStatePath('demo_viewer'),
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);
    const workLogRequests: string[] = [];

    page.on('request', (req) => {
      if (matchesApiPrefix(req.url(), '/api/work-logs')) {
        workLogRequests.push(req.url());
      }
    });

    try {
      await page.goto('/');
      await assertDashboardLoadedCleanly(page);

      // Summary section has strictly 2 cards: My Projects and Unread Notifications
      const summaryCards = page.getByTestId('dashboard-summary-section').locator('[data-testid^="dashboard-card-"]');
      await expect(summaryCards).toHaveCount(2);
      await expect(page.getByTestId('dashboard-card-myProjects')).toBeVisible();
      await expect(page.getByTestId('dashboard-card-unreadNotifications')).toBeVisible();

      // No Today's Work Log card
      await expect(page.getByTestId('dashboard-worklog-card')).toHaveCount(0);
      await expect(page.getByTestId('dashboard-card-todayWorkLogStatus')).toHaveCount(0);

      expect(workLogRequests, 'viewer dashboard must not request /api/work-logs').toEqual([]);

      await assertSummaryQueryValidationAndAuth(page, 'demo_viewer', baseURL);
      assertNoRuntimeErrors(monitor);
    } finally {
      await context.close();
    }
  });
});
