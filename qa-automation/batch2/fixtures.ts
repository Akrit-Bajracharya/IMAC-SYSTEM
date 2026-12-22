import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { addDaysYmd, getKathmanduTodayStr, type SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';

// Guard at top of file before any other action (Condition 1 / Guard rule).
assertQaDatabaseUrl();

export interface Batch2Fixtures {
  setupProjectId: string;
  setupProjectName: string;
  devReadNotificationId: string;
  leaveId: string;
  leaveAttachmentId: string;
  leaveFixtureCreated: boolean;
}

const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');

function isMonToFriYmd(ymd: string): boolean {
  const [y, m, d] = ymd.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

interface AttachmentUploadResponse {
  attachment?: { id?: string };
  id?: string;
  error?: string;
  message?: string;
}

function extractUploadedAttachmentId(data: unknown): string | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const rec = data as AttachmentUploadResponse;
  return rec.attachment?.id ?? rec.id;
}

function getTopLevelKeys(data: unknown): string[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return [];
  }
  return Object.keys(data as Record<string, unknown>);
}

function recordLeaveDocBlocked(reporter: PilotReporter, reason: string): void {
  reporter.record({
    id: 'LEAVE-DOCUMENT-CHECK',
    suite: 'Batch 2 (Read-Only)',
    status: 'BLOCKED',
    summary: 'Leave supporting document download & list access matrix (F-1)',
    actual: reason,
  });
  const origRecord = reporter.record.bind(reporter);
  reporter.record = (entry) => {
    if (entry.id === 'LEAVE-DOCUMENT-CHECK') return;
    origRecord(entry);
  };
}

/**
 * Resolves a demo_dev leave_request with an attached PDF in imac_qa:
 * 1. Lists existing requests via GET /api/leave/requests/my (apps/api/src/routes/leave.ts:235-330,
 *    permission `leaveRequest:readOwn` at apps/api/src/lib/permissions.ts:156).
 *    - Reuses any pending or approved request that already has an attachment.
 *    - Otherwise uploads the PDF to an existing pending request without an attachment
 *      (apps/api/src/routes/attachments.ts:195-213, 358-380; permission `attachment:upload`
 *      at apps/api/src/lib/permissions.ts:191; non-pending requests return 409 leave_attachments_locked).
 *    - Never cancels, edits, or deletes any existing request.
 * 2. Only if none can be reused, computes candidate working days >= 14 days ahead from
 *    Asia/Kathmandu today (skipping weekends, mandatory holidays, and existing pending/approved
 *    requests), tries at most 5 free single-day candidates, moving past 409 leave_overlap.
 *    If all 5 fail, records LEAVE-DOCUMENT-CHECK as BLOCKED with the reasons (never PASS).
 */
