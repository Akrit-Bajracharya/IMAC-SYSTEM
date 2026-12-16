import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { addDaysYmd, getKathmanduTodayStr, SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { PilotFixtures } from './fixtures.js';

// Guard at top of file (Condition 1).
assertQaDatabaseUrl();

const PROJECT_ENTITY_TYPES = new Set([
  'project',
  'milestone',
  'task',
  'Task',
  'comment',
  'ProjectMessage',
  'time_log',
]);

const PROJECT_ACTIONS = new Set([
  'project.created',
  'project.updated',
  'project_member.added',
  'project_member.removed',
  'project.status_changed',
  'milestone.created',
  'milestone.updated',
  'milestone.completed',
  'milestone.reopened',
  'task.created',
  'task.updated',
  'task.assigned',
  'task.deleted',
  'task.status_changed',
  'task_dependency.added',
  'task_dependency.removed',
  'comment.created',
  'comment.edited',
  'comment.deleted',
  'project_message.pinned',
  'project_message.unpinned',
  'project_message.converted_to_task',
  'time_log.created',
  'time_log.updated',
]);

const SENSITIVE_SNAPSHOT_KEYS = [
  'body',
  'note',
  'description',
  'comment',
  'message',
  'password',
  'token',
  'hash',
  'secret',
  'ip',
  'userAgent',
  'reason',
];

const PM_STRIPPED_ADMIN_KEYS = [
  'employeeCode',
  'department',
  'jobTitle',
  'systemRole',
  'lockedUntil',
  'failedLoginCount',
];

export interface PilotContext {
  baseUrl: string;
  fixtures: PilotFixtures;
  sessions: {
    admin: SessionClient;
    hr: SessionClient;
    pm: SessionClient;
    dev: SessionClient;
    viewer: SessionClient;
  };
}

export async function runPhase1ReadonlyTests(
  ctx: PilotContext,
  reporter: PilotReporter
): Promise<void> {
  const suite = 'Phase 1 (Read-Only)' as const;
  const anon = new SessionClient(ctx.baseUrl);
  const { admin, hr, pm, dev, viewer } = ctx.sessions;
  const {
    managedProjectId,
    unmanagedProjectId,
    seededNullActorAuditId,
  } = ctx.fixtures;
  const todayKtm = getKathmanduTodayStr();
  const currentYear = todayKtm.slice(0, 4);

  // Fetch initial audit logs for admin & pm once to inspect + verify non-emptiness.
  const adminLogsRes = await admin.request<any>('GET', '/api/audit-logs?limit=100');
  const pmLogsRes = await pm.request<any>('GET', '/api/audit-logs?limit=100');

  // ── TEST-19A-01 ──────────────────────────────────────────────────────────────
  {
    const unauth = await anon.request<any>('GET', '/api/audit-logs');
    const hrRes = await hr.request<any>('GET', '/api/audit-logs');
    const devRes = await dev.request<any>('GET', '/api/audit-logs');
    const viewerRes = await viewer.request<any>('GET', '/api/audit-logs');

    if (!managedProjectId) {
      reporter.record({
        id: 'TEST-19A-01',
        suite,
        status: 'BLOCKED',
        summary: 'Audit Log API RBAC 401/403/200 across all roles',
        actual: 'Missing managed fixture project in imac_qa.',
      });
    } else {
      const failures: string[] = [];
      if (unauth.status !== 401 || unauth.data?.error !== 'unauthenticated') {
        failures.push(`unauth: HTTP ${unauth.status} ${unauth.rawText}`);
      }
      for (const [label, r] of [
        ['hr_admin', hrRes],
        ['employee', devRes],
        ['viewer', viewerRes],
      ] as const) {
        if (r.status !== 403 || r.data?.error !== 'forbidden') {
          failures.push(`${label}: HTTP ${r.status} ${r.rawText}`);
        }
      }
      if (
        adminLogsRes.status !== 200 ||
        !Array.isArray(adminLogsRes.data?.items) ||
        typeof adminLogsRes.data?.total !== 'number'
      ) {
        failures.push(`system_admin: HTTP ${adminLogsRes.status} ${adminLogsRes.rawText}`);
      }
      if (
        pmLogsRes.status !== 200 ||
        !Array.isArray(pmLogsRes.data?.items) ||
        typeof pmLogsRes.data?.total !== 'number'
      ) {
        failures.push(`project_manager: HTTP ${pmLogsRes.status} ${pmLogsRes.rawText}`);
      }
      reporter.record({
        id: 'TEST-19A-01',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Audit Log API RBAC 401/403/200 across all roles',
        actual: failures.join(' | '),
      });
    }
  }

  // ── TEST-19A-02 ──────────────────────────────────────────────────────────────
  {
    const pmItems: any[] = pmLogsRes.data?.items ?? [];
    const adminUserFilter = await admin.request<any>(
      'GET',
      '/api/audit-logs?entityType=User'
    );
    const adminUserItems: any[] = adminUserFilter.data?.items ?? [];

    if (!managedProjectId || !unmanagedProjectId) {
      reporter.record({
        id: 'TEST-19A-02',
        suite,
        status: 'BLOCKED',
        summary: 'Audit Log API PM project scoping & 404 isolation',
        actual: `Missing managed (${managedProjectId}) or unmanaged (${unmanagedProjectId}) fixture project.`,
      });
    } else if (pmItems.length === 0 || adminUserItems.length === 0) {
      reporter.record({
        id: 'TEST-19A-02',
        suite,
        status: 'BLOCKED',
        summary: 'Audit Log API PM project scoping & 404 isolation',
        actual: `Vacuous check avoided (Condition 3): pmItems=${pmItems.length}, adminUserItems=${adminUserItems.length}.`,
      });
    } else {
      const failures: string[] = [];
      for (const item of pmItems) {
        if (!PROJECT_ENTITY_TYPES.has(item.entityType) || !PROJECT_ACTIONS.has(item.action)) {
          failures.push(`PM received non-project row: ${item.action} / ${item.entityType}`);
          break;
        }
        if (item.entityId === unmanagedProjectId) {
          failures.push(`PM received unmanaged fixture project row: ${item.entityId}`);
          break;
        }
      }
      if (!pmItems.some((i) => i.entityId === managedProjectId)) {
        failures.push(`PM list did not include managed fixture project ${managedProjectId}`);
      }
      const unmRes = await pm.request<any>(
        'GET',
        `/api/audit-logs?projectId=${unmanagedProjectId}`
      );
      if (unmRes.status !== 404 || unmRes.data?.error !== 'not_found') {
        failures.push(`unmanaged fixture projectId: expected 404 not_found, got ${unmRes.status} ${unmRes.rawText}`);
      }
      const nonProjType = await pm.request<any>(
        'GET',
        '/api/audit-logs?entityType=User'
      );
      if (
        nonProjType.status !== 200 ||
        nonProjType.data?.total !== 0 ||
        (nonProjType.data?.items?.length ?? -1) !== 0
      ) {
        failures.push(`PM entityType=User: HTTP ${nonProjType.status} ${nonProjType.rawText}`);
      }
      const nonProjAct = await pm.request<any>(
        'GET',
        '/api/audit-logs?action=user.created'
      );
      if (
        nonProjAct.status !== 200 ||
        nonProjAct.data?.total !== 0 ||
        (nonProjAct.data?.items?.length ?? -1) !== 0
      ) {
        failures.push(`PM action=user.created: HTTP ${nonProjAct.status} ${nonProjAct.rawText}`);
      }
      reporter.record({
        id: 'TEST-19A-02',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Audit Log API PM project scoping & 404 isolation',
        actual: failures.join(' | '),
      });
    }
  }

  // ── TEST-19A-03 ──────────────────────────────────────────────────────────────
  {
    const over366From = addDaysYmd(todayKtm, -400);
    const revFrom = addDaysYmd(todayKtm, -1);
    const revTo = addDaysYmd(todayKtm, -10);
    const invalidFeb = `${currentYear}-02-31`;

    const checks = [
      {
        label: 'offset=0&limit=50',
        path: '/api/audit-logs?offset=0&limit=50',
        expectStatus: 200,
      },
      {
        label: 'limit=101',
        path: '/api/audit-logs?limit=101',
        expectStatus: 400,
      },
      {
        label: `invalid date ${invalidFeb}`,
        path: `/api/audit-logs?from=${invalidFeb}&to=${todayKtm}`,
        expectStatus: 400,
      },
      {
        label: 'to < from',
        path: `/api/audit-logs?from=${revFrom}&to=${revTo}`,
        expectStatus: 400,
      },
      {
        label: '>366 days',
        path: `/api/audit-logs?from=${over366From}&to=${todayKtm}`,
        expectStatus: 400,
      },
      {
        label: 'empty action=',
        path: '/api/audit-logs?action=',
        expectStatus: 400,
      },
      {
        label: 'invalid projectId',
        path: '/api/audit-logs?projectId=not-a-uuid',
        expectStatus: 400,
      },
      {
        label: 'default 30d',
        path: '/api/audit-logs',
        expectStatus: 200,
      },
    ];

    const failures: string[] = [];
    for (const c of checks) {
      const res = await admin.request<any>('GET', c.path);
      if (res.status !== c.expectStatus) {
        failures.push(`${c.label}: expected ${c.expectStatus}, got ${res.status} ${res.rawText}`);
      } else if (c.expectStatus === 400 && res.data?.error !== 'validation_error') {
        failures.push(`${c.label}: expected validation_error, got ${res.rawText}`);
      }
    }

    reporter.record({
      id: 'TEST-19A-03',
      suite,
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'Audit Log API query validation & dynamic Asia/Kathmandu date bounds',
      actual: failures.join(' | '),
    });
  }

  // ── TEST-19A-04 ──────────────────────────────────────────────────────────────
  {
    const adminItems: any[] = adminLogsRes.data?.items ?? [];
    const pmItems: any[] = pmLogsRes.data?.items ?? [];
    const seededRowInAdmin = adminItems.find((i) => i.id === seededNullActorAuditId);
    const seededRowInPm = pmItems.find((i) => i.id === seededNullActorAuditId);

    if (adminItems.length === 0 || pmItems.length === 0 || !seededRowInAdmin || !seededRowInPm) {
      reporter.record({
        id: 'TEST-19A-04',
        suite,
        status: 'BLOCKED',
        summary: 'Audit Log API privacy & snapshot allow-list sanitization (uses SEEDED FIXTURE null-actor row)',
        actual:
          `Required data missing in imac_qa (Condition 3): adminItems=${adminItems.length}, ` +
          `pmItems=${pmItems.length}, seededNullActorInAdmin=${Boolean(seededRowInAdmin)}, seededNullActorInPm=${Boolean(seededRowInPm)}.`,
      });
    } else {
      const failures: string[] = [];
      for (const item of adminItems) {
        for (const snap of [item.beforeSnapshot, item.afterSnapshot]) {
          if (snap && typeof snap === 'object') {
            for (const bad of SENSITIVE_SNAPSHOT_KEYS) {
              if (bad in snap) failures.push(`admin snapshot leaked "${bad}"`);
            }
          }
        }
        const actorKeys = Object.keys(item.actor ?? {}).sort();
        if (actorKeys.join(',') !== 'displayName,id,username') {
          failures.push(`unexpected actor keys: ${actorKeys.join(',')}`);
        }
      }
      for (const item of pmItems) {
        for (const snap of [item.beforeSnapshot, item.afterSnapshot]) {
          if (snap && typeof snap === 'object') {
            for (const bad of [...SENSITIVE_SNAPSHOT_KEYS, ...PM_STRIPPED_ADMIN_KEYS]) {
              if (bad in snap) failures.push(`PM snapshot leaked "${bad}"`);
            }
          }
        }
      }
      if (
        seededRowInAdmin.actor?.username !== 'deleted' ||
        seededRowInAdmin.actor?.displayName !== 'Deleted User'
      ) {
        failures.push(
          `SEEDED FIXTURE null-actor fallback mismatch in admin response: ${JSON.stringify(seededRowInAdmin.actor)}`
        );
      }
      if (
        seededRowInPm.actor?.username !== 'deleted' ||
        seededRowInPm.actor?.displayName !== 'Deleted User'
      ) {
        failures.push(
          `SEEDED FIXTURE null-actor fallback mismatch in PM response: ${JSON.stringify(seededRowInPm.actor)}`
        );
      }
      reporter.record({
        id: 'TEST-19A-04',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Audit Log API privacy & snapshot allow-list sanitization (null-actor verified via SEEDED FIXTURE)',
        actual:
          failures.length === 0
            ? `Verified on adminItems=${adminItems.length}, pmItems=${pmItems.length}; null-actor checked via SEEDED FIXTURE (${seededNullActorAuditId}).`
            : failures.join(' | '),
      });
    }
  }

  // ── TEST-19A-05 ──────────────────────────────────────────────────────────────
  {
    const beforeRes = await admin.request<any>('GET', '/api/audit-logs?limit=1');
    const beforeTotal = beforeRes.data?.total;
    const failures: string[] = [];

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const res = await admin.request<any>(method, '/api/audit-logs', {});
      if (res.status !== 404 && res.status !== 405) {
        failures.push(`${method} /api/audit-logs: expected 404/405, got ${res.status} ${res.rawText}`);
      }
    }

    const afterRes = await admin.request<any>('GET', '/api/audit-logs?limit=1');
    if (afterRes.data?.total !== beforeTotal) {
      failures.push(`Audit total changed on read: before=${beforeTotal}, after=${afterRes.data?.total}`);
    }

    reporter.record({
      id: 'TEST-19A-05',
      suite,
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'Audit Log API read-only invariant (404/405 on mutations, no read audit entry)',
      actual: failures.join(' | '),
    });
  }

  // ── TEST-19A-FIX-01 ──────────────────────────────────────────────────────────
  {
    const cases = [
      `from=${todayKtm}&from=${todayKtm}`,
      `to=${todayKtm}&to=${todayKtm}`,
      `actorUserId=${admin.user?.id ?? managedProjectId}&actorUserId=${managedProjectId}`,
      `action=auth.login.success&action=project.created`,
      `entityType=User&entityType=project`,
      `projectId=${managedProjectId}&projectId=${managedProjectId}`,
      `limit=10&limit=20`,
      `offset=0&offset=10`,
      `from[nested]=${todayKtm}`,
    ];
    const failures: string[] = [];
    for (const qs of cases) {
      const res = await admin.request<any>('GET', `/api/audit-logs?${qs}`);
      if (res.status !== 400 || res.data?.error !== 'validation_error') {
        failures.push(`?${qs}: expected 400 validation_error, got ${res.status} ${res.rawText}`);
      }
    }

    reporter.record({
      id: 'TEST-19A-FIX-01',
      suite,
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'Audit Log API rejects duplicate array & nested object query params with 400',
      actual: failures.join(' | '),
    });
  }

  // ── TEST-19A-FIX-02 ──────────────────────────────────────────────────────────
  {
    const pmItems: any[] = pmLogsRes.data?.items ?? [];
    if (pmItems.length === 0) {
      reporter.record({
        id: 'TEST-19A-FIX-02',
        suite,
        status: 'BLOCKED',
        summary: 'Audit Log API PM isolation from WorkLogDay / work_log.* rows',
        actual: 'Vacuous check avoided (Condition 3): demo_pm GET /api/audit-logs returned 0 items in imac_qa.',
      });
    } else {
      const failures: string[] = [];
      for (const item of pmItems) {
        if (item.entityType === 'WorkLogDay' || String(item.action).startsWith('work_log.')) {
          failures.push(`Leaked work_log row to PM: ${item.action} (${item.entityType})`);
        }
      }
      const wtRes = await pm.request<any>('GET', '/api/audit-logs?entityType=WorkLogDay');
      if (wtRes.status !== 200 || wtRes.data?.total !== 0 || wtRes.data?.items?.length !== 0) {
        failures.push(`?entityType=WorkLogDay: ${wtRes.status} ${wtRes.rawText}`);
      }
      const waRes = await pm.request<any>(
        'GET',
        '/api/audit-logs?action=work_log.edited_after_submit'
      );
      if (waRes.status !== 200 || waRes.data?.total !== 0 || waRes.data?.items?.length !== 0) {
        failures.push(`?action=work_log.edited_after_submit: ${waRes.status} ${waRes.rawText}`);
      }
      reporter.record({
        id: 'TEST-19A-FIX-02',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Audit Log API PM isolation from WorkLogDay / work_log.* rows',
        actual: failures.join(' | '),
      });
    }
  }

  // ── TEST-19A-FIX-03 ──────────────────────────────────────────────────────────
  {
    const failures: string[] = [];
    for (const [label, client] of [
      ['demo_dev', dev],
      ['demo_hr', hr],
      ['demo_viewer', viewer],
    ] as const) {
      const res = await client.request<any>('GET', '/api/audit-logs');
      if (res.status !== 403 || res.data?.error !== 'forbidden') {
        failures.push(`${label}: expected 403 forbidden, got ${res.status} ${res.rawText}`);
      }
    }
    reporter.record({
      id: 'TEST-19A-FIX-03',
      suite,
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'Audit Log API fail-closed 403 for employee, hr_admin, and viewer',
      actual: failures.join(' | '),
    });
  }

  // ── LIVE-19A-01 ──────────────────────────────────────────────────────────────
  {
    if (!managedProjectId) {
      reporter.record({
        id: 'LIVE-19A-01',
        suite,
        status: 'BLOCKED',
        summary: 'Live Postgres PM ANY($1) audit log array binding',
        actual: 'Missing managed fixture project in imac_qa.',
      });
    } else {
      const ok =
        pmLogsRes.status === 200 &&
        Array.isArray(pmLogsRes.data?.items) &&
        typeof pmLogsRes.data?.total === 'number' &&
        typeof pmLogsRes.data?.limit === 'number' &&
        typeof pmLogsRes.data?.offset === 'number';
      reporter.record({
        id: 'LIVE-19A-01',
        suite,
        status: ok ? 'PASS' : 'FAIL',
        summary: 'Live Postgres PM ANY($1) audit log array binding',
        actual: ok ? '' : `HTTP ${pmLogsRes.status} ${pmLogsRes.rawText}`,
      });
    }
  }

  // ── LIVE-19A-02 ──────────────────────────────────────────────────────────────
  {
    if (!managedProjectId || !unmanagedProjectId) {
      reporter.record({
        id: 'LIVE-19A-02',
        suite,
        status: 'BLOCKED',
        summary: 'Live Postgres PM projectId filter, unmanaged 404 & duplicate param 400',
        actual: `Missing managed (${managedProjectId}) or unmanaged (${unmanagedProjectId}) fixture project.`,
      });
    } else {
      const failures: string[] = [];
      const mRes = await pm.request<any>(
        'GET',
        `/api/audit-logs?projectId=${managedProjectId}`
      );
      if (
        mRes.status !== 200 ||
        !Array.isArray(mRes.data?.items) ||
        mRes.data.items.length === 0
      ) {
        failures.push(`managed fixture projectId: HTTP ${mRes.status} items=${mRes.data?.items?.length ?? 'none'} ${mRes.rawText}`);
      }
      const uRes = await pm.request<any>(
        'GET',
        `/api/audit-logs?projectId=${unmanagedProjectId}`
      );
      if (uRes.status !== 404 || uRes.data?.error !== 'not_found') {
        failures.push(`unmanaged fixture projectId: expected 404, got ${uRes.status} ${uRes.rawText}`);
      }
      const dupRes = await pm.request<any>(
        'GET',
        `/api/audit-logs?from=${todayKtm}&from=${todayKtm}`
      );
      if (dupRes.status !== 400 || dupRes.data?.error !== 'validation_error') {
        failures.push(`duplicate from: expected 400, got ${dupRes.status} ${dupRes.rawText}`);
      }
      reporter.record({
        id: 'LIVE-19A-02',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Live Postgres PM projectId filter, unmanaged 404 & duplicate param 400',
        actual: failures.join(' | '),
      });
    }
  }

  // ── LIVE-19A-04 ──────────────────────────────────────────────────────────────
  {
    const failures: string[] = [];
    for (const [label, client] of [
      ['demo_dev', dev],
      ['demo_hr', hr],
      ['demo_viewer', viewer],
    ] as const) {
      const res = await client.request<any>('GET', '/api/audit-logs');
      if (res.status !== 403 || res.data?.error !== 'forbidden') {
        failures.push(`${label}: expected 403 forbidden, got ${res.status} ${res.rawText}`);
      }
    }
    reporter.record({
      id: 'LIVE-19A-04',
      suite,
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'Live Postgres non-manager/non-admin 403 rejection on GET /api/audit-logs',
      actual: failures.join(' | '),
    });
  }
}
