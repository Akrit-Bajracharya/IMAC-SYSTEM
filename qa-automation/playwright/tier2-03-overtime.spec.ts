import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test, type Page } from '@playwright/test';
import {
  failWithScreenshot,
  findRowAcrossTablePages,
  loadTier2Meta,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import {
  addCalendarDaysYmd,
  apiRequestJson,
  fetchAllMyOvertimeRequests,
  getNonOptionalHolidayDates,
  isWorkingDayForCount,
  prepareOvertimeWeekPlan,
  verifyDevManagerIsPm,
  WEB_BASE_URL,
} from './tier2-fixtures.js';

assertQaDatabaseUrl();

const OT_RUN_TAG = `T2OT-${Date.now().toString(36)}`;

function makeOvertimeLoadMore(page: Page, urlSubstring: string): () => Promise<boolean> {
  return async () => {
    const loadMoreBtn = page.getByRole('button', { name: 'Load More' });
    if (!(await loadMoreBtn.isVisible().catch(() => false)) || (await loadMoreBtn.isDisabled())) {
      return false;
    }
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes(urlSubstring) && res.request().method() === 'GET'
      ),
      loadMoreBtn.click(),
    ]);
    return true;
  };
}

test.describe('Tier 2 Overtime Workflows', () => {
  let createdOtId = '';
  let d1 = '';

  test('PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const otPlan = await prepareOvertimeWeekPlan(context.request);

      if (!otPlan.ok || otPlan.freeDatesInWeek.length === 0) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: otPlan.reason ?? `No free overtime date available (week=${otPlan.weekStart}..${otPlan.weekEnd}, used=${otPlan.existingWeekHours}h/${otPlan.weeklyMaxHours}h)`,
        });
        return;
      }

      d1 = otPlan.freeDatesInWeek[0]!;

      await page.goto('/employee/overtime');
      await waitForAuthHydration(page);
      await expect(page.getByRole('heading', { level: 1, name: 'My Overtime' })).toBeVisible();

      await page.locator('#ot-work-date').fill(d1);
      await page.locator('#ot-hours').fill('2');
      await page.locator('#ot-compensation').selectOption('paid');
      await page.locator('#ot-reason').fill(`QA FIXTURES: Tier 2 OT request ${OT_RUN_TAG}`);

      const [createRes, myRefetchRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests`) &&
            !res.url().includes('/approvals') &&
            res.request().method() === 'POST'
        ),
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests/my`) &&
            res.request().method() === 'GET'
        ),
        page.getByRole('button', { name: 'Submit Overtime Request' }).click(),
      ]);

      const createBody = (await createRes.json().catch(() => null)) as {
        request?: { id?: string; status?: string; hours?: number | string };
      } | null;

      if (createRes.status() !== 201 || !createBody?.request?.id) {
        return await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: `POST /api/overtime/requests expected 201, got ${createRes.status()}: ${JSON.stringify(createBody)}`,
        });
      }

      createdOtId = createBody.request.id;
      if (myRefetchRes.status() !== 200) {
        return await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: `Refetch GET /api/overtime/requests/my returned HTTP ${myRefetchRes.status()}`,
        });
      }

      await expect(page.getByText('Overtime request submitted successfully.')).toBeVisible();

      const found = await findRowAcrossTablePages(
        page.getByTestId('my-overtime-table'),
        { primaryText: d1, statusText: 'Pending' },
        { loadMore: makeOvertimeLoadMore(page, '/api/overtime/requests/my') }
      );
      if (!found) {
        return await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: `Created overtimeRequestId=${createdOtId} (${d1}, Pending) not found on any page of my-overtime-table`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-01',
        area,
        role: 'demo_dev',
        summary: 'demo_dev submits overtime request and sees Pending status',
        actual: `overtimeRequestId=${createdOtId}, workDate=${d1}, hours=2, status=pending, myOvertimePage=${found.pageNumber}`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-OT-02: Self-approval is refused in UI and via POST /api/overtime/requests/:id/approve', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    if (!createdOtId) {
      await recordBlocked(testInfo, {
        id: 'PW2-OT-02',
        area,
        role: 'demo_dev',
        summary: 'Self-approval of overtime request is refused',
        actual: `Blocked because PW2-OT-01 did not create an overtime request (createdOtId=none, d1=${d1 || 'none'})`,
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const [approvalsLoad] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/overtime/requests/approvals') &&
            res.request().method() === 'GET'
        ),
        page.goto('/employee/overtime-approvals'),
      ]);
      await waitForAuthHydration(page);
      expect(approvalsLoad.status()).toBe(200);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Overtime Approvals' })
      ).toBeVisible();

      // If overtime-approvals-table renders, page through it and verify Approve never renders on demo_dev's own row
      const approvalsTable = page.getByTestId('overtime-approvals-table');
      if (await approvalsTable.isVisible().catch(() => false)) {
        const ownFound = await findRowAcrossTablePages(
          approvalsTable,
          { primaryText: d1 },
          { loadMore: makeOvertimeLoadMore(page, '/api/overtime/requests/approvals') }
        );
        if (ownFound) {
          const ownApproveCount = await ownFound.row.getByRole('button', { name: 'Approve' }).count();
          if (ownApproveCount > 0) {
            await failWithScreenshot(page, testInfo, {
              id: 'PW2-OT-02',
              area,
              role: 'demo_dev',
              summary: 'Self-approval of overtime request is refused',
              actual: `Own overtime row unexpectedly shows ${ownApproveCount} Approve button(s)`,
            });
          }
        }
      }

      const selfApproveRes = await apiRequestJson<{ error?: string }>(
        context.request,
        'POST',
        `/api/overtime/requests/${createdOtId}/approve`,
        {}
      );
      if (selfApproveRes.status !== 403 || selfApproveRes.data?.error !== 'self_approval_not_allowed') {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-02',
          area,
          role: 'demo_dev',
          summary: 'Self-approval of overtime request is refused',
          actual: `Expected 403 self_approval_not_allowed, got ${selfApproveRes.status}: ${selfApproveRes.rawText}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-02',
        area,
        role: 'demo_dev',
        summary: 'Self-approval refused in UI (no Approve button) and API (403 self_approval_not_allowed)',
        actual: `overtimeRequestId=${createdOtId}, ownApproveButtons=0, POST approve -> 403 (${selfApproveRes.data?.error})`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-OT-03: Manager (demo_pm) approves direct report overtime request', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    const meta = loadTier2Meta();
    const devCtx = await openRoleContext(browser, 'demo_dev');
    const pmCtx = await openRoleContext(browser, 'demo_pm');
    try {
      // Condition 3 & 4: work out precondition independently via GET /api/employees/me
      const managerCheck = await verifyDevManagerIsPm(
        devCtx.context.request,
        meta.users.demo_pm.id
      );
      if (!managerCheck.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: managerCheck.reason ?? `Expected managerUserId=${meta.users.demo_pm.id}, got ${String(managerCheck.managerUserId)}`,
        });
        return;
      }

      if (!createdOtId) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: `Blocked because PW2-OT-01 did not create a pending overtime request (observed managerUserId=${managerCheck.managerUserId}, createdOtId=none)`,
        });
        return;
      }

      const [approvalsLoad] = await Promise.all([
        pmCtx.page.waitForResponse(
          (res) =>
            res.url().includes('/api/overtime/requests/approvals') &&
            res.request().method() === 'GET'
        ),
        pmCtx.page.goto('/employee/overtime-approvals'),
      ]);
      await waitForAuthHydration(pmCtx.page);
      expect(approvalsLoad.status()).toBe(200);
      await expect(
        pmCtx.page.getByRole('heading', { level: 1, name: 'Overtime Approvals' })
      ).toBeVisible();

      const table = pmCtx.page.getByTestId('overtime-approvals-table');
      const approvalsFound = await findRowAcrossTablePages(
        table,
        {
          primaryText: 'Demo Full-Stack Engineer',
          secondaryText: d1,
          statusText: 'Pending',
        },
        { loadMore: makeOvertimeLoadMore(pmCtx.page, '/api/overtime/requests/approvals') }
      );
      if (!approvalsFound) {
        return await failWithScreenshot(pmCtx.page, testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: `Pending overtimeRequestId=${createdOtId} (Demo Full-Stack Engineer, ${d1}) not found on any page of overtime-approvals-table`,
        });
      }

      await approvalsFound.row.getByRole('button', { name: 'Approve' }).click();
      await expect(
        pmCtx.page.getByRole('heading', { name: 'Approve Overtime Request' })
      ).toBeVisible();

      const [approveRes] = await Promise.all([
        pmCtx.page.waitForResponse(
          (res) =>
            res.url().includes(`/api/overtime/requests/${createdOtId}/approve`) &&
            res.request().method() === 'POST'
        ),
        pmCtx.page.getByRole('button', { name: 'Confirm Approval' }).click(),
      ]);

      if (approveRes.status() !== 200) {
        await failWithScreenshot(pmCtx.page, testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: `POST /api/overtime/requests/${createdOtId}/approve returned HTTP ${approveRes.status()}`,
        });
      }

      await expect(pmCtx.page.getByText('Overtime request approved.')).toBeVisible();

      // Verify in demo_dev's list
      const verify = await apiRequestJson<{
        items?: Array<{ id: string; status: string }>;
      }>(devCtx.context.request, 'GET', '/api/overtime/requests/my?status=approved&limit=100');
      const approved = (verify.data?.items ?? []).find((r) => r.id === createdOtId);
      if (!approved || approved.status !== 'approved') {
        await failWithScreenshot(pmCtx.page, testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: `Expected overtimeRequestId=${createdOtId} status=approved, found ${approved?.status ?? 'missing'}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-03',
        area,
        role: 'demo_pm',
        summary: 'demo_pm (verified managerUserId) approves demo_dev overtime request via UI',
        actual: `overtimeRequestId=${createdOtId}, managerUserId=${managerCheck.managerUserId}, workDate=${d1}, status=approved, approvalsPage=${approvalsFound.pageNumber}`,
      });
    } finally {
      await devCtx.context.close();
      await pmCtx.context.close();
    }
  });

  test('PW2-OT-04: Duplicate overtime date produces exact duplicate error message in UI', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    if (!createdOtId || !d1) {
      await recordBlocked(testInfo, {
        id: 'PW2-OT-04',
        area,
        role: 'demo_dev',
        summary: 'Duplicate overtime date shows expected error message',
        actual: `Blocked because PW2-OT-01 did not create an initial overtime request (createdOtId=none, d1=${d1 || 'none'})`,
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      await page.goto('/employee/overtime');
      await waitForAuthHydration(page);

      await page.locator('#ot-work-date').fill(d1);
      await page.locator('#ot-hours').fill('1');
      await page.locator('#ot-reason').fill(`QA FIXTURES: Tier 2 OT dup ${OT_RUN_TAG}`);

      const [dupRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests`) &&
            !res.url().includes('/approvals') &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Submit Overtime Request' }).click(),
      ]);

      const expectedMsg =
        'An active pending or approved overtime request already exists for this date.';
      await expect(page.getByText(expectedMsg)).toBeVisible();

      if (dupRes.status() !== 409) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-04',
          area,
          role: 'demo_dev',
          summary: 'Duplicate overtime date shows expected error message',
          actual: `Expected HTTP 409 overtime_duplicate_date, got ${dupRes.status()}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-04',
        area,
        role: 'demo_dev',
        summary: 'Duplicate overtime date displays exact error alert and returns 409',
        actual: `workDate=${d1}, status=409, UI="${expectedMsg}"`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-OT-05: Daily cap and weekly cap rules produce exact error messages without modifying non-QA requests', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    const meta = loadTier2Meta();
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      // Condition 4: work out PW2-OT-05 preconditions independently
      const [profileCheck, otPlan, otAll] = await Promise.all([
        verifyDevManagerIsPm(context.request, meta.users.demo_pm.id),
        prepareOvertimeWeekPlan(context.request),
        fetchAllMyOvertimeRequests(context.request),
      ]);

      if (!otPlan.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce exact error messages',
          actual: otPlan.reason ?? `No eligible overtime week plan (week=${otPlan.weekStart}..${otPlan.weekEnd}, observedWeeklyTotal=${otPlan.existingWeekHours}h/${otPlan.weeklyMaxHours}h, freeDays=${otPlan.freeDatesInWeek.length})`,
        });
        return;
      }

      if (!otAll.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce exact error messages',
          actual: `GET /api/overtime/requests/my failed: HTTP ${otAll.status}`,
        });
        return;
      }

      const year = parseInt(otPlan.ktmToday.slice(0, 4), 10);
      const [leaveRes, holidays] = await Promise.all([
        apiRequestJson<{
          items?: Array<{ startDate: string; endDate: string; status: string }>;
        }>(context.request, 'GET', `/api/leave/requests/my?year=${year}`),
        getNonOptionalHolidayDates(context.request, year),
      ]);

      const policy = otAll.policy;
      const workingDaysPerWeek = profileCheck.workingDaysPerWeek;

      const activeOtDates = new Set<string>();
      let usedWeekCents = 0;
      for (const item of otAll.items) {
        if (item.status === 'pending' || item.status === 'approved') {
          const dt = item.workDate.slice(0, 10);
          activeOtDates.add(dt);
          if (dt >= otPlan.weekStart && dt <= otPlan.weekEnd) {
            usedWeekCents += Math.round(Number(item.hours) * 100);
          }
        }
      }

      const approvedLeaveDates = new Set<string>();
      for (const lr of leaveRes.data?.items ?? []) {
        if (lr.status === 'approved') {
          let cur = lr.startDate.slice(0, 10);
          const end = lr.endDate.slice(0, 10);
          let guard = 0;
          while (cur <= end && guard < 400) {
            approvedLeaveDates.add(cur);
            cur = addCalendarDaysYmd(cur, 1);
            guard += 1;
          }
        }
      }

      const minDate = addCalendarDaysYmd(otPlan.ktmToday, -policy.maxDaysPast);
      const maxDate = addCalendarDaysYmd(otPlan.ktmToday, policy.maxDaysAhead);
      const remFreeDates: string[] = [];
      for (let d = otPlan.weekStart; d <= otPlan.weekEnd; d = addCalendarDaysYmd(d, 1)) {
        if (
          d >= minDate &&
          d <= maxDate &&
          isWorkingDayForCount(d, workingDaysPerWeek) &&
          !holidays.has(d) &&
          !approvedLeaveDates.has(d) &&
          !activeOtDates.has(d)
        ) {
          remFreeDates.push(d);
        }
      }

      const usedWeekHours = Math.round(usedWeekCents) / 100;
      let headroomLeft = Math.round((policy.weeklyMaxHours - usedWeekHours) * 100) / 100;

      // If insufficient headroom on free days, BLOCKED with observed weekly total
      if (
        remFreeDates.length === 0 ||
        remFreeDates.length * policy.dailyMaxHours <= headroomLeft
      ) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce exact error messages',
          actual: `Insufficient weekly headroom without modifying existing requests: week=${otPlan.weekStart}..${otPlan.weekEnd}, observedWeeklyTotal=${usedWeekHours}h/${policy.weeklyMaxHours}h, totalRequests=${otAll.total}, remainingFreeDays=${remFreeDates.length}, dailyMax=${policy.dailyMaxHours}h`,
        });
        return;
      }

      // 2. Daily cap check in UI (native max=4 blocks submit) + direct API check
      const dailyTestDate = remFreeDates[0]!;
      const overDailyHours = policy.dailyMaxHours + 1;
      await page.goto('/employee/overtime');
      await waitForAuthHydration(page);
      const hoursInput = page.locator('#ot-hours');
      await expect(hoursInput).toHaveAttribute('max', String(policy.dailyMaxHours));

      await page.locator('#ot-work-date').fill(dailyTestDate);
      await hoursInput.fill(String(overDailyHours));
      await page.locator('#ot-reason').fill(`QA FIXTURES: Tier 2 OT daily cap ${OT_RUN_TAG}`);

      let dailyPostSent = false;
      const trackOtPost = (req: import('@playwright/test').Request) => {
        if (
          req.method() === 'POST' &&
          req.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests`) &&
          !req.url().includes('/approvals')
        ) {
          dailyPostSent = true;
        }
      };
      page.on('request', trackOtPost);
      try {
        await page.getByRole('button', { name: 'Submit Overtime Request' }).click();
        const validity = await hoursInput.evaluate((el) => {
          const input = el as HTMLInputElement;
          return {
            valid: input.validity.valid,
            rangeOverflow: input.validity.rangeOverflow,
            validationMessage: input.validationMessage,
          };
        });
        if (validity.valid || !validity.rangeOverflow || !validity.validationMessage) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-OT-05',
            area,
            role: 'demo_dev',
            summary: 'Daily and weekly overtime caps produce expected validation/errors',
            actual: `Expected #ot-hours rangeOverflow invalidity for ${overDailyHours} > max=${policy.dailyMaxHours}, got ${JSON.stringify(validity)}`,
          });
        }
      } finally {
        page.off('request', trackOtPost);
      }

      if (dailyPostSent) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce expected validation/errors',
          actual: `Expected browser native max=${policy.dailyMaxHours} to block POST for ${overDailyHours}h, but a POST request was sent`,
        });
      }

      const dailyApiRes = await apiRequestJson<{ error?: string }>(
        context.request,
        'POST',
        '/api/overtime/requests',
        {
          workDate: dailyTestDate,
          hours: overDailyHours,
          compensation: 'paid',
          reason: `QA FIXTURES: Tier 2 OT daily cap API ${OT_RUN_TAG}`,
        }
      );
      if (
        dailyApiRes.status !== 400 ||
        dailyApiRes.data?.error !== 'overtime_daily_limit_exceeded'
      ) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce expected validation/errors',
          actual: `Expected 400 overtime_daily_limit_exceeded, got ${dailyApiRes.status}: ${dailyApiRes.rawText}`,
        });
      }

      // 3. Weekly cap check: fill valid daily chunks until remaining headroom < dailyMaxHours
      let dayIdx = 0;
      const setupOtIds: string[] = [];
      while (headroomLeft >= policy.dailyMaxHours && dayIdx < remFreeDates.length - 1) {
        const fillDate = remFreeDates[dayIdx]!;
        const chunk =
          headroomLeft === policy.dailyMaxHours
            ? Math.max(0.25, policy.dailyMaxHours - 0.25)
            : policy.dailyMaxHours;
        const fillRes = await apiRequestJson<{ request?: { id?: string } }>(
          context.request,
          'POST',
          '/api/overtime/requests',
          {
            workDate: fillDate,
            hours: chunk,
            compensation: 'paid',
            reason: `QA FIXTURES: Tier 2 OT week cap setup ${OT_RUN_TAG}`,
          }
        );
        if (fillRes.status !== 201 || !fillRes.data?.request?.id) {
          await recordBlocked(testInfo, {
            id: 'PW2-OT-05',
            area,
            role: 'demo_dev',
            summary: 'Daily and weekly overtime caps produce expected validation/errors',
            actual: `Setup OT on ${fillDate} (${chunk}h) failed: HTTP ${fillRes.status} ${fillRes.rawText} (observedWeeklyTotal=${usedWeekHours}h)`,
          });
          return;
        }
        setupOtIds.push(fillRes.data.request.id);
        headroomLeft = Math.round((headroomLeft - chunk) * 100) / 100;
        dayIdx += 1;
      }

      const weeklyTriggerDate = remFreeDates[dayIdx]!;
      const triggerHours = Math.min(
        policy.dailyMaxHours,
        Math.max(0.25, Math.floor(Math.max(0, headroomLeft) * 4) / 4 + 0.25)
      );

      await page.locator('#ot-work-date').fill(weeklyTriggerDate);
      await hoursInput.fill(String(triggerHours));
      await page.locator('#ot-reason').fill(`QA FIXTURES: Tier 2 OT weekly cap ${OT_RUN_TAG}`);

      const canSubmitWeeklyForm = await hoursInput.evaluate((el) =>
        (el as HTMLInputElement).checkValidity()
      );
      const weeklyCapMsg =
        'Total pending and approved hours for this week exceed the weekly overtime maximum.';
      let weeklyCheckMode = '';

      if (canSubmitWeeklyForm) {
        const [weeklyApiRes] = await Promise.all([
          page.waitForResponse(
            (res) =>
              res.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests`) &&
              !res.url().includes('/approvals') &&
              res.request().method() === 'POST'
          ),
          page.getByRole('button', { name: 'Submit Overtime Request' }).click(),
        ]);

        await expect(page.getByText(weeklyCapMsg)).toBeVisible();

        const weeklyBody = (await weeklyApiRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (
          weeklyApiRes.status() !== 400 ||
          weeklyBody?.error !== 'overtime_weekly_limit_exceeded'
        ) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-OT-05',
            area,
            role: 'demo_dev',
            summary: 'Daily and weekly overtime caps produce expected validation/errors',
            actual: `Expected 400 overtime_weekly_limit_exceeded, got ${weeklyApiRes.status()}: ${JSON.stringify(weeklyBody)}`,
          });
        }
        weeklyCheckMode = 'UI form submitted + alert shown + API 400 overtime_weekly_limit_exceeded';
      } else {
        const weeklyDirectRes = await apiRequestJson<{ error?: string }>(
          context.request,
          'POST',
          '/api/overtime/requests',
          {
            workDate: weeklyTriggerDate,
            hours: triggerHours,
            compensation: 'paid',
            reason: `QA FIXTURES: Tier 2 OT weekly cap API ${OT_RUN_TAG}`,
          }
        );
        if (
          weeklyDirectRes.status !== 400 ||
          weeklyDirectRes.data?.error !== 'overtime_weekly_limit_exceeded'
        ) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-OT-05',
            area,
            role: 'demo_dev',
            summary: 'Daily and weekly overtime caps produce expected validation/errors',
            actual: `Browser prevented form submit; direct API expected 400 overtime_weekly_limit_exceeded, got ${weeklyDirectRes.status}: ${weeklyDirectRes.rawText}`,
          });
        }
        weeklyCheckMode =
          'form blocked by browser validation; verified via direct API 400 overtime_weekly_limit_exceeded';
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-05',
        area,
        role: 'demo_dev',
        summary: 'Daily cap (browser rangeOverflow + API 400) and weekly cap (400 overtime_weekly_limit_exceeded) verified',
        actual: `dailyMax=${policy.dailyMaxHours}h (UI rangeOverflow=true, no POST sent; direct API ${overDailyHours}h -> 400 overtime_daily_limit_exceeded) | weeklyMax=${policy.weeklyMaxHours}h (initial=${usedWeekHours}h, setupIds=[${setupOtIds.join(',')}], trigger=${triggerHours}h on ${weeklyTriggerDate} -> ${weeklyCheckMode})`,
      });
    } finally {
      await context.close();
    }
  });
});