async function ensureDemoDevLeaveWithAttachment(
  dev: SessionClient,
  reporter: PilotReporter
): Promise<{ leaveId: string; attachmentId: string; created: boolean }> {
  // Real list endpoint: apps/api/src/routes/leave.ts:235-330 (leaveRequest:readOwn at permissions.ts:156)
  const myReqRes = await dev.request<{
    hasProfile?: boolean;
    items?: Array<{
      id: string;
      status: string;
      startDate: string;
      endDate: string;
    }>;
  }>('GET', '/api/leave/requests/my');

  if (myReqRes.status !== 200 || !Array.isArray(myReqRes.data?.items)) {
    throw new Error(
      `Batch2 fixture leave lookup failed: HTTP ${myReqRes.status} ${myReqRes.rawText}`
    );
  }

  // Filter to pending/approved, checking pending first
  const activeRequests = myReqRes.data.items
    .filter((r) => r.status === 'pending' || r.status === 'approved')
    .sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return 0;
    });

  // Pass 1: reuse an existing pending/approved request that already has a leave_request attachment
  const requestsWithoutAttachment: typeof activeRequests = [];
  for (const lr of activeRequests) {
    // permission `attachment:read` at apps/api/src/lib/permissions.ts:188;
    // leave_request read access at apps/api/src/routes/attachments.ts:180-186, 308-352
    const attRes = await dev.request<{ items?: Array<{ id: string }> }>(
      'GET',
      `/api/attachments?entityType=leave_request&entityId=${lr.id}`
    );
    if (attRes.status === 200 && Array.isArray(attRes.data?.items) && attRes.data.items.length > 0) {
      reporter.addNote(
        `LEAVE-DOCUMENT-CHECK fixture: reused existing demo_dev leave_request="${lr.id}" (status=${lr.status}, attachment="${attRes.data.items[0]!.id}").`
      );
      return {
        leaveId: lr.id,
        attachmentId: attRes.data.items[0]!.id,
        created: false,
      };
    }
    requestsWithoutAttachment.push(lr);
  }

  // Pass 2: upload PDF to an existing pending request without an attachment
  // (requester upload requires `attachment:upload` at permissions.ts:191 and status === 'pending' at attachments.ts:195-213)
  for (const lr of requestsWithoutAttachment) {
    if (lr.status !== 'pending') continue;
    const uploadRes = await dev.uploadMultipart<AttachmentUploadResponse>(
      `/api/attachments?entityType=leave_request&entityId=${lr.id}`,
      VALID_PDF_BYTES,
      'qa-leave-proof.pdf',
      'application/pdf'
    );
    const is2xx = uploadRes.status >= 200 && uploadRes.status < 300;
    const uploadedAttachmentId = extractUploadedAttachmentId(uploadRes.data);
    if (is2xx && uploadedAttachmentId) {
      reporter.addNote(
        `LEAVE-DOCUMENT-CHECK fixture: reused existing pending demo_dev leave_request="${lr.id}" after uploading PDF attachment="${uploadedAttachmentId}".`
      );
      return {
        leaveId: lr.id,
        attachmentId: uploadedAttachmentId,
        created: false,
      };
    }
    if (is2xx) {
      const topKeys = getTopLevelKeys(uploadRes.data);
      recordLeaveDocBlocked(
        reporter,
        `Existing leave_request="${lr.id}" PDF upload returned HTTP ${uploadRes.status} without attachment id (top-level keys: [${topKeys.join(', ')}])`
      );
      return { leaveId: '', attachmentId: '', created: false };
    }
  }

  // Pass 3: none could be reused -> compute up to 5 free working-day candidates >= 14 days ahead in Asia/Kathmandu
  const todayStr = getKathmanduTodayStr();
  const currentYear = todayStr.slice(0, 4);
  const nextYear = String(Number(currentYear) + 1);

  const [typesRes, balCurrRes, balNextRes, holCurrRes, holNextRes] = await Promise.all([
    dev.request<{
      items?: Array<{ id: string; code: string; active: boolean; preventNegativeBalance: boolean }>;
      error?: string;
    }>('GET', '/api/leave/types'),
    dev.request<{
      items?: Array<{ leaveTypeId: string; remaining?: number }>;
    }>('GET', `/api/leave/balances/my?year=${currentYear}`),
    dev.request<{
      items?: Array<{ leaveTypeId: string; remaining?: number }>;
    }>('GET', `/api/leave/balances/my?year=${nextYear}`),
    dev.request<{ items?: Array<{ date: string; optional: boolean }> }>(
      'GET',
      `/api/leave/holidays?year=${currentYear}`
    ),
    dev.request<{ items?: Array<{ date: string; optional: boolean }> }>(
      'GET',
      `/api/leave/holidays?year=${nextYear}`
    ),
  ]);

  if (typesRes.status !== 200 || !typesRes.data?.items?.length) {
    const reason = `GET /api/leave/types failed: HTTP ${typesRes.status}${typesRes.data?.error ? ` ${typesRes.data.error}` : ''}`;
    reporter.record({
      id: 'LEAVE-DOCUMENT-CHECK',
      suite: 'Batch 2 (Read-Only)',
      status: 'BLOCKED',
      summary: 'Leave supporting document download & list access matrix (F-1)',
      actual: reason,
    });
    const origRecord = reporter.record.bind(reporter);
    reporter.record = (entry) => {
      if (entry.id === 'LEAVE-DOCUMENT-CHECK') return;
      origRecord(entry);
    };
    return { leaveId: '', attachmentId: '', created: false };
  }

  const mandatoryHolidays = new Set(
    [...(holCurrRes.data?.items ?? []), ...(holNextRes.data?.items ?? [])]
      .filter((h) => !h.optional)
      .map((h) => String(h.date).slice(0, 10))
  );

  const blockedRanges = activeRequests.map((r) => ({
    start: String(r.startDate).slice(0, 10),
    end: String(r.endDate).slice(0, 10),
  }));

  const isDateBlocked = (ymd: string): boolean => {
    if (!isMonToFriYmd(ymd)) return true;
    if (mandatoryHolidays.has(ymd)) return true;
    return blockedRanges.some((r) => ymd >= r.start && ymd <= r.end);
  };

  // Balances use `remaining` from formatLeaveBalance (apps/api/src/services/leave.ts:211-229)
  const remainingByYear = new Map<string, Map<string, number>>();
  for (const [yr, balRes] of [
    [currentYear, balCurrRes],
    [nextYear, balNextRes],
  ] as const) {
    const map = new Map<string, number>();
    for (const b of balRes.data?.items ?? []) {
      if (typeof b.remaining === 'number') {
        map.set(b.leaveTypeId, b.remaining);
      }
    }
    remainingByYear.set(yr, map);
  }

  const activeTypes = typesRes.data.items.filter((t) => t.active);
  const pickLeaveTypeForYear = (yearStr: string) => {
    const balMap = remainingByYear.get(yearStr) ?? new Map<string, number>();
    const withBalance = activeTypes
      .filter((t) => (balMap.get(t.id) ?? 0) >= 1)
      .sort((a, b) => (balMap.get(b.id) ?? 0) - (balMap.get(a.id) ?? 0));
    if (withBalance.length > 0) return withBalance[0]!;
    const allowNegative = activeTypes.find((t) => !t.preventNegativeBalance);
    return allowNegative ?? activeTypes[0]!;
  };

  // Pick at most 5 free single working days starting >= 14 days ahead from Asia/Kathmandu today
  const candidateDates: string[] = [];
  for (let offset = 14; offset <= 180 && candidateDates.length < 5; offset++) {
    const d = addDaysYmd(todayStr, offset);
    if (!isDateBlocked(d)) {
      candidateDates.push(d);
    }
  }

  let createdLeaveId: string | null = null;
  let chosenDate = '';
  let chosenTypeCode = '';
  const failureReasons: string[] = [];

  for (const dateStr of candidateDates) {
    const lt = pickLeaveTypeForYear(dateStr.slice(0, 4));
    const createRes = await dev.request<{
      request?: { id?: string };
      error?: string;
      message?: string;
    }>(
      'POST',
      '/api/leave/requests',
      {
        leaveTypeId: lt.id,
        startDate: dateStr,
        endDate: dateStr,
        startHalf: false,
        endHalf: false,
        reason: 'QA FIXTURES: Batch 2 leave-document check',
      }
    );
    const createdId = createRes.data?.request?.id;
    if (createRes.status >= 200 && createRes.status < 300 && createdId) {
      createdLeaveId = createdId;
      chosenDate = dateStr;
      chosenTypeCode = lt.code;
      break;
    }
    const errSuffix = createRes.data?.error
      ? ` ${createRes.data.error}`
      : createRes.status >= 200 && createRes.status < 300
      ? ' missing_request_id'
      : '';
    failureReasons.push(
      `date=${dateStr} type=${lt.code}: HTTP ${createRes.status}${errSuffix}`
    );
    if (createRes.status === 409 && createRes.data?.error === 'leave_overlap') {
      continue;
    }
    break;
  }

  if (!createdLeaveId) {
    const reasonText =
      candidateDates.length === 0
        ? 'No free working days found in the next 14..180 days from Asia/Kathmandu today.'
        : `All ${candidateDates.length} candidate date(s) failed: ${failureReasons.join('; ')}`;
    reporter.record({
      id: 'LEAVE-DOCUMENT-CHECK',
      suite: 'Batch 2 (Read-Only)',
      status: 'BLOCKED',
      summary: 'Leave supporting document download & list access matrix (F-1)',
      actual: reasonText,
    });
    const origRecord = reporter.record.bind(reporter);
    reporter.record = (entry) => {
      if (entry.id === 'LEAVE-DOCUMENT-CHECK') return;
      origRecord(entry);
    };
    return { leaveId: '', attachmentId: '', created: false };
  }

  const uploadRes = await dev.uploadMultipart<AttachmentUploadResponse>(
    `/api/attachments?entityType=leave_request&entityId=${createdLeaveId}`,
    VALID_PDF_BYTES,
    'qa-leave-proof.pdf',
    'application/pdf'
  );
  const uploadIs2xx = uploadRes.status >= 200 && uploadRes.status < 300;
  const uploadedAttachmentId = extractUploadedAttachmentId(uploadRes.data);
  if (!uploadIs2xx || !uploadedAttachmentId) {
    const reasonText = uploadIs2xx
      ? `Created leave_request="${createdLeaveId}" (${chosenDate}) but PDF upload returned HTTP ${uploadRes.status} without attachment id (top-level keys: [${getTopLevelKeys(uploadRes.data).join(', ')}])`
      : `Created leave_request="${createdLeaveId}" (${chosenDate}) but PDF upload failed: HTTP ${uploadRes.status}${uploadRes.data?.error ? ` ${uploadRes.data.error}` : ''}`;
    recordLeaveDocBlocked(reporter, reasonText);
    return { leaveId: '', attachmentId: '', created: false };
  }

  reporter.addNote(
    `QA FIXTURES: created leave_request="${createdLeaveId}" (${chosenDate}, ${chosenTypeCode}) for demo_dev with supporting PDF attachment="${uploadedAttachmentId}".`
  );

  return {
    leaveId: createdLeaveId,
    attachmentId: uploadedAttachmentId,
    created: true,
  };
}

