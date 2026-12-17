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
  addCalendarDaysYmd,
  apiRequestJson,
  getNonOptionalHolidayDates,
  isWorkingDayForCount,
  prepareOvertimeWeekPlan,
  verifyDevManagerIsPm,
  WEB_BASE_URL,
  type DevProfileCheckResult,
  type OvertimeWeekPlan,
} from './tier2-fixtures.js';

assertQaDatabaseUrl();

const OT_RUN_TAG = `T2OT-${Date.now().toString(36)}`;

test.describe('Tier 2 Overtime Workflows', () => {
  let devManagerCheck: DevProfileCheckResult | null = null;
  let otPlan: OvertimeWeekPlan | null = null;
  let createdOtId = '';
  let d1 = '';

  test('PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime', async ({
    browser,
  }, testInfo) => {
    const area = 'Overtime';
    const meta = loadTier2Meta();
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      devManagerCheck = await verifyDevManagerIsPm(context.request, meta.users.demo_pm.id);
      otPlan = await prepareOvertimeWeekPlan(context.request);

      if (!otPlan.ok || otPlan.freeDatesInWeek.length === 0) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: otPlan.reason ?? 'No free overtime date available in policy window',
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

      const [createRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/overtime/requests`) &&
            !res.url().includes('/approvals') &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Submit Overtime Request' }).click(),
      ]);

      const createBody = (await createRes.json().catch(() => null)) as {
        request?: { id?: string; status?: string; hours?: number | string };
      } | null;

      if (createRes.status() !== 201 || !createBody?.request?.id) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-01',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits overtime request via UI',
          actual: `POST /api/overtime/requests expected 201, got ${createRes.status()}: ${JSON.stringify(createBody)}`,
        });
      }

      createdOtId = createBody!.request!.id!;
      await expect(page.getByText('Overtime request submitted successfully.')).toBeVisible();

      const row = page.getByTestId('my-overtime-table').locator('tr', { hasText: d1 }).first();
      await expect(row).toBeVisible();
      await expect(row).toContainText('Pending');

      await recordPass(testInfo, {
        id: 'PW2-OT-01',
        area,
        role: 'demo_dev',
        summary: 'demo_dev submits overtime request and sees Pending status',
        actual: `overtimeRequestId=${createdOtId}, workDate=${d1}, hours=2, status=pending`,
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
        actual: 'Blocked because PW2-OT-01 did not create an overtime request',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      await page.goto('/employee/overtime-approvals');
      await waitForAuthHydration(page);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Overtime Approvals' })
      ).toBeVisible();

      // Even if demo_dev's own row appears in approvals table, Approve/Reject must never be rendered on own row
      const ownRow = page.getByTestId('overtime-approvals-table').locator('tr', { hasText: d1 });
      const ownApproveCount = await ownRow.getByRole('button', { name: 'Approve' }).count();
      if (ownApproveCount > 0) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-02',
          area,
          role: 'demo_dev',
          summary: 'Self-approval of overtime request is refused',
          actual: `Own overtime row unexpectedly shows ${ownApproveCount} Approve button(s)`,
        });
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
    // Condition 3: verify via API that demo_pm is demo_dev's managerUserId; else BLOCKED
    if (!devManagerCheck?.ok) {
      await recordBlocked(testInfo, {
        id: 'PW2-OT-03',
        area,
        role: 'demo_pm',
        summary: 'Manager (demo_pm) approves direct report overtime request',
        actual: devManagerCheck?.reason ?? 'Could not confirm demo_pm is demo_dev managerUserId via API',
      });
      return;
    }

    if (!createdOtId) {
      await recordBlocked(testInfo, {
        id: 'PW2-OT-03',
        area,
        role: 'demo_pm',
        summary: 'Manager (demo_pm) approves direct report overtime request',
        actual: 'Blocked because PW2-OT-01 did not create an overtime request',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_pm');
    try {
      await page.goto('/employee/overtime-approvals');
      await waitForAuthHydration(page);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Overtime Approvals' })
      ).toBeVisible();

      const table = page.getByTestId('overtime-approvals-table');
      await expect(table).toBeVisible();
      const targetRow = table
        .locator('tr', { hasText: 'Demo Full-Stack Engineer' })
        .filter({ hasText: d1 })
        .first();
      await expect(targetRow).toBeVisible();

      await targetRow.getByRole('button', { name: 'Approve' }).click();
      await expect(
        page.getByRole('heading', { name: 'Approve Overtime Request' })
      ).toBeVisible();

      const [approveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/overtime/requests/${createdOtId}/approve`) &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Confirm Approval' }).click(),
      ]);

      if (approveRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-OT-03',
          area,
          role: 'demo_pm',
          summary: 'Manager (demo_pm) approves direct report overtime request',
          actual: `POST /api/overtime/requests/${createdOtId}/approve returned HTTP ${approveRes.status()}`,
        });
      }

      await expect(page.getByText('Overtime request approved.')).toBeVisible();

      // Verify in demo_dev's list
      const devCtx = await openRoleContext(browser, 'demo_dev');
      try {
        const verify = await apiRequestJson<{
          items?: Array<{ id: string; status: string }>;
        }>(devCtx.context.request, 'GET', '/api/overtime/requests/my?status=approved&limit=50');
        const approved = (verify.data?.items ?? []).find((r) => r.id === createdOtId);
        if (!approved || approved.status !== 'approved') {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-OT-03',
            area,
            role: 'demo_pm',
            summary: 'Manager (demo_pm) approves direct report overtime request',
            actual: `Expected overtimeRequestId=${createdOtId} status=approved, found ${approved?.status ?? 'missing'}`,
          });
        }
      } finally {
        await devCtx.context.close();
      }

      await recordPass(testInfo, {
        id: 'PW2-OT-03',
        area,
        role: 'demo_pm',
        summary: 'demo_pm (verified managerUserId) approves demo_dev overtime request via UI',
        actual: `overtimeRequestId=${createdOtId}, managerUserId=${devManagerCheck.managerUserId}, workDate=${d1}, status=approved`,
      });
    } finally {
      await context.close();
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
        actual: 'Blocked because PW2-OT-01 did not create an initial overtime request',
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
    if (!otPlan?.ok) {
      await recordBlocked(testInfo, {
        id: 'PW2-OT-05',
        area,
        role: 'demo_dev',
        summary: 'Daily and weekly overtime caps produce exact error messages',
        actual: otPlan?.reason ?? 'No eligible overtime week plan available',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      // 1. Recompute live weekly usage and free dates without editing/deleting any existing non-QA requests
      const [otRes, leaveRes, holidays] = await Promise.all([
        apiRequestJson<{
          items?: Array<{ workDate: string; hours: number | string; status: string }>;
          policy?: {
            dailyMaxHours: number;
            weeklyMaxHours: number;
            maxDaysPast: number;
            maxDaysAhead: number;
          };
        }>(context.request, 'GET', '/api/overtime/requests/my?status=all&limit=100'),
        apiRequestJson<{
          items?: Array<{ startDate: string; endDate: string; status: string }>;
        }>(
          context.request,
          'GET',
          `/api/leave/requests/my?year=${parseInt(otPlan.ktmToday.slice(0, 4), 10)}`
        ),
        getNonOptionalHolidayDates(context.request, parseInt(otPlan.ktmToday.slice(0, 4), 10)),
      ]);

      const policy = otRes.data?.policy ?? {
        dailyMaxHours: otPlan.dailyMaxHours,
        weeklyMaxHours: otPlan.weeklyMaxHours,
        maxDaysPast: otPlan.maxDaysPast,
        maxDaysAhead: otPlan.maxDaysAhead,
      };
      const workingDaysPerWeek = devManagerCheck?.workingDaysPerWeek ?? 5;

      const activeOtDates = new Set<string>();
      let usedWeekCents = 0;
      for (const item of otRes.data?.items ?? []) {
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

      // Condition 4: if insufficient headroom on free days, BLOCKED with observed weekly total
      if (
        remFreeDates.length === 0 ||
        remFreeDates.length * policy.dailyMaxHours <= headroomLeft
      ) {
        await recordBlocked(testInfo, {
          id: 'PW2-OT-05',
          area,
          role: 'demo_dev',
          summary: 'Daily and weekly overtime caps produce exact error messages',
          actual: `Insufficient weekly headroom without modifying existing requests: week=${otPlan.weekStart}..${otPlan.weekEnd}, observedWeeklyTotal=${usedWeekHours}h/${policy.weeklyMaxHours}h, remainingFreeDays=${remFreeDates.length}, dailyMax=${policy.dailyMaxHours}h`,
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
