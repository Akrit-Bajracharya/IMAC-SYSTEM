import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test } from '@playwright/test';
import {
  failWithScreenshot,
  findRowAcrossTablePages,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import {
  apiRequestJson,
  prepareLeaveFixtureContext,
  WEB_BASE_URL,
  type LeaveSetupContext,
} from './tier2-fixtures.js';

assertQaDatabaseUrl();

const DUMMY_RUN_TAG = `T2-${Date.now().toString(36)}`;

test.describe('Tier 2 Leave Workflows', () => {
  let setup: LeaveSetupContext | null = null;
  let rangeRequestId = '';
  let rangeRequestDays = 0;
  let cancelRequestId = '';

  test('PW2-LV-02: Employee (demo_dev) submits a multi-day leave request and sees Pending in My Leave', async ({
    browser,
  }, testInfo) => {
    const area = 'Leave';
    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      setup = await prepareLeaveFixtureContext(context.request);
      if (!setup.ok) {
        await recordBlocked(testInfo, {
          id: 'PW2-LV-02',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits leave request with date range and sees Pending in My Leave',
          actual: setup.reason ?? 'Leave fixture preparation failed',
        });
        return;
      }

      await page.goto('/employee/leave');
      await waitForAuthHydration(page);
      await expect(page.getByRole('heading', { level: 1, name: 'My Leave' })).toBeVisible();

      const typeSelect = page.locator('#leave-type-select');
      await expect(typeSelect).toBeVisible();
      await typeSelect.selectOption(setup.leaveTypeId);

      const startInput = page.locator('#leave-start-date');
      const endInput = page.locator('#leave-end-date');
      await startInput.fill(setup.rangeStart);
      await endInput.fill(setup.rangeEnd);
      await expect(startInput).toHaveValue(setup.rangeStart);
      await expect(endInput).toHaveValue(setup.rangeEnd);
      await expect(page.getByText('Estimated working days: 2')).toBeVisible();

      const reasonText = `QA FIXTURES: Tier 2 leave range ${DUMMY_RUN_TAG}`;
      const reasonInput = page.locator('#leave-reason');
      await reasonInput.fill(reasonText);
      await expect(reasonInput).toHaveValue(reasonText);

      const submitBtn = page.getByRole('button', { name: 'Submit Request' });
      await expect(submitBtn).toBeEnabled();

      const [createRes, myRefetchRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/leave/requests`) &&
            !res.url().includes('/approvals') &&
            res.request().method() === 'POST'
        ),
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/leave/requests/my`) &&
            res.request().method() === 'GET'
        ),
        submitBtn.click(),
      ]);

      const createBody = (await createRes.json().catch(() => null)) as {
        request?: { id?: string; days?: number | string; status?: string };
        message?: string;
      } | null;

      if (createRes.status() !== 201 || !createBody?.request?.id) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-02',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits leave request with date range and sees Pending in My Leave',
          actual: `POST /api/leave/requests expected 201, got ${createRes.status()}: ${JSON.stringify(createBody)}`,
        });
      }

      rangeRequestId = createBody!.request!.id!;
      rangeRequestDays = Number(createBody!.request!.days);

      const refetchBody = (await myRefetchRes.json().catch(() => null)) as {
        items?: Array<{ id: string; status: string; days: number | string }>;
      } | null;
      const refetchedItem = (refetchBody?.items ?? []).find((r) => r.id === rangeRequestId);
      if (myRefetchRes.status() !== 200 || !refetchedItem || refetchedItem.status !== 'pending') {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-02',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits leave request with date range and sees Pending in My Leave',
          actual: `Refetch GET /api/leave/requests/my status=${myRefetchRes.status()}, missing or non-pending id=${rangeRequestId}`,
        });
      }

      await expect(page.getByText('Leave request submitted successfully.')).toBeVisible();
      const myTable = page.getByTestId('my-leave-table');
      const foundOnPage = await findRowAcrossTablePages(myTable, {
        primaryText: setup.rangeStart,
        secondaryText: setup.rangeEnd,
        statusText: 'Pending',
      });
      if (!foundOnPage) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-02',
          area,
          role: 'demo_dev',
          summary: 'demo_dev submits leave request with date range and sees Pending in My Leave',
          actual: `Leave request ${rangeRequestId} (${setup.rangeStart}..${setup.rangeEnd}, Pending) not found on any page of my-leave-table`,
        });
      }

      const balanceModeNote = setup.usedUnallocatedFallback
        ? 'preventNegativeBalance=false fallback (no real balance>=3d)'
        : `realBalance(remaining=${setup.initialRemaining})`;

      await recordPass(testInfo, {
        id: 'PW2-LV-02',
        area,
        role: 'demo_dev',
        summary: 'demo_dev submits multi-day leave request and sees Pending in My Leave',
        actual: `leaveRequestId=${rangeRequestId}, year=${setup.year}, type=${setup.leaveTypeCode}, balanceMode=${balanceModeNote}, range=${setup.rangeStart}..${setup.rangeEnd}, days=${rangeRequestDays}, status=pending, myLeavePage=${foundOnPage!.pageNumber}`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-LV-03: System Admin approves leave request and status + balance update', async ({
    browser,
  }, testInfo) => {
    const area = 'Leave';
    if (!setup?.ok || !rangeRequestId) {
      await recordBlocked(testInfo, {
        id: 'PW2-LV-03',
        area,
        role: 'demo_admin, demo_dev',
        summary: 'System admin approves leave request and status/balance update',
        actual: 'Blocked because PW2-LV-02 did not create a pending leave request',
      });
      return;
    }

    const devCtx = await openRoleContext(browser, 'demo_dev');
    const adminCtx = await openRoleContext(browser, 'demo_admin');
    try {
      const requestYear = parseInt(setup.rangeStart.slice(0, 4), 10);
      // Condition 1 & 5: capture used/remaining for the request's year immediately before approval
      const preBalRes = await apiRequestJson<{
        items?: Array<{ leaveTypeId: string; used: number | string; remaining: number | string }>;
      }>(devCtx.context.request, 'GET', `/api/leave/balances/my?year=${requestYear}`);
      if (preBalRes.status !== 200) {
        await recordBlocked(testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `Could not read pre-approval balance for ${setup.leaveTypeCode} year=${requestYear}: HTTP ${preBalRes.status}`,
        });
        return;
      }
      const preBal = (preBalRes.data?.items ?? []).find((b) => b.leaveTypeId === setup!.leaveTypeId);
      const preBalanceRowExisted = Boolean(preBal);
      if (!preBal && setup.preventNegativeBalance) {
        await recordBlocked(testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `No pre-approval LeaveBalance row for ${setup.leaveTypeCode} year=${requestYear} (preventNegativeBalance=true)`,
        });
        return;
      }
      const beforeUsed = preBal ? Number(preBal.used) : 0;
      const beforeRemaining = preBal ? Number(preBal.remaining) : 0;

      const [approvalsLoadRes] = await Promise.all([
        adminCtx.page.waitForResponse(
          (res) =>
            res.url().includes('/api/leave/requests/approvals') &&
            res.request().method() === 'GET'
        ),
        adminCtx.page.goto('/admin/leave-approvals'),
      ]);
      await waitForAuthHydration(adminCtx.page);
      expect(approvalsLoadRes.status()).toBe(200);
      await expect(
        adminCtx.page.getByRole('heading', { level: 1, name: 'Leave Approvals' })
      ).toBeVisible();

      const approvalsTable = adminCtx.page.getByTestId('leave-approvals-table');
      const approvalsFound = await findRowAcrossTablePages(approvalsTable, {
        primaryText: setup.rangeStart,
        secondaryText: setup.rangeEnd,
        statusText: 'Pending',
      });
      if (!approvalsFound) {
        return await failWithScreenshot(adminCtx.page, testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `Pending request ${rangeRequestId} (${setup.rangeStart}..${setup.rangeEnd}) not found on any page of leave-approvals-table`,
        });
      }

      await approvalsFound.row.getByRole('button', { name: 'Approve' }).click();
      await expect(
        adminCtx.page.getByRole('heading', { name: 'Approve Leave Request' })
      ).toBeVisible();

      const [approveRes] = await Promise.all([
        adminCtx.page.waitForResponse(
          (res) =>
            res.url().includes(`/api/leave/requests/${rangeRequestId}/approve`) &&
            res.request().method() === 'POST'
        ),
        adminCtx.page.getByRole('button', { name: 'Confirm Approval' }).click(),
      ]);

      if (approveRes.status() !== 200) {
        await failWithScreenshot(adminCtx.page, testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `POST /api/leave/requests/${rangeRequestId}/approve returned HTTP ${approveRes.status()}`,
        });
      }

      await expect(adminCtx.page.getByText('Leave request approved.')).toBeVisible();

      // Verify in demo_dev UI & API (paging through my-leave-table)
      const [devLeaveLoadRes] = await Promise.all([
        devCtx.page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/leave/requests/my`) &&
            res.request().method() === 'GET'
        ),
        devCtx.page.goto('/employee/leave'),
      ]);
      await waitForAuthHydration(devCtx.page);
      expect(devLeaveLoadRes.status()).toBe(200);
      const devFound = await findRowAcrossTablePages(devCtx.page.getByTestId('my-leave-table'), {
        primaryText: setup.rangeStart,
        secondaryText: setup.rangeEnd,
        statusText: 'Approved',
      });
      if (!devFound) {
        return await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `Approved request ${rangeRequestId} (${setup.rangeStart}..${setup.rangeEnd}) not found on any page of my-leave-table`,
        });
      }

      const postBalRes = await apiRequestJson<{
        items?: Array<{ leaveTypeId: string; used: number | string; remaining: number | string }>;
      }>(devCtx.context.request, 'GET', `/api/leave/balances/my?year=${requestYear}`);
      const postBal = (postBalRes.data?.items ?? []).find((b) => b.leaveTypeId === setup!.leaveTypeId);
      if (postBalRes.status !== 200 || !postBal) {
        return await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `Expected LeaveBalance row for ${setup.leaveTypeCode} year=${requestYear} after approval, got HTTP ${postBalRes.status} row=${Boolean(postBal)}`,
        });
      }
      const afterUsed = Number(postBal.used);
      const afterRemaining = Number(postBal.remaining);

      const deltaUsed = Math.round((afterUsed - beforeUsed) * 100);
      const deltaRemaining = Math.round((beforeRemaining - afterRemaining) * 100);
      const expectedCents = Math.round(rangeRequestDays * 100);

      if (deltaUsed !== expectedCents || deltaRemaining !== expectedCents) {
        await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-03',
          area,
          role: 'demo_admin, demo_dev',
          summary: 'System admin approves leave request and status/balance update',
          actual: `Balance mismatch for ${setup.leaveTypeCode} year=${requestYear} days=${rangeRequestDays}: used ${beforeUsed}->${afterUsed}, remaining ${beforeRemaining}->${afterRemaining}`,
        });
      }

      const balFallbackNote = setup.usedUnallocatedFallback
        ? 'preventNegativeBalance=false fallback (no real balance>=3d)'
        : 'realBalance';

      await recordPass(testInfo, {
        id: 'PW2-LV-03',
        area,
        role: 'demo_admin, demo_dev',
        summary: 'System admin approves leave request; status becomes Approved and balance updates by exact days',
        actual: `leaveRequestId=${rangeRequestId}, leaveType=${setup.leaveTypeCode}, year=${requestYear}, preBalanceRowExisted=${preBalanceRowExisted}, balanceMode=${balFallbackNote}, days=${rangeRequestDays}, used=${beforeUsed}->${afterUsed}, remaining=${beforeRemaining}->${afterRemaining}, approvalsPage=${approvalsFound.pageNumber}, myLeavePage=${devFound.pageNumber}`,
      });
    } finally {
      await devCtx.context.close();
      await adminCtx.context.close();
    }
  });

  test('PW2-LV-04: HR and PM are refused direct approve API on a live pending leave request', async ({
    browser,
  }, testInfo) => {
    const area = 'Leave';
    if (!setup?.ok) {
      await recordBlocked(testInfo, {
        id: 'PW2-LV-04',
        area,
        role: 'demo_dev, demo_hr, demo_pm',
        summary: 'HR and PM direct approve API call on live pending request is refused (403)',
        actual: setup?.reason ?? 'Leave fixture unavailable',
      });
      return;
    }

    const devCtx = await openRoleContext(browser, 'demo_dev');
    const hrCtx = await openRoleContext(browser, 'demo_hr');
    const pmCtx = await openRoleContext(browser, 'demo_pm');
    try {
      await devCtx.page.goto('/employee/leave');
      await waitForAuthHydration(devCtx.page);

      await devCtx.page.locator('#leave-type-select').selectOption(setup.leaveTypeId);
      await devCtx.page.locator('#leave-start-date').fill(setup.cancelSingleDate);
      await devCtx.page.locator('#leave-end-date').fill(setup.cancelSingleDate);
      await expect(devCtx.page.getByText('Estimated working days: 1')).toBeVisible();

      const cancelReasonText = `QA FIXTURES: Tier 2 cancelable leave ${DUMMY_RUN_TAG}`;
      const cancelReasonInput = devCtx.page.locator('#leave-reason');
      await cancelReasonInput.fill(cancelReasonText);
      await expect(cancelReasonInput).toHaveValue(cancelReasonText);

      const cancelSubmitBtn = devCtx.page.getByRole('button', { name: 'Submit Request' });
      await expect(cancelSubmitBtn).toBeEnabled();

      const [createRes] = await Promise.all([
        devCtx.page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/leave/requests`) &&
            !res.url().includes('/approvals') &&
            res.request().method() === 'POST'
        ),
        cancelSubmitBtn.click(),
      ]);

      const createBody = (await createRes.json().catch(() => null)) as {
        request?: { id?: string };
      } | null;
      if (createRes.status() !== 201 || !createBody?.request?.id) {
        await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-04',
          area,
          role: 'demo_dev, demo_hr, demo_pm',
          summary: 'HR and PM direct approve API call on live pending request is refused (403)',
          actual: `Failed creating pending leave request for cancel test: HTTP ${createRes.status()}`,
        });
      }
      cancelRequestId = createBody!.request!.id!;

      const hrApprove = await apiRequestJson(
        hrCtx.context.request,
        'POST',
        `/api/leave/requests/${cancelRequestId}/approve`,
        {}
      );
      const pmApprove = await apiRequestJson(
        pmCtx.context.request,
        'POST',
        `/api/leave/requests/${cancelRequestId}/approve`,
        {}
      );

      if (hrApprove.status !== 403 || pmApprove.status !== 403) {
        await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-04',
          area,
          role: 'demo_dev, demo_hr, demo_pm',
          summary: 'HR and PM direct approve API call on live pending request is refused (403)',
          actual: `Expected 403 for HR and PM on approve ${cancelRequestId}, got HR=${hrApprove.status}, PM=${pmApprove.status}`,
        });
      }

      const verifyRes = await apiRequestJson<{
        items?: Array<{ id: string; status: string }>;
      }>(devCtx.context.request, 'GET', `/api/leave/requests/my?year=${setup.year}`);
      const stillPending = (verifyRes.data?.items ?? []).find((r) => r.id === cancelRequestId);
      if (stillPending?.status !== 'pending') {
        await failWithScreenshot(devCtx.page, testInfo, {
          id: 'PW2-LV-04',
          area,
          role: 'demo_dev, demo_hr, demo_pm',
          summary: 'HR and PM direct approve API call on live pending request is refused (403)',
          actual: `Expected status=pending after 403s, got ${stillPending?.status ?? 'missing'}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-LV-04',
        area,
        role: 'demo_dev, demo_hr, demo_pm',
        summary: 'HR and PM direct approve API calls on pending leave request are refused with 403',
        actual: `leaveRequestId=${cancelRequestId} (${setup.cancelSingleDate}) | HR POST approve=${hrApprove.status} | PM POST approve=${pmApprove.status} | status=pending`,
      });
    } finally {
      await devCtx.context.close();
      await hrCtx.context.close();
      await pmCtx.context.close();
    }
  });

  test('PW2-LV-05: Employee cancels pending leave request via UI and status becomes Cancelled', async ({
    browser,
  }, testInfo) => {
    const area = 'Leave';
    if (!setup?.ok || !cancelRequestId) {
      await recordBlocked(testInfo, {
        id: 'PW2-LV-05',
        area,
        role: 'demo_dev',
        summary: 'Employee cancels pending leave request via UI',
        actual: 'Blocked because PW2-LV-04 did not create a pending request to cancel',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_dev');
    try {
      const [myLoadRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().startsWith(`${WEB_BASE_URL}/api/leave/requests/my`) &&
            res.request().method() === 'GET'
        ),
        page.goto('/employee/leave'),
      ]);
      await waitForAuthHydration(page);
      expect(myLoadRes.status()).toBe(200);

      const foundPending = await findRowAcrossTablePages(page.getByTestId('my-leave-table'), {
        primaryText: setup.cancelSingleDate,
        statusText: 'Pending',
      });
      if (!foundPending) {
        return await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-05',
          area,
          role: 'demo_dev',
          summary: 'Employee cancels pending leave request via UI',
          actual: `Pending request ${cancelRequestId} (${setup.cancelSingleDate}) not found on any page of my-leave-table`,
        });
      }

      await foundPending.row.getByRole('button', { name: 'Cancel Request' }).click();
      await expect(
        page.getByRole('heading', { name: 'Cancel Leave Request' })
      ).toBeVisible();

      const [cancelRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/leave/requests/${cancelRequestId}/cancel`) &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Cancel Request' }).last().click(),
      ]);

      if (cancelRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-05',
          area,
          role: 'demo_dev',
          summary: 'Employee cancels pending leave request via UI',
          actual: `POST /api/leave/requests/${cancelRequestId}/cancel returned HTTP ${cancelRes.status()}`,
        });
      }

      await expect(page.getByText('Leave request cancelled.')).toBeVisible();

      const verifyRes = await apiRequestJson<{
        items?: Array<{ id: string; status: string }>;
      }>(context.request, 'GET', `/api/leave/requests/my?year=${setup.year}`);
      const updated = (verifyRes.data?.items ?? []).find((r) => r.id === cancelRequestId);
      if (updated?.status !== 'cancelled') {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-LV-05',
          area,
          role: 'demo_dev',
          summary: 'Employee cancels pending leave request via UI',
          actual: `Expected cancelled in API, got ${updated?.status ?? 'missing'}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-LV-05',
        area,
        role: 'demo_dev',
        summary: 'demo_dev cancels pending leave request via UI and API confirms status=cancelled',
        actual: `leaveRequestId=${cancelRequestId}, date=${setup.cancelSingleDate}, status=cancelled, myLeavePage=${foundPending.pageNumber}`,
      });
    } finally {
      await context.close();
    }
  });
});