/**
 * Sets up minimal Batch 2 fixtures AFTER DB proof and BEFORE the read-only suite:
 * 1. Ensures demo_dev has a leave_request with an uploaded PDF document via API.
 * 2. Creates disposable project "QA batch2 setup <timestamp>" and produces app-generated
 *    notifications for demo_dev (7 items, 1 marked read), demo_pm (1 unread), and demo_admin (1 unread)
 *    so read-only notification tests (TEST-17A-01) and TEST-17A-02 are non-vacuous.
 */
export async function setupBatch2Fixtures(
  sessions: {
    admin: SessionClient;
    pm: SessionClient;
    dev: SessionClient;
  },
  reporter: PilotReporter
): Promise<Batch2Fixtures> {
  assertQaDatabaseUrl();

  const leaveInfo = await ensureDemoDevLeaveWithAttachment(sessions.dev, reporter);

  const stamp = new Date().toISOString();
  const setupProjectName = `QA batch2 setup ${stamp}`;
  const createProj = await sessions.pm.request<{ id?: string }>('POST', '/api/projects', {
    name: setupProjectName,
  });
  if (createProj.status !== 201 || !createProj.data?.id) {
    throw new Error(
      `Batch2 setup project create failed: HTTP ${createProj.status} ${createProj.rawText}`
    );
  }
  const setupProjectId = createProj.data.id;

  // Add demo_dev and demo_admin as project members (gives each a project.member_added notification)
  for (const memberUserId of [sessions.dev.user!.id, sessions.admin.user!.id]) {
    const addRes = await sessions.pm.request('POST', `/api/projects/${setupProjectId}/members`, {
      userId: memberUserId,
      projectRole: 'member',
    });
    if (addRes.status !== 201) {
      throw new Error(
        `Batch2 setup add member failed: HTTP ${addRes.status} ${addRes.rawText}`
      );
    }
  }

  // Create 6 assigned tasks for demo_dev so demo_dev has >= 7 notifications (pagination limit=5 > 1 page)
  let firstTaskId: string | null = null;
  for (let i = 1; i <= 6; i++) {
    const taskRes = await sessions.pm.request<{ id?: string }>(
      'POST',
      `/api/projects/${setupProjectId}/tasks`,
      {
        title: `QA Batch2 Setup Task ${i}`,
        assigneeUserId: sessions.dev.user!.id,
      }
    );
    if (taskRes.status !== 201 || !taskRes.data?.id) {
      throw new Error(
        `Batch2 setup task ${i} failed: HTTP ${taskRes.status} ${taskRes.rawText}`
      );
    }
    if (!firstTaskId) {
      firstTaskId = taskRes.data.id;
    }
  }

  // Have demo_dev change task 1 status to in_progress so demo_pm receives >= 1 unread notification
  const statusRes = await sessions.dev.request(
    'POST',
    `/api/projects/${setupProjectId}/tasks/${firstTaskId}/status`,
    { status: 'in_progress' }
  );
  if (statusRes.status !== 200) {
    throw new Error(
      `Batch2 setup task status failed: HTTP ${statusRes.status} ${statusRes.rawText}`
    );
  }

  // Pick demo_dev's newest unread notification and mark THAT ONE read so TEST-17A-01
  // can verify ?unreadOnly=true returns readAt === null items and excludes the marked-read ID.
  const devUnreadRes = await sessions.dev.request<{
    items?: Array<{ id: string; readAt: string | null }>;
  }>('GET', '/api/notifications?unreadOnly=true&limit=20');
  if (devUnreadRes.status !== 200 || !devUnreadRes.data?.items?.length) {
    throw new Error(
      `Batch2 setup expected unread notification for demo_dev, got HTTP ${devUnreadRes.status} ${devUnreadRes.rawText}`
    );
  }
  const devReadNotificationId = devUnreadRes.data.items[0]!.id;
  const markOneRes = await sessions.dev.request(
    'POST',
    `/api/notifications/${devReadNotificationId}/read`
  );
  if (markOneRes.status !== 200) {
    throw new Error(
      `Batch2 setup mark-one read failed: HTTP ${markOneRes.status} ${markOneRes.rawText}`
    );
  }

  reporter.addNote(
    `QA FIXTURES: created disposable Batch 2 setup project "${setupProjectName}" (${setupProjectId}); marked notification "${devReadNotificationId}" read for TEST-17A-01.`
  );

  return {
    setupProjectId,
    setupProjectName,
    devReadNotificationId,
    leaveId: leaveInfo.leaveId,
    leaveAttachmentId: leaveInfo.attachmentId,
    leaveFixtureCreated: leaveInfo.created,
  };
}
