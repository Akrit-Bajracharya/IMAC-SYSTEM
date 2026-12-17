import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { Batch3Context } from './reportScoping.js';

// Guard at top of file before any other action.
assertQaDatabaseUrl();

function snapshotHasForbiddenKeysOrText(
  snapshot: unknown,
  forbiddenTexts: string[]
): string[] {
  const issues: string[] = [];
  if (snapshot === null || snapshot === undefined) return issues;

  const serialized = JSON.stringify(snapshot);
  for (const text of forbiddenTexts) {
    if (serialized.includes(text)) {
      issues.push(`found submitted note text "${text}"`);
    }
  }

  function walk(node: unknown, pathPrefix: string): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, `${pathPrefix}[${idx}]`));
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (lower === 'note' || lower === 'description') {
        issues.push(`forbidden snapshot key "${pathPrefix}${k}"`);
      }
      walk(v, `${pathPrefix}${k}.`);
    }
  }

  walk(snapshot, '');
  return issues;
}

/**
 * Part 2: F-7 live proof + time-log lifecycle, author-only policy, and audit checks.
 *
 * Cited routes & permissions:
 * - POST /api/projects/:id/time-logs (`apps/api/src/routes/projects.ts:42`, `timeLogs.ts:36-200`,
 *   advisory lock `$executeRaw` at `timeLogs.ts:123`, `timeLog:write` at `permissions.ts:116`)
 * - PATCH /api/projects/:id/time-logs/:timeLogId (`timeLogs.ts:325-495`, lock at `L411`, author-only at `L374-379`)
 * - DELETE /api/projects/:id/time-logs/:timeLogId (`timeLogs.ts:504-571`, author-only at `L541-546`)
 * - Audit snapshots omit `note` (`timeLogs.ts:167-182, 458-476, 553-566`, `auditLogs.ts:20, 67-68, 92`)
 */
