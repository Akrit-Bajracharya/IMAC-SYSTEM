import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { addDaysYmd, getKathmanduTodayStr } from '../lib/httpClient.js';
import type { PilotContext } from './phase1-readonly.js';
import type { PilotReporter } from '../lib/reporter.js';

// Guard at top of file BEFORE any dynamic DB import (Condition 1).
assertQaDatabaseUrl();

const FORBIDDEN_PRIVACY_KEYS = [
  'description',
  'body',
  'message',
  'note',
  'password',
  'passwordHash',
  'token',
];

function findForbiddenKeys(rows: Array<{ beforeSnapshot: unknown; afterSnapshot: unknown }>): string[] {
  const hits: string[] = [];
  for (const row of rows) {
    for (const [side, snap] of [
      ['beforeSnapshot', row.beforeSnapshot],
      ['afterSnapshot', row.afterSnapshot],
    ] as const) {
      if (snap && typeof snap === 'object' && !Array.isArray(snap)) {
        const rec = snap as Record<string, unknown>;
        for (const k of FORBIDDEN_PRIVACY_KEYS) {
          if (k in rec) {
            hits.push(`${side}.${k}`);
          }
        }
      }
    }
  }
  return Array.from(new Set(hits));
}

function hasSnapshotContent(snap: unknown): boolean {
  return Boolean(
    snap &&
      typeof snap === 'object' &&
      !Array.isArray(snap) &&
      Object.keys(snap as Record<string, unknown>).length > 0
  );
}

