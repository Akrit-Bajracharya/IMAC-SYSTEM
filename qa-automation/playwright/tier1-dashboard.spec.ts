import { test, type Locator, type Page } from '@playwright/test';
import { type Tier1Role } from './global-setup.js';
import {
  failWithScreenshot,
  getKathmanduTodayStr,
  openRoleContext,
  recordBlocked,
  recordPass,
} from './helpers.js';

interface DashboardRoleCheck {
  id: string;
  role: Tier1Role;
  landingUrl: '/admin' | '/employee';
  forbiddenCardIds: string[];
}

const DASHBOARD_CHECKS: DashboardRoleCheck[] = [
  {
    id: 'PW-DASH-ADMIN',
    role: 'demo_admin',
    landingUrl: '/admin',
    forbiddenCardIds: [],
  },
  {
    id: 'PW-DASH-HR',
    role: 'demo_hr',
    landingUrl: '/admin',
    forbiddenCardIds: ['leaveRequestsAwaitingMyDecision'],
  },
  {
    id: 'PW-DASH-PM',
    role: 'demo_pm',
    landingUrl: '/employee',
    forbiddenCardIds: ['leaveRequestsAwaitingMyDecision'],
  },
  {
    id: 'PW-DASH-DEV',
    role: 'demo_dev',
    landingUrl: '/employee',
    forbiddenCardIds: [
      'leaveRequestsAwaitingMyDecision',
      'managedProjectsByStatus',
      'overdueTasks',
      'blockedTasks',
      'unassignedTasks',
      'hoursLoggedThisWeek',
    ],
  },
  {
    id: 'PW-DASH-VIEWER',
    role: 'demo_viewer',
    landingUrl: '/employee',
    forbiddenCardIds: [
      'leaveRequestsAwaitingMyDecision',
      'myPendingLeaveRequests',
      'myPendingOvertimeRequests',
      'managedProjectsByStatus',
    ],
  },
];

async function readCardPrimaryValue(card: Locator): Promise<string> {
  const valueEl = card.locator('[data-testid="dashboard-card-value"], div.text-2xl').first();
  return (await valueEl.innerText()).trim();
}

async function readCardSubCounts(card: Locator): Promise<number[]> {
  const countEls = card.locator('span.font-mono.font-semibold');
  const texts = await countEls.allInnerTexts();
  return texts.map((t) => Number(t.trim()));
}

async function assertCardMatches(
  page: Page,
  cardId: string,
  expectedText: string,
  failures: string[]
): Promise<{ missingTestId?: string }> {
  const card = page.getByTestId(`dashboard-card-${cardId}`);
  if ((await card.count()) === 0) {
    return { missingTestId: `dashboard-card-${cardId}` };
  }
  await card.first().waitFor({ state: 'visible', timeout: 10_000 });
  const actual = await readCardPrimaryValue(card.first());
  if (actual !== expectedText) {
    failures.push(`Card "${cardId}" expected "${expectedText}", rendered "${actual}"`);
  }
  return {};
}