export async function runBatch3TimeLogTests(
  ctx: Batch3Context,
  reporter: PilotReporter
): Promise<void> {
  const suite = 'Time Logs / F-7 Live Proof (Part 2)';
  const { timeLogFixture } = ctx.fixtures;
  const { admin, pm, designer } = ctx.sessions;

  if (!timeLogFixture || timeLogFixture.status !== 'ready' || !timeLogFixture.projectId || !timeLogFixture.taskId || !timeLogFixture.workDate) {
    const reason = timeLogFixture?.reason ?? 'Time log disposable fixture unavailable';
    for (const id of [
      'TEST-F7-TIMELOG-CREATE',
      'TEST-F7-TIMELOG-EDIT',
      'TEST-TIMELOG-AUTHOR-ONLY',
      'TEST-TIMELOG-DELETE',
      'TEST-TIMELOG-AUDIT',
    ]) {
      reporter.record({
        id,
        suite,
        status: 'BLOCKED',
        summary: 'Verify time log lifecycle & F-7 advisory lock on imac_qa',
        actual: reason,
      });
    }
    return;
  }

  const { projectId, taskId, workDate } = timeLogFixture;
  const createNote = 'QA FIXTURES secret create note';
  const editNote = 'QA FIXTURES secret updated description';

  let timeLogId: string | null = null;

  // ── 1. TEST-F7-TIMELOG-CREATE (expect 201) ─────────────────────────────────
  {
    const createRes = await designer.request<{
      id?: string;
      hours?: number | string;
      error?: string;
      message?: string;
    }>('POST', `/api/projects/${projectId}/time-logs`, {
      taskId,
      workDate,
      hours: 0.5,
      note: createNote,
    });

    if (createRes.status === 201 && createRes.data?.id && Number(createRes.data.hours) === 0.5) {
      timeLogId = createRes.data.id;
      reporter.record({
        id: 'TEST-F7-TIMELOG-CREATE',
        suite,
        status: 'PASS',
        summary: 'demo_designer creates time log cleanly via $executeRaw advisory lock (F-7 live)',
        actual: `POST /api/projects/${projectId}/time-logs -> 201 (timeLogId=${timeLogId}, workDate=${workDate}, hours=0.5)`,
      });
    } else {
      reporter.record({
        id: 'TEST-F7-TIMELOG-CREATE',
        suite,
        status: 'FAIL',
        summary: 'demo_designer creates time log cleanly via $executeRaw advisory lock (F-7 live)',
        actual: `Expected HTTP 201 with hours=0.5, got HTTP ${createRes.status}: ${createRes.rawText}`,
      });
      for (const id of [
        'TEST-F7-TIMELOG-EDIT',
        'TEST-TIMELOG-AUTHOR-ONLY',
        'TEST-TIMELOG-DELETE',
        'TEST-TIMELOG-AUDIT',
      ]) {
        reporter.record({
          id,
          suite,
          status: 'BLOCKED',
          summary: 'Depends on TEST-F7-TIMELOG-CREATE',
          actual: 'Skipped/BLOCKED because time log creation failed',
        });
      }
      return;
    }
  }

  // ── 2. TEST-F7-TIMELOG-EDIT (expect 200) ───────────────────────────────────
  let editSucceeded = false;
  {
    const patchRes = await designer.request<{
      id?: string;
      hours?: number | string;
      error?: string;
      message?: string;
    }>('PATCH', `/api/projects/${projectId}/time-logs/${timeLogId}`, {
      hours: 1,
      note: editNote,
    });

    if (patchRes.status === 200 && patchRes.data?.id === timeLogId && Number(patchRes.data.hours) === 1) {
      editSucceeded = true;
      reporter.record({
        id: 'TEST-F7-TIMELOG-EDIT',
        suite,
        status: 'PASS',
        summary: 'demo_designer edits own time log cleanly via $executeRaw advisory lock (F-7 live)',
        actual: `PATCH /api/projects/${projectId}/time-logs/${timeLogId} -> 200 (hours=1)`,
      });
    } else {
      reporter.record({
        id: 'TEST-F7-TIMELOG-EDIT',
        suite,
        status: 'FAIL',
        summary: 'demo_designer edits own time log cleanly via $executeRaw advisory lock (F-7 live)',
        actual: `Expected HTTP 200 with hours=1, got HTTP ${patchRes.status}: ${patchRes.rawText}`,
      });
    }
  }

  // ── 3. TEST-TIMELOG-AUTHOR-ONLY (demo_pm & demo_admin refused with 403) ────
  {
    const policyRef =
      'policy: apps/api/src/routes/timeLogs.ts:374-379 (PATCH) and :541-546 (DELETE), permissions.ts:103-109';
    const authorChecks: Array<{
      label: string;
      run: () => Promise<{ status: number; rawText: string }>;
    }> = [
      {
        label: 'pm PATCH',
        run: () =>
          pm.request('PATCH', `/api/projects/${projectId}/time-logs/${timeLogId}`, {
            hours: 2,
          }),
      },
      {
        label: 'pm DELETE',
        run: () => pm.request('DELETE', `/api/projects/${projectId}/time-logs/${timeLogId}`),
      },
      {
        label: 'admin PATCH',
        run: () =>
          admin.request('PATCH', `/api/projects/${projectId}/time-logs/${timeLogId}`, {
            hours: 2,
          }),
      },
      {
        label: 'admin DELETE',
        run: () => admin.request('DELETE', `/api/projects/${projectId}/time-logs/${timeLogId}`),
      },
    ];

    const callDetails: string[] = [];
    const statuses: number[] = [];
    let unexpected2xx: { label: string; status: number } | null = null;

    for (const check of authorChecks) {
      const res = await check.run();
      statuses.push(res.status);
      callDetails.push(`${check.label}->${res.status} (${res.rawText})`);
      if (res.status >= 200 && res.status < 300) {
        unexpected2xx = { label: check.label, status: res.status };
        break;
      }
    }

    const details = callDetails.join(' | ');

    if (unexpected2xx) {
      const blockReason = `Stopped because non-author ${unexpected2xx.label} unexpectedly returned HTTP ${unexpected2xx.status} (time log may have been modified or deleted)`;
      reporter.record({
        id: 'TEST-TIMELOG-AUTHOR-ONLY',
        suite,
        status: 'FAIL',
        summary: 'Non-author project manager (demo_pm) and system_admin (demo_admin) must get 403 on PATCH and DELETE',
        actual: `Expected 403 for all 4 calls (${policyRef}); stopped on 2xx (${unexpected2xx.label}=${unexpected2xx.status}). Statuses: [${statuses.join(', ')}]. Details: ${details}`,
      });
      for (const id of ['TEST-TIMELOG-DELETE', 'TEST-TIMELOG-AUDIT']) {
        reporter.record({
          id,
          suite,
          status: 'BLOCKED',
          summary: 'Blocked by TEST-TIMELOG-AUTHOR-ONLY 2xx failure',
          actual: blockReason,
        });
      }
      return;
    }

    const allForbidden = statuses.length === authorChecks.length && statuses.every((s) => s === 403);

    if (allForbidden) {
      reporter.record({
        id: 'TEST-TIMELOG-AUTHOR-ONLY',
        suite,
        status: 'PASS',
        summary: 'Non-author project manager (demo_pm) and system_admin (demo_admin) both get 403 on PATCH and DELETE',
        actual: details,
      });
    } else {
      reporter.record({
        id: 'TEST-TIMELOG-AUTHOR-ONLY',
        suite,
        status: 'FAIL',
        summary: 'Non-author project manager (demo_pm) and system_admin (demo_admin) must get 403 on PATCH and DELETE',
        actual: `Expected 403 for all 4 calls (${policyRef}). Actual: ${details}`,
      });
    }
  }

  // ── 4. TEST-TIMELOG-DELETE (author deletes -> expect 200) ──────────────────
  let deleteSucceeded = false;
  {
    const delRes = await designer.request<{ success?: boolean }>(
      'DELETE',
      `/api/projects/${projectId}/time-logs/${timeLogId}`
    );

    if (delRes.status === 200 && delRes.data?.success === true) {
      deleteSucceeded = true;
      reporter.record({
        id: 'TEST-TIMELOG-DELETE',
        suite,
        status: 'PASS',
        summary: 'Author (demo_designer) deletes own time log cleanly',
        actual: `DELETE /api/projects/${projectId}/time-logs/${timeLogId} -> 200 (${delRes.rawText})`,
      });
    } else {
      reporter.record({
        id: 'TEST-TIMELOG-DELETE',
        suite,
        status: 'FAIL',
        summary: 'Author (demo_designer) deletes own time log cleanly',
        actual: `Expected HTTP 200 {success:true}, got HTTP ${delRes.status}: ${delRes.rawText}`,
      });
    }
  }

  // ── 5. TEST-TIMELOG-AUDIT (1 row per op in order, same entity, no note/description) ─
  {
    if (!editSucceeded || !deleteSucceeded) {
      reporter.record({
        id: 'TEST-TIMELOG-AUDIT',
        suite,
        status: 'BLOCKED',
        summary: 'One AuditLog row per operation in order without note/description text',
        actual: `Cannot verify full 3-operation audit sequence (editSucceeded=${editSucceeded}, deleteSucceeded=${deleteSucceeded})`,
      });
      return;
    }

    const { db } = await import('../../apps/api/src/db.js');
    const rows = await db.auditLog.findMany({
      where: { entityId: timeLogId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const recordedActions = rows.map((r) => `${r.action} (${r.entityType})`).join(' -> ');

    if (rows.length !== 3) {
      reporter.record({
        id: 'TEST-TIMELOG-AUDIT',
        suite,
        status: 'FAIL',
        summary: 'One AuditLog row per operation in order without note/description text',
        actual: `Expected 3 AuditLog rows for entityId=${timeLogId}, found ${rows.length}: [${recordedActions}]`,
      });
      return;
    }

    const [rCreate, rEdit, rDelete] = rows as [
      (typeof rows)[number],
      (typeof rows)[number],
      (typeof rows)[number],
    ];

    const entityTypes = new Set(rows.map((r) => r.entityType));
    const orderValid =
      rCreate.beforeSnapshot === null &&
      rCreate.afterSnapshot !== null &&
      rEdit.beforeSnapshot !== null &&
      rEdit.afterSnapshot !== null &&
      rDelete.beforeSnapshot !== null &&
      rDelete.afterSnapshot === null;

    const leakIssues: string[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      for (const issue of snapshotHasForbiddenKeysOrText(row.beforeSnapshot, [createNote, editNote])) {
        leakIssues.push(`row[${i}].beforeSnapshot: ${issue}`);
      }
      for (const issue of snapshotHasForbiddenKeysOrText(row.afterSnapshot, [createNote, editNote])) {
        leakIssues.push(`row[${i}].afterSnapshot: ${issue}`);
      }
    }

    const failures: string[] = [];
    if (entityTypes.size !== 1) {
      failures.push(`inconsistent entityType values: [${Array.from(entityTypes).join(', ')}]`);
    }
    if (!orderValid) {
      failures.push(
        `snapshot lifecycle order mismatch (create/edit/delete): actions=[${recordedActions}]`
      );
    }
    if (leakIssues.length > 0) {
      failures.push(`snapshot privacy leaks: ${leakIssues.join('; ')}`);
    }

    if (failures.length > 0) {
      reporter.record({
        id: 'TEST-TIMELOG-AUDIT',
        suite,
        status: 'FAIL',
        summary: 'One AuditLog row per operation in order without note/description text',
        actual: `${failures.join(' | ')} || actions=[${recordedActions}]`,
      });
    } else {
      reporter.record({
        id: 'TEST-TIMELOG-AUDIT',
        suite,
        status: 'PASS',
        summary: 'Exactly 3 AuditLog rows recorded in create->edit->delete order with no note or description text',
        actual: `entityId=${timeLogId}, entityType=${rCreate.entityType}, actions=[${rows.map((r) => r.action).join(' -> ')}]`,
      });
    }
  }
}