export async function runPhase1MutatingTests(
  ctx: PilotContext,
  reporter: PilotReporter
): Promise<void> {
  assertQaDatabaseUrl();
  const { db } = await import('../../apps/api/src/db.js');

  const suite = 'Phase 1 (Mutating)' as const;
  const { admin, pm, dev } = ctx.sessions;
  const todayKtm = getKathmanduTodayStr();

  // Discover a project where demo_pm is manager AND demo_dev is an active writer.
  const devProjectsRes = await dev.request<any>('GET', '/api/projects?limit=100');
  const devProjects: Array<{ id: string; name: string }> = Array.isArray(devProjectsRes.data?.items)
    ? devProjectsRes.data.items
    : Array.isArray(devProjectsRes.data)
      ? devProjectsRes.data
      : [];

  let sharedManagedProjectId: string | null = null;
  for (const p of devProjects) {
    const pmDetail = await pm.request<any>('GET', `/api/projects/${p.id}`);
    if (pmDetail.status !== 200) continue;
    const members: Array<{ userId: string; projectRole: string }> =
      pmDetail.data?.members ?? [];
    const pmIsMgr = members.some(
      (m) => m.userId === pm.user?.id && m.projectRole === 'manager'
    );
    const devIsWriter = members.some(
      (m) =>
        m.userId === dev.user?.id &&
        (m.projectRole === 'member' || m.projectRole === 'manager')
    );
    if (pmIsMgr && devIsWriter) {
      sharedManagedProjectId = p.id;
      break;
    }
  }

  const managedProjectId = ctx.fixtures.managedProjectId;

  // ── LIVE-19A-03 ──────────────────────────────────────────────────────────────
  {
    const rolesRes = await dev.request<any>('GET', '/api/work-roles/my-roles');
    const roles: Array<{ id: string }> = Array.isArray(rolesRes.data) ? rolesRes.data : [];
    const workRoleId = roles[0]?.id ?? null;

    let unloggedDate: string | null = null;
    for (let offset = 0; offset >= -25; offset--) {
      const candidate = addDaysYmd(todayKtm, offset);
      const dayRes = await dev.request<any>(
        'GET',
        `/api/work-logs/by-date?date=${candidate}`
      );
      if (dayRes.status === 200 && dayRes.data?.workLog === null) {
        unloggedDate = candidate;
        break;
      }
    }

    if (!sharedManagedProjectId || !workRoleId || !unloggedDate) {
      reporter.record({
        id: 'LIVE-19A-03',
        suite,
        status: 'BLOCKED',
        summary: 'Live Postgres project-linked work_log.edited_after_submit never leaks to PM',
        actual: `Missing prerequisite in imac_qa: sharedManagedProjectId=${sharedManagedProjectId}, workRoleId=${workRoleId}, unloggedDate=${unloggedDate}.`,
      });
    } else {
      const createWl = await dev.request<any>('POST', '/api/work-logs', {
        date: unloggedDate,
        entries: [
          {
            workRoleId,
            hours: 8,
            description: 'QA live leak probe initial',
            projectId: sharedManagedProjectId,
            taskId: null,
          },
        ],
      });
      const wlId: string | undefined = createWl.data?.workLog?.id;
      const submitWl = wlId
        ? await dev.request<any>('POST', `/api/work-logs/${wlId}/submit`, {})
        : null;
      const patchWl = wlId
        ? await dev.request<any>('PATCH', `/api/work-logs/${wlId}`, {
            entries: [
              {
                workRoleId,
                hours: 7.5,
                description: 'QA live leak probe edited after submit',
                projectId: sharedManagedProjectId,
                taskId: null,
              },
            ],
          })
        : null;

      if (
        (createWl.status !== 200 && createWl.status !== 201) ||
        !wlId ||
        submitWl?.status !== 200 ||
        patchWl?.status !== 200
      ) {
        reporter.record({
          id: 'LIVE-19A-03',
          suite,
          status: 'FAIL',
          summary: 'Live Postgres project-linked work_log.edited_after_submit never leaks to PM',
          actual: `Setup failed: create=${createWl.status} ${createWl.rawText}, submit=${submitWl?.status}, patch=${patchWl?.status} ${patchWl?.rawText}`,
        });
      } else {
        const pmAudit = await pm.request<any>('GET', '/api/audit-logs?limit=100');
        const adminAudit = await admin.request<any>(
          'GET',
          '/api/audit-logs?action=work_log.edited_after_submit&limit=100'
        );
        const pmItems: any[] = pmAudit.data?.items ?? [];
        const adminItems: any[] = adminAudit.data?.items ?? [];

        if (pmItems.length === 0) {
          reporter.record({
            id: 'LIVE-19A-03',
            suite,
            status: 'BLOCKED',
            summary: 'Live Postgres project-linked work_log.edited_after_submit never leaks to PM',
            actual: 'Vacuous check avoided (Condition 3): demo_pm audit list was empty.',
          });
        } else {
          const adminHasRow = adminItems.some(
            (i) => i.entityId === wlId && i.action === 'work_log.edited_after_submit'
          );
          const pmLeaked = pmItems.some(
            (i) => i.entityId === wlId || String(i.action).startsWith('work_log.')
          );

          const ok = adminHasRow && !pmLeaked;
          reporter.record({
            id: 'LIVE-19A-03',
            suite,
            status: ok ? 'PASS' : 'FAIL',
            summary: 'Live Postgres project-linked work_log.edited_after_submit never leaks to PM',
            actual: ok
              ? ''
              : `adminHasRow=${adminHasRow}, pmLeaked=${pmLeaked}, pmCount=${pmItems.length}`,
          });
        }
      }
    }
  }

  // ── LIVE-19A-05 ──────────────────────────────────────────────────────────────
  {
    const sensitiveTaskDesc = 'Confidential task body with sensitive implementation notes';
    const sensitiveMsgBody = 'Confidential project message body for audit privacy check';

    const taskRes = await pm.request<any>(
      'POST',
      `/api/projects/${managedProjectId}/tasks`,
      {
        title: 'QA Privacy Audit Probe Task',
        description: sensitiveTaskDesc,
        dueDate: addDaysYmd(todayKtm, 7),
      }
    );
    const msgRes = await pm.request<any>(
      'POST',
      `/api/projects/${managedProjectId}/messages`,
      { body: sensitiveMsgBody }
    );
    const taskId: string | undefined = taskRes.data?.id;

    if (taskRes.status !== 201 || !taskId || msgRes.status !== 201) {
      reporter.record({
        id: 'LIVE-19A-05',
        suite,
        status: 'FAIL',
        summary: 'Live Postgres task & message audit snapshot omits sensitive description/body',
        actual: `task=${taskRes.status} ${taskRes.rawText}, msg=${msgRes.status} ${msgRes.rawText}`,
      });
    } else {
      const pmAudit = await pm.request<any>('GET', '/api/audit-logs?limit=50');
      const items: any[] = pmAudit.data?.items ?? [];
      const taskEntry = items.find(
        (i) => i.entityId === taskId && i.action === 'task.created'
      );
      const serialized = JSON.stringify(items);

      if (items.length === 0 || !taskEntry) {
        reporter.record({
          id: 'LIVE-19A-05',
          suite,
          status: 'FAIL',
          summary: 'Live Postgres task & message audit snapshot omits sensitive description/body',
          actual: `Expected task.created entry for ${taskId} in PM audit logs; got ${pmAudit.status} items=${items.length}`,
        });
      } else {
        const leaked =
          serialized.includes(sensitiveTaskDesc) ||
          serialized.includes(sensitiveMsgBody) ||
          'description' in (taskEntry.afterSnapshot ?? {}) ||
          'body' in (taskEntry.afterSnapshot ?? {}) ||
          'message' in (taskEntry.afterSnapshot ?? {}) ||
          'note' in (taskEntry.afterSnapshot ?? {});

        reporter.record({
          id: 'LIVE-19A-05',
          suite,
          status: !leaked ? 'PASS' : 'FAIL',
          summary: 'Live Postgres task & message audit snapshot omits sensitive description/body',
          actual: !leaked ? '' : `Leaked private text in ${JSON.stringify(taskEntry)}`,
        });
      }
    }
  }

  // ── TEST-DB-01 (Rewritten requirement-based assertions) ──────────────────────
  let disposableProjectId: string | null = null;
  {
    const startDate = todayKtm;
    const targetDate = addDaysYmd(todayKtm, 14);
    const secretProjectDesc = 'QA DB-01 private project description';
    const createRes = await pm.request<any>('POST', '/api/projects', {
      name: `QA DB-01 Project ${todayKtm}`,
      description: secretProjectDesc,
      startDate,
      targetDate,
    });
    disposableProjectId = createRes.data?.id ?? null;

    if (createRes.status !== 201 || !disposableProjectId) {
      reporter.record({
        id: 'TEST-DB-01',
        suite,
        status: 'FAIL',
        summary: 'Project lifecycle append-only AuditLog entries and snapshot privacy',
        actual: `POST /api/projects failed: ${createRes.status} ${createRes.rawText}`,
      });
    } else if (!dev.user?.id) {
      reporter.record({
        id: 'TEST-DB-01',
        suite,
        status: 'BLOCKED',
        summary: 'Project lifecycle append-only AuditLog entries and snapshot privacy',
        actual: 'demo_dev user id missing; cannot run member add/remove lifecycle.',
      });
    } else {
      const updRes = await pm.request('PATCH', `/api/projects/${disposableProjectId}`, {
        name: `QA DB-01 Project Updated ${todayKtm}`,
      });
      const stRes = await pm.request('POST', `/api/projects/${disposableProjectId}/status`, {
        status: 'at_risk',
        reason: 'QA status change audit check',
      });
      const addRes = await pm.request('POST', `/api/projects/${disposableProjectId}/members`, {
        userId: dev.user.id,
        projectRole: 'member',
      });
      const remRes = await pm.request(
        'DELETE',
        `/api/projects/${disposableProjectId}/members/${dev.user.id}`
      );

      const dbRows = await db.auditLog.findMany({
        where: {
          entityId: disposableProjectId,
          entityType: { equals: 'project', mode: 'insensitive' },
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          beforeSnapshot: true,
          afterSnapshot: true,
        },
      });

      const failures: string[] = [];
      for (const [label, r] of [
        ['PATCH project', updRes],
        ['POST status', stRes],
        ['POST member', addRes],
        ['DELETE member', remRes],
      ] as const) {
        if (r.status < 200 || r.status >= 300) {
          failures.push(`${label} returned HTTP ${r.status}: ${r.rawText}`);
        }
      }

      if (dbRows.length !== 5) {
        failures.push(`Expected 5 AuditLog rows (create, update, status, member add, member remove), found ${dbRows.length}`);
      }

      // Check each lifecycle row has sensible action & snapshots showing what changed
      const hasCreate = dbRows.some(
        (r) => r.action.includes('create') && hasSnapshotContent(r.afterSnapshot)
      );
      const hasUpdate = dbRows.some(
        (r) =>
          r.action.includes('update') &&
          hasSnapshotContent(r.beforeSnapshot) &&
          hasSnapshotContent(r.afterSnapshot)
      );
      const hasStatus = dbRows.some(
        (r) =>
          r.action.includes('status') &&
          hasSnapshotContent(r.beforeSnapshot) &&
          hasSnapshotContent(r.afterSnapshot)
      );
      const hasMemberAdd = dbRows.some(
        (r) =>
          r.action.includes('member') &&
          r.action.includes('add') &&
          hasSnapshotContent(r.afterSnapshot)
      );
      const hasMemberRemove = dbRows.some(
        (r) =>
          r.action.includes('member') &&
          r.action.includes('remove') &&
          hasSnapshotContent(r.beforeSnapshot)
      );

      if (!hasCreate) failures.push('Missing sensible project create audit row with afterSnapshot');
      if (!hasUpdate) failures.push('Missing sensible project update audit row with before/after snapshots');
      if (!hasStatus) failures.push('Missing sensible project status-change audit row with before/after snapshots');
      if (!hasMemberAdd) failures.push('Missing sensible member add audit row with afterSnapshot');
      if (!hasMemberRemove) failures.push('Missing sensible member remove audit row with beforeSnapshot');

      const forbiddenHits = findForbiddenKeys(dbRows);
      if (forbiddenHits.length > 0) {
        failures.push(`Forbidden snapshot key(s) present: [${forbiddenHits.join(', ')}]`);
      }
      if (JSON.stringify(dbRows).includes(secretProjectDesc)) {
        failures.push('Secret project description value appeared in AuditLog snapshot');
      }

      const assessment =
        forbiddenHits.some((k) => k.endsWith('.description'))
          ? 'Code issue: project.updated logs raw description in beforeSnapshot/afterSnapshot (apps/api/src/routes/projects.ts).'
          : '';

      reporter.record({
        id: 'TEST-DB-01',
        suite,
        status: failures.length === 0 ? 'PASS' : 'FAIL',
        summary: 'Project lifecycle append-only AuditLog entries and snapshot privacy',
        actual:
          failures.length === 0
            ? ''
            : `${failures.join(' ; ')}${assessment ? ` | ${assessment}` : ''} | Actual rows: ${JSON.stringify(dbRows)}`,
      });
    }
  }

  // ── TEST-DB-02 (Rewritten requirement-based assertions + DELETE diagnostic) ──
  {
    const targetProjectId = disposableProjectId ?? managedProjectId;
    if (!targetProjectId) {
      reporter.record({
        id: 'TEST-DB-02',
        suite,
        status: 'BLOCKED',
        summary: 'Task lifecycle append-only AuditLog entries and privacy',
        actual: 'No managed project available for task lifecycle creation.',
      });
    } else {
      const secretTaskDesc = 'QA secret task description never in AuditLog';
      const secretCommentBody = 'QA secret comment body never in AuditLog';

      // Create root task (unassigned first so assign is an explicit mutation too) and prereq task
      const t1 = await pm.request<any>('POST', `/api/projects/${targetProjectId}/tasks`, {
        title: 'QA DB-02 Root Task',
        description: secretTaskDesc,
      });
      const t2 = await pm.request<any>('POST', `/api/projects/${targetProjectId}/tasks`, {
        title: 'QA DB-02 Prereq Task',
      });
      const t1Id: string | undefined = t1.data?.id;
      const t2Id: string | undefined = t2.data?.id;

      if (t1.status !== 201 || t2.status !== 201 || !t1Id || !t2Id) {
        reporter.record({
          id: 'TEST-DB-02',
          suite,
          status: 'FAIL',
          summary: 'Task lifecycle append-only AuditLog entries and privacy',
          actual: `Task create failed: t1=${t1.status} ${t1.rawText}, t2=${t2.status} ${t2.rawText}`,
        });
      } else {
        // Update title, assign user, add/remove dependency, create/edit/delete comment, delete root task
        await pm.request('PATCH', `/api/projects/${targetProjectId}/tasks/${t1Id}`, {
          title: 'QA DB-02 Root Task Updated',
        });
        await pm.request('PATCH', `/api/projects/${targetProjectId}/tasks/${t1Id}`, {
          assigneeUserId: pm.user?.id,
        });
        await pm.request(
          'POST',
          `/api/projects/${targetProjectId}/tasks/${t1Id}/dependencies`,
          { dependsOnTaskId: t2Id }
        );
        await pm.request(
          'DELETE',
          `/api/projects/${targetProjectId}/tasks/${t1Id}/dependencies/${t2Id}`
        );
        const c1 = await pm.request<any>(
          'POST',
          `/api/projects/${targetProjectId}/tasks/${t1Id}/comments`,
          { body: secretCommentBody }
        );
        const c1Id: string | undefined = c1.data?.id;
        if (c1Id) {
          await pm.request(
            'PATCH',
            `/api/projects/${targetProjectId}/tasks/${t1Id}/comments/${c1Id}`,
            { body: `${secretCommentBody} edited` }
          );
          await pm.request(
            'DELETE',
            `/api/projects/${targetProjectId}/tasks/${t1Id}/comments/${c1Id}`
          );
        }

        // Condition 2: Record exact HTTP status & response body of root task DELETE
        const deleteRes = await pm.request<any>(
          'DELETE',
          `/api/projects/${targetProjectId}/tasks/${t1Id}`
        );

        // Condition 2: Explicitly query AuditLog for action = 'task.deleted' AND entityId = t1Id
        const deletedAuditRow = await db.auditLog.findFirst({
          where: {
            action: 'task.deleted',
            entityId: t1Id,
          },
          select: {
            id: true,
            action: true,
            entityType: true,
            entityId: true,
            actorUserId: true,
            beforeSnapshot: true,
            afterSnapshot: true,
            createdAt: true,
          },
        });

        const dbRows = await db.auditLog.findMany({
          where: {
            OR: [
              { entityId: t1Id },
              ...(c1Id ? [{ entityId: c1Id }] : []),
            ],
          },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            action: true,
            entityType: true,
            entityId: true,
            beforeSnapshot: true,
            afterSnapshot: true,
          },
        });

        const deleteEvidence =
          `DELETE /api/projects/${targetProjectId}/tasks/${t1Id} -> HTTP ${deleteRes.status} body=${deleteRes.rawText}; ` +
          `AuditLog(action='task.deleted', entityId='${t1Id}')=${deletedAuditRow ? JSON.stringify(deletedAuditRow) : 'NO ROW'}`;

        if (!deletedAuditRow) {
          reporter.record({
            id: 'TEST-DB-02',
            suite,
            status: 'FAIL',
            summary: 'Task lifecycle append-only AuditLog entries and privacy',
            actual: `task deletion wrote no audit row | ${deleteEvidence} | All rows for t1/c1: ${JSON.stringify(dbRows)}`,
          });
        } else {
          const failures: string[] = [];

          const taskRows = dbRows.filter((r) => r.entityId === t1Id);
          const commentRows = c1Id ? dbRows.filter((r) => r.entityId === c1Id) : [];

          const hasTaskCreate = taskRows.some(
            (r) =>
              r.entityType.toLowerCase() === 'task' &&
              r.action.includes('create') &&
              hasSnapshotContent(r.afterSnapshot)
          );
          const hasTaskUpdate = taskRows.some(
            (r) =>
              r.entityType.toLowerCase() === 'task' &&
              r.action.includes('update') &&
              (hasSnapshotContent(r.beforeSnapshot) || hasSnapshotContent(r.afterSnapshot))
          );
          const hasTaskAssign = taskRows.some(
            (r) =>
              r.entityType.toLowerCase() === 'task' &&
              (r.action.includes('assign') ||
                JSON.stringify(r.afterSnapshot ?? {}).includes('assigneeUserId'))
          );
          const hasDepAdd = taskRows.some(
            (r) =>
              r.entityType.toLowerCase() === 'task' &&
              r.action.includes('dependency') &&
              r.action.includes('add') &&
              hasSnapshotContent(r.afterSnapshot)
          );
          const hasDepRemove = taskRows.some(
            (r) =>
              r.entityType.toLowerCase() === 'task' &&
              r.action.includes('dependency') &&
              r.action.includes('remove') &&
              hasSnapshotContent(r.beforeSnapshot)
          );
          const hasTaskDelete = hasSnapshotContent(deletedAuditRow.beforeSnapshot);

          const hasCommentCreate = commentRows.some(
            (r) => r.entityType.toLowerCase() === 'comment' && r.action.includes('create')
          );
          const hasCommentEdit = commentRows.some(
            (r) => r.entityType.toLowerCase() === 'comment' && r.action.includes('edit')
          );
          const hasCommentDelete = commentRows.some(
            (r) => r.entityType.toLowerCase() === 'comment' && r.action.includes('delete')
          );

          if (!hasTaskCreate) failures.push('Missing task create AuditLog row');
          if (!hasTaskUpdate) failures.push('Missing task update AuditLog row');
          if (!hasTaskAssign) failures.push('Missing task assign AuditLog row');
          if (!hasDepAdd) failures.push('Missing dependency add AuditLog row');
          if (!hasDepRemove) failures.push('Missing dependency remove AuditLog row');
          if (!hasTaskDelete) failures.push('task.deleted missing beforeSnapshot');
          if (!hasCommentCreate) failures.push('Missing comment create AuditLog row');
          if (!hasCommentEdit) failures.push('Missing comment edit AuditLog row');
          if (!hasCommentDelete) failures.push('Missing comment delete AuditLog row');

          const forbiddenHits = findForbiddenKeys(dbRows);
          if (forbiddenHits.length > 0) {
            failures.push(`Forbidden snapshot key(s) present: [${forbiddenHits.join(', ')}]`);
          }
          const rawJson = JSON.stringify(dbRows);
          if (rawJson.includes(secretTaskDesc)) {
            failures.push('Task description value leaked into AuditLog');
          }
          if (rawJson.includes(secretCommentBody)) {
            failures.push('Comment body value leaked into AuditLog');
          }

          reporter.record({
            id: 'TEST-DB-02',
            suite,
            status: failures.length === 0 ? 'PASS' : 'FAIL',
            summary: 'Task lifecycle append-only AuditLog entries and privacy',
            actual:
              failures.length === 0
                ? deleteEvidence
                : `${failures.join(' ; ')} | ${deleteEvidence} | Rows: ${JSON.stringify(dbRows)}`,
          });
        }
      }
    }
  }
}