test.describe('Playwright Tier 1 — Area 3: Dashboard Counts vs API', () => {
  for (const tc of DASHBOARD_CHECKS) {
    test(`${tc.id} (${tc.role}) dashboard counts match live API & approval lists`, async ({ browser }, testInfo) => {
      const { context, page, errors } = await openRoleContext(browser, tc.role);
      try {
        const todayKtm = getKathmanduTodayStr();

        // Capture the page's OWN GET /api/dashboard/summary request (never a second call)
        const summaryResPromise = page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/api/dashboard/summary' &&
            res.request().method() === 'GET'
        );

        const isNonViewerEmp = tc.role === 'demo_pm' || tc.role === 'demo_dev';
        const workLogResPromise = isNonViewerEmp
          ? page.waitForResponse((res) => {
              const u = new URL(res.url());
              return (
                u.pathname === '/api/work-logs/by-date' &&
                u.searchParams.get('date') === todayKtm &&
                res.request().method() === 'GET'
              );
            })
          : null;

        await page.goto(tc.landingUrl);

        const summaryRes = await summaryResPromise;
        if (summaryRes.status() !== 200) {
          await failWithScreenshot(page, testInfo, {
            id: tc.id,
            area: 'Area 3: Dashboard Counts vs API',
            role: tc.role,
            summary: `Dashboard summary API response matches screen values (${tc.role})`,
            actual: `GET /api/dashboard/summary returned HTTP ${summaryRes.status()}`,
          });
        }
        const summary = (await summaryRes.json()) as Record<string, any>;

        if (workLogResPromise && summary['hasEmployeeProfile'] === true) {
          const wlRes = await workLogResPromise;
          if (![200, 404].includes(wlRes.status())) {
            await failWithScreenshot(page, testInfo, {
              id: tc.id,
              area: 'Area 3: Dashboard Counts vs API',
              role: tc.role,
              summary: `Dashboard today work log request for ${todayKtm}`,
              actual: `GET /api/work-logs/by-date?date=${todayKtm} returned HTTP ${wlRes.status()}`,
            });
          }
        }

        const section = page.getByTestId('dashboard-summary-section');
        if ((await section.count()) === 0) {
          await recordBlocked(testInfo, {
            id: tc.id,
            area: 'Area 3: Dashboard Counts vs API',
            role: tc.role,
            summary: `Verify rendered dashboard counts match API (${tc.role})`,
            actual: 'Element `[data-testid="dashboard-summary-section"]` did not render.',
          });
          return;
        }
        await section.waitFor({ state: 'visible', timeout: 10_000 });

        if ((await page.getByTestId('dashboard-summary-error').count()) > 0) {
          await failWithScreenshot(page, testInfo, {
            id: tc.id,
            area: 'Area 3: Dashboard Counts vs API',
            role: tc.role,
            summary: `Dashboard summary rendered cleanly without error banner (${tc.role})`,
            actual: 'dashboard-summary-error card is visible',
          });
        }

        const failures: string[] = [];
        const missingTestIds: string[] = [];

        // Verify absence only for forbidden cards (do NOT assert total card count)
        for (const forbiddenId of tc.forbiddenCardIds) {
          const cnt = await page.getByTestId(`dashboard-card-${forbiddenId}`).count();
          if (cnt > 0) {
            failures.push(`Forbidden card "${forbiddenId}" rendered on ${tc.role} dashboard`);
          }
        }
        if (tc.role === 'demo_viewer') {
          if ((await page.getByTestId('dashboard-worklog-card').count()) > 0) {
            failures.push('dashboard-worklog-card rendered for viewer');
          }
        }

        const checkCard = async (cardId: string, expectedText: string) => {
          const res = await assertCardMatches(page, cardId, expectedText, failures);
          if (res.missingTestId) missingTestIds.push(res.missingTestId);
        };

        if (tc.role === 'demo_admin') {
          const roleMap = (summary['activeUsersByRole'] ?? {}) as Record<string, number>;
          const userOrder = ['system_admin', 'hr_admin', 'project_manager', 'employee', 'viewer'];
          const userTotal = userOrder.reduce((s, r) => s + (roleMap[r] ?? 0), 0);
          await checkCard('activeUsersByRole', String(userTotal));
          if (!missingTestIds.includes('dashboard-card-activeUsersByRole')) {
            const subCounts = await readCardSubCounts(
              page.getByTestId('dashboard-card-activeUsersByRole')
            );
            const expectedSubs = userOrder.map((r) => roleMap[r] ?? 0);
            if (JSON.stringify(subCounts) !== JSON.stringify(expectedSubs)) {
              failures.push(
                `activeUsersByRole sub-counts expected ${JSON.stringify(expectedSubs)}, rendered ${JSON.stringify(subCounts)}`
              );
            }
          }

          const projMap = (summary['projectsByStatus'] ?? {}) as Record<string, number>;
          const projOrder = ['on_track', 'at_risk', 'off_track', 'on_hold', 'complete'];
          const projTotal = projOrder.reduce((s, st) => s + (projMap[st] ?? 0), 0);
          await checkCard('projectsByStatus', String(projTotal));
          if (!missingTestIds.includes('dashboard-card-projectsByStatus')) {
            const subCounts = await readCardSubCounts(
              page.getByTestId('dashboard-card-projectsByStatus')
            );
            const expectedSubs = projOrder.map((st) => projMap[st] ?? 0);
            if (JSON.stringify(subCounts) !== JSON.stringify(expectedSubs)) {
              failures.push(
                `projectsByStatus sub-counts expected ${JSON.stringify(expectedSubs)}, rendered ${JSON.stringify(subCounts)}`
              );
            }
          }

          await checkCard('overdueTasksAllProjects', String(summary['overdueTasksAllProjects'] ?? 0));
          await checkCard(
            'workLogsNotSubmittedToday',
            summary['isWorkingDay']
              ? String(summary['workLogsNotSubmittedToday'] ?? 0)
              : 'Not a working day'
          );
          await checkCard('unreadNotifications', String(summary['unreadNotifications'] ?? 0));
          await checkCard('failedLoginsLast24h', String(summary['failedLoginsLast24h'] ?? 0));
          await checkCard('peopleOnApprovedLeaveToday', String(summary['peopleOnApprovedLeaveToday'] ?? 0));
          await checkCard(
            'leaveRequestsAwaitingMyDecision',
            String(summary['leaveRequestsAwaitingMyDecision'] ?? 0)
          );
          await checkCard(
            'overtimeRequestsAwaitingMyDecision',
            String(summary['overtimeRequestsAwaitingMyDecision'] ?? 0)
          );
        } else if (tc.role === 'demo_hr') {
          await checkCard('activeEmployees', String(summary['activeEmployees'] ?? 0));
          await checkCard(
            'submittedToday',
            summary['isWorkingDay'] ? String(summary['submittedToday'] ?? 0) : 'Not a working day'
          );
          await checkCard(
            'notSubmittedToday',
            summary['isWorkingDay'] ? String(summary['notSubmittedToday'] ?? 0) : 'Not a working day'
          );
          await checkCard('employeesWithoutWorkRole', String(summary['employeesWithoutWorkRole'] ?? 0));
          await checkCard('peopleOnApprovedLeaveToday', String(summary['peopleOnApprovedLeaveToday'] ?? 0));
          await checkCard(
            'overtimeRequestsAwaitingMyDecision',
            String(summary['overtimeRequestsAwaitingMyDecision'] ?? 0)
          );
        } else if (tc.role === 'demo_viewer') {
          await checkCard('myProjects', String(summary['myProjects'] ?? 0));
          await checkCard('unreadNotifications', String(summary['unreadNotifications'] ?? 0));
        } else {
          // demo_pm or demo_dev
          await checkCard('myOpenTasks', String(summary['myOpenTasks'] ?? 0));
          await checkCard('myOverdueTasks', String(summary['myOverdueTasks'] ?? 0));
          await checkCard('tasksDueNext7Days', String(summary['tasksDueNext7Days'] ?? 0));
          await checkCard('myProjects', String(summary['myProjects'] ?? 0));
          await checkCard('unreadNotifications', String(summary['unreadNotifications'] ?? 0));
          await checkCard('myPendingLeaveRequests', String(summary['myPendingLeaveRequests'] ?? 0));
          const upcomingDays = Math.round((Number(summary['myApprovedUpcomingLeaveDays'] ?? 0)) * 100) / 100;
          await checkCard('myApprovedUpcomingLeaveDays', `${upcomingDays}d`);
          await checkCard('myPendingOvertimeRequests', String(summary['myPendingOvertimeRequests'] ?? 0));

          if (tc.role === 'demo_pm') {
            await checkCard(
              'overtimeRequestsAwaitingMyDecision',
              String(summary['overtimeRequestsAwaitingMyDecision'] ?? 0)
            );
            const mProjMap = (summary['managedProjectsByStatus'] ?? {}) as Record<string, number>;
            const projOrder = ['on_track', 'at_risk', 'off_track', 'on_hold', 'complete'];
            const mProjTotal = projOrder.reduce((s, st) => s + (mProjMap[st] ?? 0), 0);
            await checkCard('managedProjectsByStatus', String(mProjTotal));
            await checkCard('overdueTasks', String(summary['overdueTasks'] ?? 0));
            await checkCard('blockedTasks', String(summary['blockedTasks'] ?? 0));
            await checkCard('unassignedTasks', String(summary['unassignedTasks'] ?? 0));
            const hrs = Math.round((Number(summary['hoursLoggedThisWeek'] ?? 0)) * 100) / 100;
            await checkCard('hoursLoggedThisWeek', `${hrs}h`);
          } else if ((summary['overtimeRequestsAwaitingMyDecision'] ?? 0) > 0) {
            await checkCard(
              'overtimeRequestsAwaitingMyDecision',
              String(summary['overtimeRequestsAwaitingMyDecision'] ?? 0)
            );
          }
        }

        if (missingTestIds.length > 0) {
          await recordBlocked(testInfo, {
            id: tc.id,
            area: 'Area 3: Dashboard Counts vs API',
            role: tc.role,
            summary: `Verify rendered dashboard cards match API (${tc.role})`,
            actual: `Missing expected data-testid element(s): ${missingTestIds.join(', ')}`,
          });
          return;
        }

        // Cross-check leave-awaiting & overtime-awaiting against the real approvals list endpoints
        const crossCheckNotes: string[] = [];
        if (tc.role === 'demo_admin') {
          const leaveListRes = await context.request.get(
            'http://localhost:5173/api/leave/requests/approvals?status=pending'
          );
          if (leaveListRes.status() !== 200) {
            failures.push(
              `GET /api/leave/requests/approvals?status=pending returned HTTP ${leaveListRes.status()}`
            );
          } else {
            const leaveBody = (await leaveListRes.json()) as {
              items?: Array<{ canDecide?: boolean }>;
            };
            const listItems = leaveBody.items ?? [];
            const decidableCount = listItems.filter((i) => i.canDecide === true).length;
            const summaryLeave = Number(summary['leaveRequestsAwaitingMyDecision'] ?? -1);
            if (summaryLeave !== decidableCount) {
              failures.push(
                `leaveRequestsAwaitingMyDecision mismatch: dashboard=${summaryLeave}, approvals list decidable=${decidableCount} (raw pending=${listItems.length})`
              );
            }
            crossCheckNotes.push(`leaveAwaiting=${summaryLeave} vs listDecidable=${decidableCount}`);
          }
        }

        if (
          tc.role === 'demo_admin' ||
          tc.role === 'demo_hr' ||
          tc.role === 'demo_pm' ||
          (tc.role === 'demo_dev' && (summary['overtimeRequestsAwaitingMyDecision'] ?? 0) > 0)
        ) {
          const otListRes = await context.request.get(
            'http://localhost:5173/api/overtime/requests/approvals?status=pending&limit=100'
          );
          if (otListRes.status() !== 200) {
            failures.push(
              `GET /api/overtime/requests/approvals?status=pending returned HTTP ${otListRes.status()}`
            );
          } else {
            const otBody = (await otListRes.json()) as {
              items?: Array<{ canDecide?: boolean }>;
              total?: number;
            };
            const otItems = otBody.items ?? [];
            if ((otBody.total ?? 0) > otItems.length) {
              failures.push(
                `Overtime approvals truncated (${otItems.length}/${otBody.total}) — cannot confirm full cross-check`
              );
            } else {
              const decidableOtCount = otItems.filter((i) => i.canDecide === true).length;
              const summaryOt = Number(summary['overtimeRequestsAwaitingMyDecision'] ?? -1);
              if (summaryOt !== decidableOtCount) {
                failures.push(
                  `overtimeRequestsAwaitingMyDecision mismatch: dashboard=${summaryOt}, approvals list decidable=${decidableOtCount} (raw total=${otBody.total})`
                );
              }
              crossCheckNotes.push(`otAwaiting=${summaryOt} vs listDecidable=${decidableOtCount}`);
            }
          }
        }

        if (errors.pageErrors.length > 0 || errors.consoleErrors.length > 0) {
          failures.push(
            `Runtime errors: pageErrors=${JSON.stringify(errors.pageErrors)}, consoleErrors=${JSON.stringify(errors.consoleErrors)}`
          );
        }

        if (failures.length > 0) {
          await failWithScreenshot(page, testInfo, {
            id: tc.id,
            area: 'Area 3: Dashboard Counts vs API',
            role: tc.role,
            summary: `Dashboard counts match live API & approvals list (${tc.role})`,
            actual: failures.join(' | '),
          });
        }

        await recordPass(testInfo, {
          id: tc.id,
          area: 'Area 3: Dashboard Counts vs API',
          role: tc.role,
          summary: `Dashboard counts match live API & approvals list (${tc.role})`,
          actual: `All rendered cards matched captured /api/dashboard/summary (ktmToday=${todayKtm})${crossCheckNotes.length ? `; ${crossCheckNotes.join(', ')}` : ''}.`,
        });
      } finally {
        await context.close();
      }
    });
  }
});
