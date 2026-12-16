import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { Batch2Fixtures } from './fixtures.js';

// Guard at top of file before any other action.
assertQaDatabaseUrl();

export interface Batch2Context {
  baseUrl: string;
  fixtures: Batch2Fixtures;
  sessions: {
    admin: SessionClient;
    hr: SessionClient;
    pm: SessionClient;
    dev: SessionClient;
    designer: SessionClient;
    viewer: SessionClient;
  };
}

interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  entityType: string | null;
  entityId: string | null;
  projectId: string | null;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

interface NotificationListResponse {
  items: NotificationItem[];
  total: number;
  unreadCount: number;
  limit: number;
  offset: number;
}

function isDescOrdered(items: NotificationItem[]): boolean {
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1]!;
    const curr = items[i]!;
    const prevMs = new Date(prev.createdAt).getTime();
    const currMs = new Date(curr.createdAt).getTime();
    if (prevMs < currMs) return false;
    if (prevMs === currMs && prev.id < curr.id) return false;
  }
  return true;
}

export async function runBatch2ReadonlyTests(
  ctx: Batch2Context,
  reporter: PilotReporter
): Promise<void> {
  // ── TEST-17A-01: Own Notifications List and Unread Count ─────────────────
  {
    const usersToCheck: Array<{ label: string; client: SessionClient }> = [
      { label: 'demo_dev', client: ctx.sessions.dev },
      { label: 'demo_pm', client: ctx.sessions.pm },
      { label: 'demo_admin', client: ctx.sessions.admin },
    ];

    let blockedReason: string | null = null;
    const failures: string[] = [];

    for (const { label, client } of usersToCheck) {
      const listRes = await client.request<NotificationListResponse>('GET', '/api/notifications');
      const countRes = await client.request<{ unreadCount: number }>(
        'GET',
        '/api/notifications/unread-count'
      );

      if (listRes.status !== 200) {
        failures.push(`${label} GET /api/notifications expected 200, got ${listRes.status} (${listRes.rawText})`);
        continue;
      }
      if (countRes.status !== 200) {
        failures.push(`${label} GET /api/notifications/unread-count expected 200, got ${countRes.status} (${countRes.rawText})`);
        continue;
      }

      const body = listRes.data;
      if (
        !Array.isArray(body?.items) ||
        typeof body.total !== 'number' ||
        typeof body.unreadCount !== 'number' ||
        body.limit !== 20 ||
        body.offset !== 0
      ) {
        failures.push(`${label} unexpected response shape: ${listRes.rawText}`);
        continue;
      }

      if (body.items.length === 0) {
        blockedReason = `${label} has 0 notifications; cannot verify list ownership/ordering non-vacuously.`;
        break;
      }

      const foreign = body.items.filter((n) => n.userId !== client.user!.id);
      if (foreign.length > 0) {
        failures.push(`${label} saw ${foreign.length} notification(s) belonging to another user`);
      }

      if (!isDescOrdered(body.items)) {
        failures.push(`${label} items are not ordered (createdAt DESC, id DESC)`);
      }

      if (countRes.data?.unreadCount !== body.unreadCount) {
        failures.push(
          `${label} /unread-count=${countRes.data?.unreadCount} !== list.unreadCount=${body.unreadCount}`
        );
      }

      if (label === 'demo_dev') {
        if (body.total < 5 || body.unreadCount < 1) {
          blockedReason = `demo_dev has total=${body.total}, unreadCount=${body.unreadCount}; need total >= 5 and unreadCount >= 1 for pagination & unreadOnly checks.`;
          break;
        }
      }
    }

    if (!blockedReason && failures.length === 0) {
      // Call GET /api/notifications?unreadOnly=true (do NOT assert items.length < total;
      // assert every returned item has readAt === null AND fixture read ID is NOT in result).
      const unreadOnlyRes = await ctx.sessions.dev.request<NotificationListResponse>(
        'GET',
        '/api/notifications?unreadOnly=true'
      );
      if (unreadOnlyRes.status !== 200) {
        failures.push(
          `demo_dev ?unreadOnly=true expected 200, got ${unreadOnlyRes.status} (${unreadOnlyRes.rawText})`
        );
      } else {
        const unreadItems = unreadOnlyRes.data?.items ?? [];
        if (unreadItems.length === 0) {
          blockedReason = 'demo_dev ?unreadOnly=true returned 0 items.';
        } else {
          const nonNullReadAt = unreadItems.filter((n) => n.readAt !== null);
          if (nonNullReadAt.length > 0) {
            failures.push(
              `?unreadOnly=true returned ${nonNullReadAt.length} item(s) with non-null readAt`
            );
          }
          const leakedReadId = unreadItems.some(
            (n) => n.id === ctx.fixtures.devReadNotificationId
          );
          if (leakedReadId) {
            failures.push(
              `?unreadOnly=true included notification "${ctx.fixtures.devReadNotificationId}" that was marked read`
            );
          }
        }
      }

      const pagedRes = await ctx.sessions.dev.request<NotificationListResponse>(
        'GET',
        '/api/notifications?offset=0&limit=5'
      );
      if (pagedRes.status !== 200) {
        failures.push(
          `demo_dev ?offset=0&limit=5 expected 200, got ${pagedRes.status} (${pagedRes.rawText})`
        );
      } else if (
        pagedRes.data?.limit !== 5 ||
        pagedRes.data?.offset !== 0 ||
        (pagedRes.data?.items?.length ?? -1) !== 5
      ) {
        failures.push(
          `?offset=0&limit=5 expected limit=5, offset=0, items.length=5; got limit=${pagedRes.data?.limit}, offset=${pagedRes.data?.offset}, items.length=${pagedRes.data?.items?.length}`
        );
      }
    }

    if (blockedReason) {
      reporter.record({
        id: 'TEST-17A-01',
        suite: 'Batch 2 (Read-Only)',
        status: 'BLOCKED',
        summary: 'Own notifications list, unread count, unreadOnly, and pagination',
        actual: blockedReason,
      });
    } else if (failures.length > 0) {
      reporter.record({
        id: 'TEST-17A-01',
        suite: 'Batch 2 (Read-Only)',
        status: 'FAIL',
        summary: 'Own notifications list, unread count, unreadOnly, and pagination',
        actual: failures.join(' | '),
      });
    } else {
      reporter.record({
        id: 'TEST-17A-01',
        suite: 'Batch 2 (Read-Only)',
        status: 'PASS',
        summary: 'Own notifications list, unread count, unreadOnly, and pagination',
        actual: `Verified scoped lists & matching unreadCounts for demo_dev, demo_pm, demo_admin; ?unreadOnly=true returned only readAt=null items and excluded "${ctx.fixtures.devReadNotificationId}"; ?offset=0&limit=5 returned 5 items.`,
      });
    }
  }

  // ── TEST-17A-03: Refusal of Mutating Methods and Direct Creation ───────────
  {
    const sampleId = ctx.fixtures.devReadNotificationId;
    const probes: Array<{
      method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      path: string;
      body?: unknown;
    }> = [
      { method: 'POST', path: '/api/notifications', body: { type: 'task.assigned' } },
      { method: 'PUT', path: '/api/notifications', body: {} },
      { method: 'PATCH', path: '/api/notifications', body: {} },
      { method: 'DELETE', path: '/api/notifications' },
      { method: 'PUT', path: `/api/notifications/${sampleId}`, body: {} },
      { method: 'DELETE', path: `/api/notifications/${sampleId}` },
    ];

    const failures: string[] = [];
    const results: string[] = [];

    for (const p of probes) {
      const res = await ctx.sessions.admin.request<{ error?: string; message?: string }>(
        p.method,
        p.path,
        p.body
      );
      results.push(`${p.method} ${p.path}->${res.status}`);
      if (
        res.status !== 404 ||
        res.data?.error !== 'not_found' ||
        res.data?.message !== 'Route not found'
      ) {
        failures.push(
          `${p.method} ${p.path} expected 404 {error:"not_found",message:"Route not found"}, got HTTP ${res.status} ${res.rawText}`
        );
      }
    }

    if (failures.length > 0) {
      reporter.record({
        id: 'TEST-17A-03',
        suite: 'Batch 2 (Read-Only)',
        status: 'FAIL',
        summary: 'Refuse POST/PUT/PATCH/DELETE on /api/notifications with 404 Route not found',
        actual: failures.join(' | '),
      });
    } else {
      reporter.record({
        id: 'TEST-17A-03',
        suite: 'Batch 2 (Read-Only)',
        status: 'PASS',
        summary: 'Refuse POST/PUT/PATCH/DELETE on /api/notifications with 404 Route not found',
        actual: `All 6 probes returned 404 Route not found (${results.join(', ')})`,
      });
    }
  }

  // ── LEAVE-DOCUMENT-CHECK: Download & List Access After Step 27 F-1 ───────
  {
    const { leaveId, leaveAttachmentId } = ctx.fixtures;
    const matrix: Array<{
      label: string;
      client: SessionClient;
      expected: number;
    }> = [
      { label: 'demo_dev (requester)', client: ctx.sessions.dev, expected: 200 },
      { label: 'demo_admin (system_admin)', client: ctx.sessions.admin, expected: 200 },
      { label: 'demo_hr (hr_admin)', client: ctx.sessions.hr, expected: 200 },
      { label: 'demo_pm (direct manager PM)', client: ctx.sessions.pm, expected: 403 },
      { label: 'demo_designer (unrelated employee)', client: ctx.sessions.designer, expected: 403 },
      { label: 'demo_viewer (viewer)', client: ctx.sessions.viewer, expected: 403 },
    ];

    const summaryParts: string[] = [];
    const failures: string[] = [];

    for (const row of matrix) {
      const dlRes = await row.client.request(
        'GET',
        `/api/attachments/${leaveAttachmentId}/download`
      );
      const listRes = await row.client.request<{ items?: Array<{ id: string }> }>(
        'GET',
        `/api/attachments?entityType=leave_request&entityId=${leaveId}`
      );

      summaryParts.push(`${row.label}: download=${dlRes.status}, list=${listRes.status}`);

      if (dlRes.status !== row.expected) {
        failures.push(
          `${row.label} GET /download expected ${row.expected}, got ${dlRes.status} (${dlRes.rawText.slice(0, 200)})`
        );
      } else if (row.expected === 200 && dlRes.rawText.length === 0) {
        failures.push(`${row.label} GET /download returned 200 with empty body`);
      }

      if (listRes.status !== row.expected) {
        failures.push(
          `${row.label} GET /attachments list expected ${row.expected}, got ${listRes.status} (${listRes.rawText.slice(0, 200)})`
        );
      } else if (
        row.expected === 200 &&
        (!Array.isArray(listRes.data?.items) ||
          !listRes.data.items.some((a) => a.id === leaveAttachmentId))
      ) {
        failures.push(
          `${row.label} GET /attachments list returned 200 but omitted "${leaveAttachmentId}" (${listRes.rawText})`
        );
      }
    }

    if (failures.length > 0) {
      reporter.record({
        id: 'LEAVE-DOCUMENT-CHECK',
        suite: 'Batch 2 (Read-Only)',
        status: 'FAIL',
        summary: 'Leave supporting document download & list access matrix (F-1)',
        actual: `Observed: [${summaryParts.join('; ')}]. Mismatches: ${failures.join(' | ')}`,
      });
    } else {
      reporter.record({
        id: 'LEAVE-DOCUMENT-CHECK',
        suite: 'Batch 2 (Read-Only)',
        status: 'PASS',
        summary: 'Leave supporting document download & list access matrix (F-1)',
        actual: summaryParts.join('; '),
      });
    }
  }
}
