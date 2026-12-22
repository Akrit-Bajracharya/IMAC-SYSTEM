import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { addDaysYmd } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { Batch3Context } from './reportScoping.js';

// Guard at top of file before any other action.
assertQaDatabaseUrl();

/**
 * Step 27d live check:
 * HR (demo_hr) approves a 1-hour overtime request submitted by a non-report (demo_designer)
 * and receives HTTP 200. Uses existing batch3 sessions (no extra logins) on imac_qa only.
 */
export async function runBatch3HrOvertimeApprovalTest(
  ctx: Batch3Context,
  reporter: PilotReporter
): Promise<void> {
  const testId = 'TEST-27D-HR-OT-APPROVE';
  const suite = 'Step 27d HR Overtime Approval';
  const summary = 'HR approves 1h overtime request for a non-report (demo_designer) and receives HTTP 200';
  const { profiles, ktmToday } = ctx.fixtures;

  if (!profiles) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: ctx.fixtures.profileLookupError ?? 'Missing directory profile lookup',
    });
    return;
  }

  if (profiles.designerManagerUserId === profiles.hrUserId) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: `demo_designer (${profiles.designerUserId}) unexpectedly reports to demo_hr (${profiles.hrUserId})`,
    });
    return;
  }

  const { designer, hr } = ctx.sessions;

  const [policyRes, myOtRes, myLeaveRes] = await Promise.all([
    designer.request<{
      policy?: { maxDaysPast: number; maxDaysAhead: number; dailyMaxHours: number; weeklyMaxHours: number };
    }>('GET', '/api/overtime/policy'),
    designer.request<{
      items?: Array<{ id: string; workDate: string; status: string }>;
    }>('GET', '/api/overtime/requests/my?limit=50'),
    designer.request<{
      items?: Array<{ startDate: string; endDate: string; status: string }>;
    }>('GET', '/api/leave/requests/my?limit=50'),
  ]);

  if (policyRes.status !== 200 || !policyRes.data?.policy) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: `GET /api/overtime/policy failed: HTTP ${policyRes.status} ${policyRes.rawText}`,
    });
    return;
  }

  const policy = policyRes.data.policy;
  if (policy.dailyMaxHours < 1 || policy.weeklyMaxHours < 1) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: `Overtime policy caps block 1h request (dailyMaxHours=${policy.dailyMaxHours}, weeklyMaxHours=${policy.weeklyMaxHours})`,
    });
    return;
  }

  const occupiedOtDates = new Set(
    (myOtRes.data?.items ?? [])
      .filter((r) => r.status === 'pending' || r.status === 'approved')
      .map((r) => r.workDate)
  );

  const approvedLeaves = (myLeaveRes.data?.items ?? []).filter((l) => l.status === 'approved');
  const isOnApprovedLeave = (ymd: string): boolean =>
    approvedLeaves.some((l) => ymd >= l.startDate && ymd <= l.endDate);

  const candidateDates: string[] = [];
  for (let offset = 0; offset <= Math.min(policy.maxDaysPast, 30); offset++) {
    const d = addDaysYmd(ktmToday, -offset);
    if (!occupiedOtDates.has(d) && !isOnApprovedLeave(d)) {
      candidateDates.push(d);
    }
  }
  for (let offset = 1; offset <= Math.min(policy.maxDaysAhead, 14); offset++) {
    const d = addDaysYmd(ktmToday, offset);
    if (!occupiedOtDates.has(d) && !isOnApprovedLeave(d)) {
      candidateDates.push(d);
    }
  }

  if (candidateDates.length === 0) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: `No free date found within policy window [-${policy.maxDaysPast}, +${policy.maxDaysAhead}] from ${ktmToday}`,
    });
    return;
  }

  let createdRequestId: string | null = null;
  let chosenDate: string | null = null;
  let lastBlockReason = '';

  for (const workDate of candidateDates) {
    const createRes = await designer.request<{
      request?: { id: string; status: string; workDate: string; hours: number };
      error?: string;
      message?: string;
    }>('POST', '/api/overtime/requests', {
      workDate,
      hours: 1,
      compensation: 'paid',
      reason: 'QA Step 27d: HR non-report overtime approval check',
    });

    if (createRes.status === 201 && createRes.data?.request?.id) {
      createdRequestId = createRes.data.request.id;
      chosenDate = workDate;
      break;
    }

    const errCode = createRes.data?.error ?? `HTTP_${createRes.status}`;
    lastBlockReason = `workDate=${workDate} -> HTTP ${createRes.status} (${errCode}: ${createRes.data?.message ?? createRes.rawText})`;

    if (
      errCode === 'overtime_daily_limit_exceeded' ||
      errCode === 'overtime_weekly_limit_exceeded' ||
      errCode === 'overtime_duplicate_date' ||
      errCode === 'overtime_on_approved_leave'
    ) {
      continue;
    }

    reporter.record({
      id: testId,
      suite,
      status: 'FAIL',
      summary,
      actual: `Unexpected failure creating non-report OT request: ${lastBlockReason}`,
    });
    return;
  }

  if (!createdRequestId || !chosenDate) {
    reporter.record({
      id: testId,
      suite,
      status: 'BLOCKED',
      summary,
      actual: `Blocked by overtime caps/conflicts across candidate dates: ${lastBlockReason}`,
    });
    return;
  }

  const approveRes = await hr.request<{
    request?: { id: string; status: string; decidedByUserId?: string | null };
    error?: string;
    message?: string;
  }>('POST', `/api/overtime/requests/${createdRequestId}/approve`, {
    decisionNote: 'QA Step 27d: HR approves non-report overtime',
  });

  if (approveRes.status === 200 && approveRes.data?.request?.status === 'approved') {
    reporter.record({
      id: testId,
      suite,
      status: 'PASS',
      summary,
      actual: `demo_designer (managerUserId=${profiles.designerManagerUserId}) created 1h OT requestId=${createdRequestId} on ${chosenDate}; demo_hr (${profiles.hrUserId}) approved -> HTTP 200, status=${approveRes.data.request.status}`,
    });
  } else {
    reporter.record({
      id: testId,
      suite,
      status: 'FAIL',
      summary,
      actual: `Expected HTTP 200 approved from demo_hr on requestId=${createdRequestId} (${chosenDate}), got HTTP ${approveRes.status}: ${approveRes.rawText}`,
    });
  }
}
