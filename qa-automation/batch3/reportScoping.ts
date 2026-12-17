import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { HttpResponse, SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { Batch3Fixtures } from './fixtures.js';

// Guard at top of file before any other action.
assertQaDatabaseUrl();

export interface Batch3Context {
  baseUrl: string;
  fixtures: Batch3Fixtures;
  sessions: {
    admin: SessionClient;
    hr: SessionClient;
    pm: SessionClient;
    designer: SessionClient;
  };
}

interface OvertimeReportJson {
  from?: string;
  to?: string;
  totals?: {
    paidHours?: number;
    compensatoryHours?: number;
    totalHours?: number;
    requestCount?: number;
  };
  byEmployee?: Array<{
    employeeProfileId: string;
    displayName: string;
    employeeCode: string;
    requestCount: number;
  }>;
}

interface LeaveReportJson {
  year?: number;
  byLeaveType?: Array<{
    leaveTypeId: string;
    code: string;
    approvedDays: number;
    countsByStatus: {
      pending: number;
      approved: number;
      rejected: number;
      cancelled: number;
    };
  }>;
  byEmployee?: Array<{
    employeeProfileId: string;
    displayName: string;
    employeeCode: string;
  }>;
}

function summarizeReportPresence(
  rows: Array<{ employeeProfileId: string }> | undefined,
  ids: { hr: string; dev: string; designer: string }
) {
  const list = rows ?? [];
  const profileIds = list.map((r) => r.employeeProfileId);
  const set = new Set(profileIds);
  return {
    count: list.length,
    hasHr: set.has(ids.hr),
    hasDev: set.has(ids.dev),
    hasDesigner: set.has(ids.designer),
    profileIds,
  };
}

function responseContainsProfileData(
  res: HttpResponse<any>,
  targetProfileId: string
): boolean {
  if (Array.isArray(res.data?.byEmployee) && res.data.byEmployee.length > 0) {
    return true;
  }
  return res.rawText.includes(targetProfileId);
}

/**
 * Part 3: Step 26 report scoping tests (overtime & leave reports, non-direct-report exclusion,
 * direct-report inclusion, query-filter non-widening, and admin endpoint separation).
 *
 * Cited routes & query schemas:
 * - GET /api/overtime/report (`apps/api/src/routes/reports.ts:188-192`, `overtimeReport:readTeam` at `permissions.ts:183`)
 * - GET /api/admin/overtime/report (`apps/api/src/routes/admin/reports.ts:51-55`, `overtimeReport:read` at `permissions.ts:178`)
 * - Overtime query schema (`parseOvertimeReportQuery` at `apps/api/src/services/reports.ts:211-265`, `employeeProfileId` via `parseOptionalFilters` at `52-84`)
 * - GET /api/leave/report (`apps/api/src/routes/reports.ts:169-173`, `leaveReport:readTeam` at `permissions.ts:182`)
 * - GET /api/admin/leave/report (`apps/api/src/routes/admin/reports.ts:30-34`, `leaveReport:read` at `permissions.ts:177`)
 * - Leave query schema (`parseLeaveReportQuery` at `apps/api/src/services/reports.ts:86-131`, `employeeProfileId` via `parseOptionalFilters` at `52-84`)
 */
export async function runBatch3ReportScopingTests(
  ctx: Batch3Context,
  reporter: PilotReporter
): Promise<void> {
  const suite = 'Step 26 Report Scoping (Part 3)';
  const { profiles, hrOtFixture, hrLeaveFixture, ktmYear } = ctx.fixtures;
  const { admin, hr, pm } = ctx.sessions;

  if (!profiles) {
    for (const id of ['TEST-26-OT-SCOPE', 'TEST-26-LEAVE-SCOPE']) {
      reporter.record({
        id,
        suite,
        status: 'BLOCKED',
        summary: 'Verify Step 26 PM report scoping vs Admin/HR',
        actual: ctx.fixtures.profileLookupError ?? 'Missing demo profiles from /api/employees',
      });
    }
    return;
  }

  const keyIds = {
    hr: profiles.hrProfileId,
    dev: profiles.devProfileId,
    designer: profiles.designerProfileId,
  };

  // Validate expected demo manager relationships non-vacuously before asserting report scoping.
  const hierarchyValid =
    profiles.hrManagerUserId !== profiles.pmUserId &&
    profiles.devManagerUserId === profiles.pmUserId &&
    profiles.designerManagerUserId === profiles.pmUserId;

  if (!hierarchyValid) {
    const detail =
      `Unexpected manager hierarchy in imac_qa: pmUserId=${profiles.pmUserId}, ` +
      `hrManagerUserId=${profiles.hrManagerUserId}, devManagerUserId=${profiles.devManagerUserId}, ` +
      `designerManagerUserId=${profiles.designerManagerUserId}`;
    reporter.record({
      id: 'TEST-26-OT-SCOPE',
      suite,
      status: 'BLOCKED',
      summary: 'Step 26 PM Overtime Report scoping excludes non-report & includes direct reports',
      actual: detail,
    });
    reporter.record({
      id: 'TEST-26-LEAVE-SCOPE',
      suite,
      status: 'BLOCKED',
      summary: 'Step 26 PM Leave Report scoping excludes non-report & includes direct reports',
      actual: detail,
    });
    return;
  }

  // ── 1. TEST-26-OT-SCOPE ────────────────────────────────────────────────────
  {
    const otId = 'TEST-26-OT-SCOPE';
    if (hrOtFixture.status !== 'ready') {
      reporter.record({
        id: otId,
        suite,
        status: 'BLOCKED',
        summary: 'Step 26 PM Overtime Report scoping excludes non-report & includes direct reports',
        actual: `demo_hr OT fixture blocked (mode=${hrOtFixture.mode}): ${hrOtFixture.reason ?? 'unknown'}`,
      });
    } else {
      const [pmOtRes, adminOtRes, hrOtRes, pmFilterRes, pmAdminPathRes] = await Promise.all([
        pm.request<OvertimeReportJson>('GET', '/api/overtime/report'),
        admin.request<OvertimeReportJson>('GET', '/api/admin/overtime/report'),
        hr.request<OvertimeReportJson>('GET', '/api/admin/overtime/report'),
        pm.request<OvertimeReportJson>(
          'GET',
          `/api/overtime/report?employeeProfileId=${encodeURIComponent(keyIds.hr)}`
        ),
        pm.request('GET', '/api/admin/overtime/report'),
      ]);

      const pmSum = summarizeReportPresence(pmOtRes.data?.byEmployee, keyIds);
      const adminSum = summarizeReportPresence(adminOtRes.data?.byEmployee, keyIds);
      const hrSum = summarizeReportPresence(hrOtRes.data?.byEmployee, keyIds);

      const filterOutcome =
        pmFilterRes.status === 200
          ? `HTTP 200 (byEmployee=${pmFilterRes.data?.byEmployee?.length ?? 'missing'}, totals.requestCount=${pmFilterRes.data?.totals?.requestCount ?? 'missing'})`
          : `HTTP ${pmFilterRes.status} (hasProfileData=${responseContainsProfileData(pmFilterRes, keyIds.hr)})`;

      const evidence =
        `Fixture demo_hr OT: mode=${hrOtFixture.mode}, workDate=${hrOtFixture.workDate ?? 'unknown'}, requestId=${hrOtFixture.requestId ?? 'n/a'} | ` +
        `IDs hr=${keyIds.hr}, dev=${keyIds.dev}, designer=${keyIds.designer} | ` +
        `PM /api/overtime/report (HTTP ${pmOtRes.status}): count=${pmSum.count}, hr=${pmSum.hasHr}, dev=${pmSum.hasDev}, designer=${pmSum.hasDesigner}, ids=[${pmSum.profileIds.join(', ')}] | ` +
        `Admin /api/admin/overtime/report (HTTP ${adminOtRes.status}): count=${adminSum.count}, hr=${adminSum.hasHr}, dev=${adminSum.hasDev}, designer=${adminSum.hasDesigner}, ids=[${adminSum.profileIds.join(', ')}] | ` +
        `HR /api/admin/overtime/report (HTTP ${hrOtRes.status}): count=${hrSum.count}, hr=${hrSum.hasHr}, dev=${hrSum.hasDev}, designer=${hrSum.hasDesigner}, ids=[${hrSum.profileIds.join(', ')}] | ` +
        `PM filter ?employeeProfileId=<hr>: ${filterOutcome} | ` +
        `PM /api/admin/overtime/report: HTTP ${pmAdminPathRes.status}`;

      const failures: string[] = [];
      if (pmOtRes.status !== 200) failures.push(`PM /api/overtime/report expected 200, got ${pmOtRes.status}`);
      if (adminOtRes.status !== 200) failures.push(`Admin /api/admin/overtime/report expected 200, got ${adminOtRes.status}`);
      if (hrOtRes.status !== 200) failures.push(`HR /api/admin/overtime/report expected 200, got ${hrOtRes.status}`);

      if (pmSum.hasHr) failures.push('PM overtime report leaked non-report demo_hr');
      if (!adminSum.hasHr) failures.push('Admin overtime report missing non-report demo_hr');
      if (!hrSum.hasHr) failures.push('HR overtime report missing non-report demo_hr');

      // Filter check (services/reports.ts:211-265 accepts employeeProfileId):
      // Allow EITHER 200 empty byEmployee & requestCount=0 OR clean 403/404 without body data.
      const filterValid200 =
        pmFilterRes.status === 200 &&
        Array.isArray(pmFilterRes.data?.byEmployee) &&
        pmFilterRes.data.byEmployee.length === 0 &&
        pmFilterRes.data?.totals?.requestCount === 0;
      const filterValidDenied =
        (pmFilterRes.status === 403 || pmFilterRes.status === 404) &&
        !responseContainsProfileData(pmFilterRes, keyIds.hr);

      if (!filterValid200 && !filterValidDenied) {
        failures.push(`PM ?employeeProfileId=<hr> returned disallowed response: ${filterOutcome}`);
      }
      if (pmAdminPathRes.status !== 403) {
        failures.push(`PM GET /api/admin/overtime/report expected 403, got ${pmAdminPathRes.status}`);
      }

      if (failures.length > 0) {
        reporter.record({
          id: otId,
          suite,
          status: 'FAIL',
          summary: 'Step 26 PM Overtime Report scoping excludes non-report & includes direct reports',
          actual: `Failures: ${failures.join('; ')} || ${evidence}`,
        });
      } else if (!pmSum.hasDev || !pmSum.hasDesigner) {
        reporter.record({
          id: otId,
          suite,
          status: 'BLOCKED',
          summary: 'Step 26 PM Overtime Report scoping excludes non-report & includes direct reports',
          actual:
            `Non-vacuous direct-report baseline missing in default window (pmHasDev=${pmSum.hasDev}, pmHasDesigner=${pmSum.hasDesigner}); ` +
            `demo_hr exclusion & Admin/HR inclusion succeeded, marking BLOCKED instead of partial PASS. || ${evidence}`,
        });
      } else {
        reporter.record({
          id: otId,
          suite,
          status: 'PASS',
          summary: 'Step 26 PM Overtime Report excludes non-report demo_hr while keeping direct reports; Admin/HR see all',
          actual: evidence,
        });
      }
    }
  }

  // ── 2. TEST-26-LEAVE-SCOPE ─────────────────────────────────────────────────
  {
    const leaveId = 'TEST-26-LEAVE-SCOPE';
    if (hrLeaveFixture.status !== 'ready') {
      reporter.record({
        id: leaveId,
        suite,
        status: 'BLOCKED',
        summary: `Step 26 PM Leave Report scoping (${ktmYear}) excludes non-reports & includes direct reports`,
        actual: `demo_hr leave fixture blocked (mode=${hrLeaveFixture.mode}): ${hrLeaveFixture.reason ?? 'unknown'}`,
      });
    } else {
      const [pmLeaveRes, adminLeaveRes, hrLeaveRes, pmFilterRes, pmAdminPathRes] = await Promise.all([
        pm.request<LeaveReportJson>('GET', `/api/leave/report?year=${ktmYear}`),
        admin.request<LeaveReportJson>('GET', `/api/admin/leave/report?year=${ktmYear}`),
        hr.request<LeaveReportJson>('GET', `/api/admin/leave/report?year=${ktmYear}`),
        pm.request<LeaveReportJson>(
          'GET',
          `/api/leave/report?year=${ktmYear}&employeeProfileId=${encodeURIComponent(keyIds.hr)}`
        ),
        pm.request('GET', `/api/admin/leave/report?year=${ktmYear}`),
      ]);

      const pmSum = summarizeReportPresence(pmLeaveRes.data?.byEmployee, keyIds);
      const adminSum = summarizeReportPresence(adminLeaveRes.data?.byEmployee, keyIds);
      const hrSum = summarizeReportPresence(hrLeaveRes.data?.byEmployee, keyIds);

      const nonZeroLeaveTypes = (pmFilterRes.data?.byLeaveType ?? []).filter(
        (lt) =>
          lt.approvedDays > 0 ||
          lt.countsByStatus.pending > 0 ||
          lt.countsByStatus.approved > 0 ||
          lt.countsByStatus.rejected > 0 ||
          lt.countsByStatus.cancelled > 0
      );

      const filterOutcome =
        pmFilterRes.status === 200
          ? `HTTP 200 (byEmployee=${pmFilterRes.data?.byEmployee?.length ?? 'missing'}, nonZeroLeaveTypes=${nonZeroLeaveTypes.length})`
          : `HTTP ${pmFilterRes.status} (hasProfileData=${responseContainsProfileData(pmFilterRes, keyIds.hr)})`;

      const evidence =
        `Fixture demo_hr leave: mode=${hrLeaveFixture.mode}, year=${ktmYear}` +
        (hrLeaveFixture.startDate ? `, startDate=${hrLeaveFixture.startDate}` : '') +
        ` | IDs hr=${keyIds.hr}, dev=${keyIds.dev}, designer=${keyIds.designer} | ` +
        `PM /api/leave/report (HTTP ${pmLeaveRes.status}): count=${pmSum.count}, hr=${pmSum.hasHr}, dev=${pmSum.hasDev}, designer=${pmSum.hasDesigner}, ids=[${pmSum.profileIds.join(', ')}] | ` +
        `Admin /api/admin/leave/report (HTTP ${adminLeaveRes.status}): count=${adminSum.count}, hr=${adminSum.hasHr}, dev=${adminSum.hasDev}, designer=${adminSum.hasDesigner}, ids=[${adminSum.profileIds.join(', ')}] | ` +
        `HR /api/admin/leave/report (HTTP ${hrLeaveRes.status}): count=${hrSum.count}, hr=${hrSum.hasHr}, dev=${hrSum.hasDev}, designer=${hrSum.hasDesigner}, ids=[${hrSum.profileIds.join(', ')}] | ` +
        `PM filter ?employeeProfileId=<hr>: ${filterOutcome} | ` +
        `PM /api/admin/leave/report: HTTP ${pmAdminPathRes.status}`;

      const failures: string[] = [];
      if (pmLeaveRes.status !== 200) failures.push(`PM /api/leave/report expected 200, got ${pmLeaveRes.status}`);
      if (adminLeaveRes.status !== 200) failures.push(`Admin /api/admin/leave/report expected 200, got ${adminLeaveRes.status}`);
      if (hrLeaveRes.status !== 200) failures.push(`HR /api/admin/leave/report expected 200, got ${hrLeaveRes.status}`);

      if (pmSum.hasHr) failures.push('PM leave report leaked non-report demo_hr');
      if (!adminSum.hasHr) failures.push('Admin leave report missing non-report demo_hr');
      if (!hrSum.hasHr) failures.push('HR leave report missing non-report demo_hr');

      const filterValid200 =
        pmFilterRes.status === 200 &&
        Array.isArray(pmFilterRes.data?.byEmployee) &&
        pmFilterRes.data.byEmployee.length === 0 &&
        nonZeroLeaveTypes.length === 0;
      const filterValidDenied =
        (pmFilterRes.status === 403 || pmFilterRes.status === 404) &&
        !responseContainsProfileData(pmFilterRes, keyIds.hr);

      if (!filterValid200 && !filterValidDenied) {
        failures.push(`PM ?employeeProfileId=<hr> returned disallowed response: ${filterOutcome}`);
      }
      if (pmAdminPathRes.status !== 403) {
        failures.push(`PM GET /api/admin/leave/report expected 403, got ${pmAdminPathRes.status}`);
      }

      if (failures.length > 0) {
        reporter.record({
          id: leaveId,
          suite,
          status: 'FAIL',
          summary: `Step 26 PM Leave Report scoping (${ktmYear}) excludes non-reports & includes direct reports`,
          actual: `Failures: ${failures.join('; ')} || ${evidence}`,
        });
      } else if (!pmSum.hasDev || !pmSum.hasDesigner || !adminSum.hasDev || !adminSum.hasDesigner) {
        reporter.record({
          id: leaveId,
          suite,
          status: 'BLOCKED',
          summary: `Step 26 PM Leave Report scoping (${ktmYear}) excludes non-reports & includes direct reports`,
          actual: `Missing expected direct-report rows (pmHasDev=${pmSum.hasDev}, pmHasDesigner=${pmSum.hasDesigner}). || ${evidence}`,
        });
      } else {
        reporter.record({
          id: leaveId,
          suite,
          status: 'PASS',
          summary: `Step 26 PM Leave Report (${ktmYear}) excludes non-report demo_hr while keeping direct reports; Admin/HR see all`,
          actual: evidence,
        });
      }
    }
  }
}
