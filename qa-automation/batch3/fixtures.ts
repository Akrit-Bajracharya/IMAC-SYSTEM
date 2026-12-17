import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { addDaysYmd, getKathmanduTodayStr, type SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';

// Guard at top of file before any other action.
assertQaDatabaseUrl();

export interface Batch3Profiles {
  pmUserId: string;
  hrUserId: string;
  hrProfileId: string;
  hrManagerUserId: string | null;
  devUserId: string;
  devProfileId: string;
  devManagerUserId: string | null;
  designerUserId: string;
  designerProfileId: string;
  designerManagerUserId: string | null;
}

export interface Batch3HrOtFixture {
  status: 'ready' | 'blocked';
  mode: 'reused' | 'approved_existing_pending' | 'created_and_approved' | 'blocked';
  requestId?: string;
  workDate?: string;
  reason?: string;
}

export interface Batch3HrLeaveFixture {
  status: 'ready' | 'blocked';
  mode: 'reused_in_report' | 'created_and_approved' | 'blocked';
  year: number;
  requestId?: string;
  startDate?: string;
  reason?: string;
}

export interface Batch3TimeLogFixture {
  status: 'ready' | 'blocked';
  projectId?: string;
  taskId?: string;
  workDate?: string;
  reason?: string;
}

export interface Batch3Fixtures {
  ktmToday: string;
  ktmYear: number;
  defaultOtFrom: string;
  profiles: Batch3Profiles | null;
  profileLookupError?: string;
  hrOtFixture: Batch3HrOtFixture;
  hrLeaveFixture: Batch3HrLeaveFixture;
  timeLogFixture?: Batch3TimeLogFixture;
}

interface DirectoryEmployee {
  id: string;
  profileId?: string;
  username: string;
  displayName: string;
  managerUserId?: string | null;
}

function isMonToFriYmd(ymd: string): boolean {
  const [y, m, d] = ymd.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

async function resolveDirectoryProfiles(admin: SessionClient): Promise<{
  profiles: Batch3Profiles | null;
  error?: string;
}> {
  // Real endpoint: GET /api/employees (apps/api/src/routes/employees.ts:18-99)
  const res = await admin.request<DirectoryEmployee[]>('GET', '/api/employees');
  if (res.status !== 200 || !Array.isArray(res.data)) {
    return {
      profiles: null,
      error: `GET /api/employees returned HTTP ${res.status}: ${res.rawText}`,
    };
  }

  const byUser = new Map<string, DirectoryEmployee>();
  for (const row of res.data) {
    byUser.set(row.username, row);
  }

  const pm = byUser.get('demo_pm');
  const hr = byUser.get('demo_hr');
  const dev = byUser.get('demo_dev');
  const designer = byUser.get('demo_designer');

  if (!pm || !hr?.profileId || !dev?.profileId || !designer?.profileId) {
    return {
      profiles: null,
      error: `Missing required demo directory profiles (pm=${Boolean(pm)}, hrProfile=${hr?.profileId}, devProfile=${dev?.profileId}, designerProfile=${designer?.profileId})`,
    };
  }

  return {
    profiles: {
      pmUserId: pm.id,
      hrUserId: hr.id,
      hrProfileId: hr.profileId,
      hrManagerUserId: hr.managerUserId ?? null,
      devUserId: dev.id,
      devProfileId: dev.profileId,
      devManagerUserId: dev.managerUserId ?? null,
      designerUserId: designer.id,
      designerProfileId: designer.profileId,
      designerManagerUserId: designer.managerUserId ?? null,
    },
  };
}

/**
 * Ensures demo_hr (non-direct-report of demo_pm) has at least one APPROVED overtime request
 * inside the default 30-day report window [ktmToday - 29, ktmToday] via API calls only.
 */
async function ensureDemoHrApprovedOvertime(
  admin: SessionClient,
  hr: SessionClient,
  hrProfileId: string,
  ktmToday: string,
  defaultOtFrom: string
): Promise<Batch3HrOtFixture> {
  // 1. Check whether demo_hr already appears in default admin overtime report.
  const adminReportRes = await admin.request<{
    from?: string;
    to?: string;
    byEmployee?: Array<{ employeeProfileId: string; requestCount: number }>;
  }>('GET', '/api/admin/overtime/report');

  if (adminReportRes.status !== 200) {
    return {
      status: 'blocked',
      mode: 'blocked',
      reason: `GET /api/admin/overtime/report failed during fixture check: HTTP ${adminReportRes.status} ${adminReportRes.rawText}`,
    };
  }

  const reportFrom = adminReportRes.data?.from ?? defaultOtFrom;
  const reportTo = adminReportRes.data?.to ?? ktmToday;

  // Fetch demo_hr's own overtime requests (GET /api/overtime/requests/my, overtime.ts:173-253)
  const myOtRes = await hr.request<{
    hasProfile?: boolean;
    items?: Array<{
      id: string;
      workDate: string;
      status: string;
    }>;
  }>('GET', '/api/overtime/requests/my?limit=50');

  if (myOtRes.status !== 200 || !Array.isArray(myOtRes.data?.items)) {
    return {
      status: 'blocked',
      mode: 'blocked',
      reason: `GET /api/overtime/requests/my failed for demo_hr: HTTP ${myOtRes.status} ${myOtRes.rawText}`,
    };
  }

  const existingInReport = (adminReportRes.data?.byEmployee ?? []).find(
    (e) => e.employeeProfileId === hrProfileId
  );
  if (existingInReport && existingInReport.requestCount > 0) {
    const matchedApproved = myOtRes.data.items.find(
      (r) =>
        r.status === 'approved' &&
        r.workDate >= reportFrom &&
        r.workDate <= reportTo
    );
    return {
      status: 'ready',
      mode: 'reused',
      requestId: matchedApproved?.id,
      workDate: matchedApproved?.workDate ?? `${reportFrom}..${reportTo}`,
    };
  }

  // 2. If demo_hr already has a pending request inside [reportFrom, reportTo], approve it via demo_admin.
  const pendingInWindow = myOtRes.data.items.find(
    (r) =>
      r.status === 'pending' &&
      r.workDate >= reportFrom &&
      r.workDate <= reportTo
  );
  if (pendingInWindow) {
    const appRes = await admin.request('POST', `/api/overtime/requests/${pendingInWindow.id}/approve`, {
      decisionNote: 'QA FIXTURES Step 26 non-report overtime approval',
    });
    if (appRes.status === 200) {
      return {
        status: 'ready',
        mode: 'approved_existing_pending',
        requestId: pendingInWindow.id,
        workDate: pendingInWindow.workDate,
      };
    }
  }

  // 3. Read policy & demo_hr approved leave dates so we pick a valid candidate date inside both
  //    the submission window (overtime.ts:267) and the default 30-day report window (reports.ts:161-170).
  const policyRes = await hr.request<{
    policy?: { maxDaysPast: number; maxDaysAhead: number; dailyMaxHours: number };
  }>('GET', '/api/overtime/policy');

  if (policyRes.status !== 200 || !policyRes.data?.policy) {
    return {
      status: 'blocked',
      mode: 'blocked',
      reason: `GET /api/overtime/policy failed: HTTP ${policyRes.status} ${policyRes.rawText}`,
    };
  }

  const minAllowedDate = addDaysYmd(ktmToday, -policyRes.data.policy.maxDaysPast);
  const effectiveMinDate = minAllowedDate > reportFrom ? minAllowedDate : reportFrom;

  const occupiedOtDates = new Set(
    myOtRes.data.items
      .filter((r) => r.status === 'pending' || r.status === 'approved')
      .map((r) => r.workDate)
  );

  // Also avoid approved leave dates (POST /api/overtime/requests returns 409 overtime_on_approved_leave)
  const myLeaveRes = await hr.request<{
    items?: Array<{ status: string; startDate: string; endDate: string }>;
  }>('GET', '/api/leave/requests/my?limit=50');
  const approvedLeaveRanges = (myLeaveRes.data?.items ?? []).filter(
    (l) => l.status === 'approved'
  );

  const candidates: string[] = [];
  for (let offset = 0; offset <= 29 && candidates.length < 5; offset += 1) {
    const candidate = addDaysYmd(ktmToday, -offset);
    if (candidate < effectiveMinDate || candidate > reportTo) continue;
    if (occupiedOtDates.has(candidate)) continue;
    const onApprovedLeave = approvedLeaveRanges.some(
      (l) => candidate >= l.startDate && candidate <= l.endDate
    );
    if (onApprovedLeave) continue;
    candidates.push(candidate);
  }

  if (candidates.length === 0) {
    return {
      status: 'blocked',
      mode: 'blocked',
      reason: `No free candidate date found for demo_hr between ${effectiveMinDate} and ${reportTo}`,
    };
  }

  const errors: string[] = [];
  for (const workDate of candidates) {
    const createRes = await hr.request<{ request?: { id: string } }>(
      'POST',
      '/api/overtime/requests',
      {
        workDate,
        hours: 1,
        compensation: 'paid',
        reason: 'QA FIXTURES Step 26 non-report overtime scoping',
      }
    );

    if (createRes.status !== 201 || !createRes.data?.request?.id) {
      errors.push(`${workDate}: create HTTP ${createRes.status} (${createRes.rawText})`);
      continue;
    }

    const requestId = createRes.data.request.id;
    const approveRes = await admin.request(
      'POST',
      `/api/overtime/requests/${requestId}/approve`,
      {
        decisionNote: 'QA FIXTURES Step 26 non-report overtime approval',
      }
    );

    if (approveRes.status !== 200) {
      errors.push(`${workDate}: approve HTTP ${approveRes.status} (${approveRes.rawText})`);
      continue;
    }

    return {
      status: 'ready',
      mode: 'created_and_approved',
      requestId,
      workDate,
    };
  }

  return {
    status: 'blocked',
    mode: 'blocked',
    reason: `All candidate OT dates failed for demo_hr: ${errors.join(' | ')}`,
  };
}

/**
 * Ensures demo_hr appears in GET /api/admin/leave/report?year=<ktmYear>.
 * Only creates+approves a leave row if hrProfileId is missing from admin leave report byEmployee.
 */
async function ensureDemoHrLeaveInReport(
  admin: SessionClient,
  hr: SessionClient,
  hrProfileId: string,
  ktmToday: string,
  ktmYear: number
): Promise<Batch3HrLeaveFixture> {
  const adminLeaveRes = await admin.request<{
    byEmployee?: Array<{ employeeProfileId: string }>;
  }>('GET', `/api/admin/leave/report?year=${ktmYear}`);

  if (adminLeaveRes.status !== 200) {
    return {
      status: 'blocked',
      mode: 'blocked',
      year: ktmYear,
      reason: `GET /api/admin/leave/report?year=${ktmYear} returned HTTP ${adminLeaveRes.status}: ${adminLeaveRes.rawText}`,
    };
  }

  const alreadyPresent = (adminLeaveRes.data?.byEmployee ?? []).some(
    (e) => e.employeeProfileId === hrProfileId
  );
  if (alreadyPresent) {
    return {
      status: 'ready',
      mode: 'reused_in_report',
      year: ktmYear,
    };
  }

  // Fallback only if demo_hr had no leave row in report for ktmYear
  const [balancesRes, myLeaveRes] = await Promise.all([
    hr.request<{
      items?: Array<{ leaveTypeId: string; leaveTypeCode: string; remaining: number }>;
    }>('GET', `/api/leave/balances/my?year=${ktmYear}`),
    hr.request<{
      items?: Array<{ status: string; startDate: string; endDate: string }>;
    }>('GET', '/api/leave/requests/my?limit=50'),
  ]);

  const leaveType = (balancesRes.data?.items ?? []).find((b) => b.remaining >= 1);
  if (!leaveType) {
    return {
      status: 'blocked',
      mode: 'blocked',
      year: ktmYear,
      reason: `demo_hr missing from ${ktmYear} leave report and has no leave balance >= 1 day to create fixture`,
    };
  }

  const existingRanges = (myLeaveRes.data?.items ?? []).filter(
    (l) => l.status === 'pending' || l.status === 'approved'
  );
  const candidates: string[] = [];
  for (let offset = 14; offset <= 60 && candidates.length < 5; offset += 1) {
    const ymd = addDaysYmd(ktmToday, offset);
    if (Number(ymd.slice(0, 4)) !== ktmYear) continue;
    if (!isMonToFriYmd(ymd)) continue;
    const overlaps = existingRanges.some((r) => ymd >= r.startDate && ymd <= r.endDate);
    if (!overlaps) candidates.push(ymd);
  }

  const errors: string[] = [];
  for (const dateYmd of candidates) {
    const createRes = await hr.request<{ request?: { id: string } }>('POST', '/api/leave/requests', {
      leaveTypeId: leaveType.leaveTypeId,
      startDate: dateYmd,
      endDate: dateYmd,
      reason: 'QA FIXTURES Step 26 non-report leave scoping',
    });
    if (createRes.status !== 201 || !createRes.data?.request?.id) {
      errors.push(`${dateYmd}: create HTTP ${createRes.status}`);
      continue;
    }
    const requestId = createRes.data.request.id;
    const approveRes = await admin.request('POST', `/api/leave/requests/${requestId}/approve`, {
      decisionNote: 'QA FIXTURES Step 26 non-report leave approval',
    });
    if (approveRes.status !== 200) {
      errors.push(`${dateYmd}: approve HTTP ${approveRes.status}`);
      continue;
    }
    return {
      status: 'ready',
      mode: 'created_and_approved',
      year: ktmYear,
      requestId,
      startDate: dateYmd,
    };
  }

  return {
    status: 'blocked',
    mode: 'blocked',
    year: ktmYear,
    reason: `Unable to create fallback non-report leave fixture for demo_hr: ${errors.join(' | ') || 'no candidate dates in current Kathmandu year'}`,
  };
}

/**
 * Creates a disposable QA project + task owned by demo_pm with demo_designer added as 'member',
 * and selects an Asia/Kathmandu date in [ktmToday - 14, ktmToday] where demo_designer has < 23h logged.
 */
async function setupTimeLogDisposableFixture(
  pm: SessionClient,
  designerUserId: string,
  ktmToday: string
): Promise<Batch3TimeLogFixture> {
  const { db } = await import('../../apps/api/src/db.js');

  let workDate: string | null = null;
  for (let offset = 0; offset <= 14; offset += 1) {
    const candidate = addDaysYmd(ktmToday, -offset);
    const [y, m, d] = candidate.split('-').map(Number);
    const workDateUtc = new Date(Date.UTC(y!, m! - 1, d!));
    const agg = await db.timeLog.aggregate({
      where: { userId: designerUserId, workDate: workDateUtc },
      _sum: { hours: true },
    });
    const used = Number(agg._sum.hours ?? 0);
    if (used <= 23) {
      workDate = candidate;
      break;
    }
  }

  if (!workDate) {
    return {
      status: 'blocked',
      reason: `No date in [${addDaysYmd(ktmToday, -14)}, ${ktmToday}] has <= 23h logged for demo_designer`,
    };
  }

  const projectRes = await pm.request<{ id?: string }>('POST', '/api/projects', {
    name: `QA FIXTURES TimeLogs ${Date.now()}`,
    description: 'Disposable QA project for F-7 time-log live proof',
  });
  if (projectRes.status !== 201 || !projectRes.data?.id) {
    return {
      status: 'blocked',
      reason: `POST /api/projects failed: HTTP ${projectRes.status} ${projectRes.rawText}`,
    };
  }

  const projectId = projectRes.data.id;
  const memberRes = await pm.request('POST', `/api/projects/${projectId}/members`, {
    userId: designerUserId,
    projectRole: 'member',
  });
  if (memberRes.status !== 201 && memberRes.status !== 409) {
    return {
      status: 'blocked',
      reason: `POST /api/projects/${projectId}/members failed: HTTP ${memberRes.status} ${memberRes.rawText}`,
    };
  }

  const taskRes = await pm.request<{ id?: string }>('POST', `/api/projects/${projectId}/tasks`, {
    title: 'QA FIXTURES TimeLog Task',
  });
  if (taskRes.status !== 201 || !taskRes.data?.id) {
    return {
      status: 'blocked',
      reason: `POST /api/projects/${projectId}/tasks failed: HTTP ${taskRes.status} ${taskRes.rawText}`,
    };
  }

  return {
    status: 'ready',
    projectId,
    taskId: taskRes.data.id,
    workDate,
  };
}

export async function setupBatch3Fixtures(
  sessions: { admin: SessionClient; hr: SessionClient; pm?: SessionClient; designer?: SessionClient },
  reporter: PilotReporter
): Promise<Batch3Fixtures> {
  const ktmToday = getKathmanduTodayStr();
  const ktmYear = Number(ktmToday.slice(0, 4));
  const defaultOtFrom = addDaysYmd(ktmToday, -29);

  const dir = await resolveDirectoryProfiles(sessions.admin);
  if (!dir.profiles) {
    reporter.addNote(`Batch 3 profile lookup failed: ${dir.error ?? 'unknown'}`);
    return {
      ktmToday,
      ktmYear,
      defaultOtFrom,
      profiles: null,
      profileLookupError: dir.error,
      hrOtFixture: { status: 'blocked', mode: 'blocked', reason: dir.error },
      hrLeaveFixture: { status: 'blocked', mode: 'blocked', year: ktmYear, reason: dir.error },
      timeLogFixture: { status: 'blocked', reason: dir.error },
    };
  }

  const hrOtFixture = await ensureDemoHrApprovedOvertime(
    sessions.admin,
    sessions.hr,
    dir.profiles.hrProfileId,
    ktmToday,
    defaultOtFrom
  );

  const hrLeaveFixture = await ensureDemoHrLeaveInReport(
    sessions.admin,
    sessions.hr,
    dir.profiles.hrProfileId,
    ktmToday,
    ktmYear
  );

  let timeLogFixture: Batch3TimeLogFixture | undefined;
  if (sessions.pm && sessions.designer) {
    timeLogFixture = await setupTimeLogDisposableFixture(
      sessions.pm,
      dir.profiles.designerUserId,
      ktmToday
    );
    reporter.addNote(
      `QA FIXTURES Batch 3 TimeLog: status=${timeLogFixture.status}` +
        (timeLogFixture.projectId ? `, projectId=${timeLogFixture.projectId}` : '') +
        (timeLogFixture.taskId ? `, taskId=${timeLogFixture.taskId}` : '') +
        (timeLogFixture.workDate ? `, workDate=${timeLogFixture.workDate}` : '') +
        (timeLogFixture.reason ? `, reason=${timeLogFixture.reason}` : '')
    );
  }

  reporter.addNote(
    `QA FIXTURES Batch 3: demo_hr OT fixture mode=${hrOtFixture.mode}` +
      (hrOtFixture.workDate ? `, workDate=${hrOtFixture.workDate}` : '') +
      (hrOtFixture.requestId ? `, requestId=${hrOtFixture.requestId}` : '') +
      (hrOtFixture.reason ? `, reason=${hrOtFixture.reason}` : '')
  );

  return {
    ktmToday,
    ktmYear,
    defaultOtFrom,
    profiles: dir.profiles,
    hrOtFixture,
    hrLeaveFixture,
    timeLogFixture,
  };
}
