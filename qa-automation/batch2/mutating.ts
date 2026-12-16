import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';
import type { Batch2Context } from './readonly.js';

// Guard at top of file before any dynamic DB import (Condition 1 / Guard rule).
assertQaDatabaseUrl();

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

async function fetchNotifications(
  client: SessionClient,
  query: string = '?limit=50'
): Promise<NotificationListResponse> {
  const res = await client.request<NotificationListResponse>('GET', `/api/notifications${query}`);
  if (res.status !== 200 || !Array.isArray(res.data?.items)) {
    throw new Error(
      `GET /api/notifications${query} for ${client.user?.username ?? 'unknown'} failed: HTTP ${res.status} ${res.rawText}`
    );
  }
  return res.data;
}

async function fetchUnreadCount(client: SessionClient): Promise<number> {
  const res = await client.request<{ unreadCount: number }>(
    'GET',
    '/api/notifications/unread-count'
  );
  if (res.status !== 200 || typeof res.data?.unreadCount !== 'number') {
    throw new Error(
      `GET /api/notifications/unread-count for ${client.user?.username ?? 'unknown'} failed: HTTP ${res.status} ${res.rawText}`
    );
  }
  return res.data.unreadCount;
}

/**
 * Secondary unreadCount diagnostic: if actual delta differs from expectedDelta solely because
 * notifications of other types (e.g., work_log.reminder) arrived between baseline and check,
 * logs a NOTE and returns null; otherwise notes any unexplained mismatch without failing when
 * the primary (type + entityId) assertion passes.
 */
async function noteSecondaryUnreadDelta(params: {
  testId: string;
  label: string;
  client: SessionClient;
  beforeUnread: number;
  expectedDelta: number;
  baselineIds: Set<string>;
  expectedType: string;
  expectedEntityId: string | null;
  reporter: PilotReporter;
}): Promise<void> {
  const {
    testId,
    label,
    client,
    beforeUnread,
    expectedDelta,
    baselineIds,
    expectedType,
    expectedEntityId,
    reporter,
  } = params;

  const list = await fetchNotifications(client, '?limit=50');
  const actualDelta = list.unreadCount - beforeUnread;
  if (actualDelta === expectedDelta) {
    return;
  }

  const newOtherTypeItems = list.items.filter(
    (n) =>
      !baselineIds.has(n.id) &&
      !(n.type === expectedType && (expectedEntityId === null || n.entityId === expectedEntityId))
  );
  if (newOtherTypeItems.length > 0) {
    const types = Array.from(new Set(newOtherTypeItems.map((n) => n.type))).join(', ');
    reporter.addNote(
      `${testId} (${label}): secondary unreadCount delta=${actualDelta} (expected ${expectedDelta}) due to ${newOtherTypeItems.length} unrelated notification(s) arriving in between (types: ${types}); specific notification check unaffected.`
    );
  } else {
    reporter.addNote(
      `${testId} (${label}): secondary unreadCount delta=${actualDelta} vs expected ${expectedDelta}; primary check uses specific notification (type + entityId).`
    );
  }
}

export async function runBatch2MutatingTests(
  ctx: Batch2Context,
  reporter: PilotReporter
): Promise<void> {
  assertQaDatabaseUrl();
  const { db } = await import('../../apps/api/src/db.js');

  const { admin, pm, dev, designer } = ctx.sessions;

  // ── TEST-17A-02: Mark Single & All Read (Idempotency & Isolation) ─────────
  {
    const devUnreadBefore = await fetchNotifications(dev, '?unreadOnly=true&limit=100');
    const pmUnreadBefore = await fetchNotifications(pm, '?unreadOnly=true&limit=100');

    if (devUnreadBefore.items.length === 0 || pmUnreadBefore.items.length === 0) {
      reporter.record({
        id: 'TEST-17A-02',
        suite: 'Batch 2 (Mutating)',
        status: 'BLOCKED',
        summary: 'Mark single notification & read-all idempotency, isolation, zero AuditLog writes',
        actual: `Need >= 1 unread notification for both demo_dev (${devUnreadBefore.items.length}) and demo_pm (${pmUnreadBefore.items.length}).`,
      });
    } else {
      const failures: string[] = [];
      const auditBefore = await db.auditLog.count();

      const targetId = devUnreadBefore.items[0]!.id;

      // 1-4. Mark targetId read twice as demo_dev (idempotency)
      const read1 = await dev.request<{ success?: boolean }>(
        'POST',
        `/api/notifications/${targetId}/read`
      );
      const read2 = await dev.request<{ success?: boolean }>(
        'POST',
        `/api/notifications/${targetId}/read`
      );
      if (read1.status !== 200 || read1.data?.success !== true) {
        failures.push(`First POST /:id/read expected 200 {success:true}, got ${read1.status} ${read1.rawText}`);
      }
      if (read2.status !== 200 || read2.data?.success !== true) {
        failures.push(`Second POST /:id/read (idempotency) expected 200 {success:true}, got ${read2.status} ${read2.rawText}`);
      }

      // Confirm targetId itself now has readAt !== null in demo_dev's list
      const devListAfter = await fetchNotifications(dev, '?limit=100');
      const updatedDevNotif = devListAfter.items.find((n) => n.id === targetId);
      if (!updatedDevNotif || updatedDevNotif.readAt === null) {
        failures.push(`Notification "${targetId}" still has readAt=null after POST /:id/read`);
      }

      // 6-9. Cross-user isolation & malformed UUID uniform 404
      const crossUserRead = await pm.request<{ error?: string; message?: string }>(
        'POST',
        `/api/notifications/${targetId}/read`
      );
      if (
        crossUserRead.status !== 404 ||
        crossUserRead.data?.error !== 'not_found' ||
        crossUserRead.data?.message !== 'Notification not found'
      ) {
        failures.push(
          `Cross-user POST /:id/read expected 404 {error:"not_found",message:"Notification not found"}, got ${crossUserRead.status} ${crossUserRead.rawText}`
        );
      }

      const badUuidRead = await pm.request<{ error?: string; message?: string }>(
        'POST',
        '/api/notifications/invalid-uuid-format/read'
      );
      if (
        badUuidRead.status !== 404 ||
        badUuidRead.data?.error !== 'not_found' ||
        badUuidRead.data?.message !== 'Notification not found'
      ) {
        failures.push(
          `Invalid UUID POST /:id/read expected 404 {error:"not_found",message:"Notification not found"}, got ${badUuidRead.status} ${badUuidRead.rawText}`
        );
      }

      // 10-11. demo_pm POST /read-all
      const pmBeforeUnreadIds = pmUnreadBefore.items.map((n) => n.id);
      const pmBeforeCount = pmUnreadBefore.unreadCount;
      const readAllRes = await pm.request<{ updated?: number }>(
        'POST',
        '/api/notifications/read-all'
      );
      if (readAllRes.status !== 200 || typeof readAllRes.data?.updated !== 'number') {
        failures.push(
          `POST /read-all expected 200 {updated:number}, got ${readAllRes.status} ${readAllRes.rawText}`
        );
      } else {
        const pmListAfter = await fetchNotifications(pm, '?limit=100');
        const stillUnreadOriginal = pmBeforeUnreadIds.filter((id) => {
          const found = pmListAfter.items.find((n) => n.id === id);
          return !found || found.readAt === null;
        });
        if (stillUnreadOriginal.length > 0) {
          failures.push(
            `POST /read-all left ${stillUnreadOriginal.length} previously unread demo_pm notification(s) with readAt=null`
          );
        }

        if (readAllRes.data.updated !== pmBeforeCount) {
          const extraOtherTypes = pmListAfter.items.filter(
            (n) =>
              !pmBeforeUnreadIds.includes(n.id) &&
              n.type !== 'task.status_changed'
          );
          if (readAllRes.data.updated > pmBeforeCount || extraOtherTypes.length > 0) {
            reporter.addNote(
              `TEST-17A-02 (demo_pm read-all): updated=${readAllRes.data.updated} vs captured before unreadCount=${pmBeforeCount} (unrelated notifications may have arrived in between); all captured unread items are now read.`
            );
          } else {
            failures.push(
              `POST /read-all updated=${readAllRes.data.updated}, fewer than before unreadCount=${pmBeforeCount}`
            );
          }
        }
      }

      const auditAfter = await db.auditLog.count();
      if (auditAfter !== auditBefore) {
        failures.push(
          `AuditLog row count changed during notification reads: before=${auditBefore}, after=${auditAfter}`
        );
      }

      reporter.record({
        id: 'TEST-17A-02',
        suite: 'Batch 2 (Mutating)',
        status: failures.length > 0 ? 'FAIL' : 'PASS',
        summary: 'Mark single notification & read-all idempotency, isolation, zero AuditLog writes',
        actual:
          failures.length > 0
            ? failures.join(' | ')
            : `Single read on "${targetId}" idempotent (200 x2), cross-user & malformed UUID returned 404 Notification not found, demo_pm read-all marked ${pmBeforeUnreadIds.length} captured notification(s) read (updated=${readAllRes.data?.updated}), AuditLog unchanged (${auditBefore}).`,
      });
    }
  }

  // Provision a clean disposable project for TEST-17C-01..03
  const stamp17c = new Date().toISOString();
  const projCreate = await pm.request<{ id?: string }>('POST', '/api/projects', {
    name: `QA batch2 17c ${stamp17c}`,
  });
  if (projCreate.status !== 201 || !projCreate.data?.id) {
    throw new Error(`17C fixture project create failed: HTTP ${projCreate.status} ${projCreate.rawText}`);
  }
  const proj17cId = projCreate.data.id;

  for (const uid of [dev.user!.id, designer.user!.id]) {
    const addM = await pm.request('POST', `/api/projects/${proj17cId}/members`, {
      userId: uid,
      projectRole: 'member',
    });
    if (addM.status !== 201) {
      throw new Error(`17C add member failed: HTTP ${addM.status} ${addM.rawText}`);
    }
  }

  // ── TEST-17C-01: Task Creation Assignment Notification ────────────────────
  {
    const failures: string[] = [];

    const devBeforeList = await fetchNotifications(dev, '?limit=50');
    const pmBeforeList = await fetchNotifications(pm, '?limit=50');
    const devBaselineIds = new Set(devBeforeList.items.map((n) => n.id));
    const pmBaselineIds = new Set(pmBeforeList.items.map((n) => n.id));

    // 1. Assigned to demo_dev
    const t1Res = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
      title: 'QA 17C-01 Assigned Task',
      description: 'CONFIDENTIAL_17C01_DESCRIPTION',
      assigneeUserId: dev.user!.id,
    });
    if (t1Res.status !== 201 || !t1Res.data?.id) {
      failures.push(`T1 create failed: HTTP ${t1Res.status} ${t1Res.rawText}`);
    } else {
      const t1Id = t1Res.data.id;
      const devListAfterT1 = await fetchNotifications(dev, '?limit=50');
      const pmListAfterT1 = await fetchNotifications(pm, '?limit=50');

      const devMatches = devListAfterT1.items.filter(
        (n) => n.type === 'task.assigned' && n.entityId === t1Id
      );
      if (devMatches.length !== 1) {
        failures.push(
          `Expected exactly 1 task.assigned for demo_dev on task="${t1Id}", found ${devMatches.length}`
        );
      } else {
        const n = devMatches[0]!;
        if (n.entityType !== 'task' || n.payload?.['actorUserId'] !== pm.user!.id) {
          failures.push(`Unexpected T1 notification metadata: ${JSON.stringify(n)}`);
        }
        if (JSON.stringify(n).includes('CONFIDENTIAL_17C01_DESCRIPTION')) {
          failures.push('T1 notification leaked task description');
        }
      }

      const pmMatchesT1 = pmListAfterT1.items.filter((n) => n.entityId === t1Id);
      if (pmMatchesT1.length !== 0) {
        failures.push(`Actor demo_pm unexpectedly received ${pmMatchesT1.length} notification(s) for T1`);
      }

      await noteSecondaryUnreadDelta({
        testId: 'TEST-17C-01 (T1)',
        label: 'demo_dev',
        client: dev,
        beforeUnread: devBeforeList.unreadCount,
        expectedDelta: 1,
        baselineIds: devBaselineIds,
        expectedType: 'task.assigned',
        expectedEntityId: t1Id,
        reporter,
      });

      // 2. Self-assigned to demo_pm & 3. Unassigned
      const t2Res = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
        title: 'QA 17C-01 Self-Assigned Task',
        assigneeUserId: pm.user!.id,
      });
      const t3Res = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
        title: 'QA 17C-01 Unassigned Task',
      });
      if (t2Res.status !== 201 || !t2Res.data?.id || t3Res.status !== 201 || !t3Res.data?.id) {
        failures.push(`T2/T3 create failed: T2=${t2Res.status}, T3=${t3Res.status}`);
      } else {
        const pmAfterT23 = await fetchNotifications(pm, '?limit=50');
        const devAfterT23 = await fetchNotifications(dev, '?limit=50');
        for (const tid of [t2Res.data.id, t3Res.data.id]) {
          const pmSelf = pmAfterT23.items.filter((n) => n.entityId === tid);
          const devOther = devAfterT23.items.filter((n) => n.entityId === tid);
          if (pmSelf.length !== 0 || devOther.length !== 0) {
            failures.push(
              `Task "${tid}" emitted unexpected notification(s): pm=${pmSelf.length}, dev=${devOther.length}`
            );
          }
        }
      }

      await noteSecondaryUnreadDelta({
        testId: 'TEST-17C-01 (self/unassigned)',
        label: 'demo_pm',
        client: pm,
        beforeUnread: pmBeforeList.unreadCount,
        expectedDelta: 0,
        baselineIds: pmBaselineIds,
        expectedType: 'task.assigned',
        expectedEntityId: null,
        reporter,
      });
    }

    reporter.record({
      id: 'TEST-17C-01',
      suite: 'Batch 2 (Mutating)',
      status: failures.length > 0 ? 'FAIL' : 'PASS',
      summary: 'Task creation assignment notification (assignee only, no self/unassigned notify)',
      actual:
        failures.length > 0
          ? failures.join(' | ')
          : 'demo_dev received 1 task.assigned notification (without description); demo_pm received 0 for assigned, self-assigned, and unassigned tasks.',
    });
  }

  // ── TEST-17C-02: Task Reassignment & Removal Guard ────────────────────────
  {
    const failures: string[] = [];
    let blockedReason: string | null = null;

    const taskRes = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
      title: 'QA 17C-02 Reassign Initial',
      assigneeUserId: dev.user!.id,
    });
    if (taskRes.status !== 201 || !taskRes.data?.id) {
      failures.push(`Setup task create failed: HTTP ${taskRes.status} ${taskRes.rawText}`);
    } else {
      const taskId = taskRes.data.id;
      const devAfterCreate = await fetchNotifications(dev, '?limit=50');
      const initialDevAssigned = devAfterCreate.items.filter(
        (n) => n.type === 'task.assigned' && n.entityId === taskId
      );
      if (initialDevAssigned.length !== 1) {
        blockedReason = `Expected 1 initial task.assigned notification for demo_dev on task="${taskId}", found ${initialDevAssigned.length}.`;
      } else {
        const designerBefore = await fetchNotifications(designer, '?limit=50');
        const designerBaselineIds = new Set(designerBefore.items.map((n) => n.id));
        const pmBefore = await fetchUnreadCount(pm);

        // Step 1: edit title only (unchanged assignee)
        const patchTitle = await pm.request(
          'PATCH',
          `/api/projects/${proj17cId}/tasks/${taskId}`,
          { title: 'QA 17C-02 Title Edited Only' }
        );
        if (patchTitle.status !== 200) {
          failures.push(`Step 1 title PATCH failed: HTTP ${patchTitle.status} ${patchTitle.rawText}`);
        } else {
          const devAfterTitle = await fetchNotifications(dev, '?limit=50');
          const countAfterTitle = devAfterTitle.items.filter(
            (n) => n.type === 'task.assigned' && n.entityId === taskId
          ).length;
          if (countAfterTitle !== 1) {
            failures.push(`Title-only PATCH unexpectedly emitted extra task.assigned (count=${countAfterTitle})`);
          }
        }

        // Step 2: reassign from demo_dev to demo_designer
        const patchReassign = await pm.request(
          'PATCH',
          `/api/projects/${proj17cId}/tasks/${taskId}`,
          { assigneeUserId: designer.user!.id }
        );
        if (patchReassign.status !== 200) {
          failures.push(`Step 2 reassign PATCH failed: HTTP ${patchReassign.status} ${patchReassign.rawText}`);
        } else {
          const [designerAfter, devAfter, pmAfter] = await Promise.all([
            fetchNotifications(designer, '?limit=50'),
            fetchNotifications(dev, '?limit=50'),
            fetchNotifications(pm, '?limit=50'),
          ]);

          const designerMatches = designerAfter.items.filter(
            (n) => n.type === 'task.assigned' && n.entityId === taskId
          );
          if (designerMatches.length !== 1) {
            failures.push(
              `Expected 1 task.assigned for demo_designer after reassign on "${taskId}", got ${designerMatches.length}`
            );
          }

          const devCountAfter = devAfter.items.filter(
            (n) => n.type === 'task.assigned' && n.entityId === taskId
          ).length;
          if (devCountAfter !== 1) {
            failures.push(
              `Previous assignee demo_dev received extra notification on reassign (count=${devCountAfter})`
            );
          }

          const pmForTask = pmAfter.items.filter((n) => n.entityId === taskId);
          if (pmForTask.length !== 0) {
            failures.push(`Actor demo_pm unexpectedly notified for "${taskId}"`);
          }

          await noteSecondaryUnreadDelta({
            testId: 'TEST-17C-02',
            label: 'demo_designer',
            client: designer,
            beforeUnread: designerBefore.unreadCount,
            expectedDelta: 1,
            baselineIds: designerBaselineIds,
            expectedType: 'task.assigned',
            expectedEntityId: taskId,
            reporter,
          });
          const pmUnreadAfter = await fetchUnreadCount(pm);
          if (pmUnreadAfter !== pmBefore) {
            reporter.addNote(
              `TEST-17C-02 (demo_pm): secondary unreadCount changed (${pmBefore} -> ${pmUnreadAfter}) while 0 notifications matched task="${taskId}".`
            );
          }
        }

        // Step 3: unassign (assigneeUserId: null)
        const patchNull = await pm.request(
          'PATCH',
          `/api/projects/${proj17cId}/tasks/${taskId}`,
          { assigneeUserId: null }
        );
        if (patchNull.status !== 200) {
          failures.push(`Step 3 null PATCH failed: HTTP ${patchNull.status} ${patchNull.rawText}`);
        } else {
          const [designerFinal, devFinal, pmFinal] = await Promise.all([
            fetchNotifications(designer, '?limit=50'),
            fetchNotifications(dev, '?limit=50'),
            fetchNotifications(pm, '?limit=50'),
          ]);
          const desFinalCount = designerFinal.items.filter(
            (n) => n.type === 'task.assigned' && n.entityId === taskId
          ).length;
          const devFinalCount = devFinal.items.filter(
            (n) => n.type === 'task.assigned' && n.entityId === taskId
          ).length;
          const pmFinalCount = pmFinal.items.filter((n) => n.entityId === taskId).length;
          if (desFinalCount !== 1 || devFinalCount !== 1 || pmFinalCount !== 0) {
            failures.push(
              `Unassign PATCH emitted unexpected notification(s): designer=${desFinalCount}, dev=${devFinalCount}, pm=${pmFinalCount}`
            );
          }
        }
      }
    }

    reporter.record({
      id: 'TEST-17C-02',
      suite: 'Batch 2 (Mutating)',
      status: blockedReason ? 'BLOCKED' : failures.length > 0 ? 'FAIL' : 'PASS',
      summary: 'Task reassignment notifies only new assignee; unchanged & null emit nothing',
      actual:
        blockedReason ??
        (failures.length > 0
          ? failures.join(' | ')
          : 'Title-only PATCH emitted 0; reassign notified only demo_designer (1) and not demo_dev or demo_pm; assigneeUserId:null emitted 0.'),
    });
  }

  // ── TEST-17C-03: Task Status Change Notification ──────────────────────────
  {
    const failures: string[] = [];

    const pmBefore = await fetchNotifications(pm, '?limit=50');
    const pmBaselineIds = new Set(pmBefore.items.map((n) => n.id));

    // Case 1: pm creates task assigned to dev; dev moves to in_progress -> pm notified, dev excluded
    const s1Res = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
      title: 'QA 17C-03 Case 1',
      assigneeUserId: dev.user!.id,
    });
    if (s1Res.status !== 201 || !s1Res.data?.id) {
      failures.push(`S1 create failed: HTTP ${s1Res.status} ${s1Res.rawText}`);
    } else {
      const s1Id = s1Res.data.id;
      const st1 = await dev.request('POST', `/api/projects/${proj17cId}/tasks/${s1Id}/status`, {
        status: 'in_progress',
      });
      if (st1.status !== 200) {
        failures.push(`S1 status change failed: HTTP ${st1.status} ${st1.rawText}`);
      } else {
        const [pmAfter1, devAfter1] = await Promise.all([
          fetchNotifications(pm, '?limit=50'),
          fetchNotifications(dev, '?limit=50'),
        ]);
        const pmMatches = pmAfter1.items.filter(
          (n) => n.type === 'task.status_changed' && n.entityId === s1Id
        );
        if (pmMatches.length !== 1) {
          failures.push(`Expected 1 task.status_changed for demo_pm on S1="${s1Id}", got ${pmMatches.length}`);
        } else {
          const n = pmMatches[0]!;
          if (
            n.payload?.['fromStatus'] !== 'todo' ||
            n.payload?.['toStatus'] !== 'in_progress' ||
            n.payload?.['actorUserId'] !== dev.user!.id
          ) {
            failures.push(`Unexpected S1 payload: ${JSON.stringify(n.payload)}`);
          }
        }
        const devActorMatches = devAfter1.items.filter(
          (n) => n.type === 'task.status_changed' && n.entityId === s1Id
        );
        if (devActorMatches.length !== 0) {
          failures.push(`Actor demo_dev received ${devActorMatches.length} task.status_changed notification(s) on S1`);
        }

        await noteSecondaryUnreadDelta({
          testId: 'TEST-17C-03 (S1)',
          label: 'demo_pm',
          client: pm,
          beforeUnread: pmBefore.unreadCount,
          expectedDelta: 1,
          baselineIds: pmBaselineIds,
          expectedType: 'task.status_changed',
          expectedEntityId: s1Id,
          reporter,
        });
      }
    }

    // Case 2: Deduplication (pm is BOTH creator and assignee; admin moves status -> pm gets exactly 1)
    const s2Res = await pm.request<{ id?: string }>('POST', `/api/projects/${proj17cId}/tasks`, {
      title: 'QA 17C-03 Case 2 Dedup',
      assigneeUserId: pm.user!.id,
    });
    if (s2Res.status !== 201 || !s2Res.data?.id) {
      failures.push(`S2 create failed: HTTP ${s2Res.status} ${s2Res.rawText}`);
    } else {
      const s2Id = s2Res.data.id;
      const st2 = await admin.request('POST', `/api/projects/${proj17cId}/tasks/${s2Id}/status`, {
        status: 'in_progress',
      });
      if (st2.status !== 200) {
        failures.push(`S2 admin status change failed: HTTP ${st2.status} ${st2.rawText}`);
      } else {
        const [pmAfter2, adminAfter2] = await Promise.all([
          fetchNotifications(pm, '?limit=50'),
          fetchNotifications(admin, '?limit=50'),
        ]);
        const pmDedup = pmAfter2.items.filter(
          (n) => n.type === 'task.status_changed' && n.entityId === s2Id
        );
        if (pmDedup.length !== 1) {
          failures.push(`Expected 1 deduplicated task.status_changed for demo_pm on S2, got ${pmDedup.length}`);
        }
        const adminActor = adminAfter2.items.filter(
          (n) => n.type === 'task.status_changed' && n.entityId === s2Id
        );
        if (adminActor.length !== 0) {
          failures.push(`Actor demo_admin received ${adminActor.length} notification(s) on S2`);
        }
      }
    }

    // Case 3: Removed/former project member receives nothing (designer creates task assigned to dev, then removed)
    const s3Res = await designer.request<{ id?: string }>(
      'POST',
      `/api/projects/${proj17cId}/tasks`,
      {
        title: 'QA 17C-03 Case 3 Departed Creator',
        assigneeUserId: dev.user!.id,
      }
    );
    if (s3Res.status !== 201 || !s3Res.data?.id) {
      failures.push(`S3 create failed: HTTP ${s3Res.status} ${s3Res.rawText}`);
    } else {
      const s3Id = s3Res.data.id;
      const remRes = await pm.request(
        'DELETE',
        `/api/projects/${proj17cId}/members/${designer.user!.id}`
      );
      if (remRes.status !== 200) {
        failures.push(`S3 remove member failed: HTTP ${remRes.status} ${remRes.rawText}`);
      } else {
        const st3 = await pm.request('POST', `/api/projects/${proj17cId}/tasks/${s3Id}/status`, {
          status: 'in_progress',
        });
        if (st3.status !== 200) {
          failures.push(`S3 pm status change failed: HTTP ${st3.status} ${st3.rawText}`);
        } else {
          const [devAfter3, designerAfter3] = await Promise.all([
            fetchNotifications(dev, '?limit=50'),
            fetchNotifications(designer, '?limit=50'),
          ]);
          const devActive = devAfter3.items.filter(
            (n) => n.type === 'task.status_changed' && n.entityId === s3Id
          );
          const desDeparted = designerAfter3.items.filter(
            (n) => n.type === 'task.status_changed' && n.entityId === s3Id
          );
          if (devActive.length !== 1) {
            failures.push(`Active assignee demo_dev expected 1 status_changed on S3, got ${devActive.length}`);
          }
          if (desDeparted.length !== 0) {
            failures.push(`Removed member demo_designer unexpectedly received ${desDeparted.length} notification(s) on S3`);
          }
        }
      }
    }

    reporter.record({
      id: 'TEST-17C-03',
      suite: 'Batch 2 (Mutating)',
      status: failures.length > 0 ? 'FAIL' : 'PASS',
      summary: 'Task status change notifies active creator/assignee (deduped, actor & removed member excluded)',
      actual:
        failures.length > 0
          ? failures.join(' | ')
          : 'Verified active creator notification + actor exclusion, creator==assignee deduplication (count=1), and removed-member exclusion.',
    });
  }

  // ── TEST-17C-04: Message Converted to Task Notification ───────────────────
  {
    const failures: string[] = [];

    const msgProjCreate = await pm.request<{ id?: string }>('POST', '/api/projects', {
      name: `QA batch2 17c-msg ${stamp17c}`,
    });
    if (msgProjCreate.status !== 201 || !msgProjCreate.data?.id) {
      throw new Error(`17C-04 project create failed: HTTP ${msgProjCreate.status} ${msgProjCreate.rawText}`);
    }
    const msgProjId = msgProjCreate.data.id;

    for (const uid of [dev.user!.id, designer.user!.id]) {
      const addM = await pm.request('POST', `/api/projects/${msgProjId}/members`, {
        userId: uid,
        projectRole: 'member',
      });
      if (addM.status !== 201) {
        throw new Error(`17C-04 add member failed: HTTP ${addM.status} ${addM.rawText}`);
      }
    }

    const devBefore = await fetchNotifications(dev, '?limit=50');
    const devBaselineIds = new Set(devBefore.items.map((n) => n.id));

    // Case 1: active author demo_dev receives title-only notification without confidential body
    const secretLine2 = 'CONFIDENTIAL_17C04_LINE2_TOKEN';
    const msg1Res = await dev.request<{ id?: string }>(
      'POST',
      `/api/projects/${msgProjId}/messages`,
      { body: `QA Batch2 Msg Title\n${secretLine2}` }
    );
    if (msg1Res.status !== 201 || !msg1Res.data?.id) {
      failures.push(`M1 create failed: HTTP ${msg1Res.status} ${msg1Res.rawText}`);
    } else {
      const conv1 = await pm.request<{ task?: { id: string; title: string } }>(
        'POST',
        `/api/projects/${msgProjId}/messages/${msg1Res.data.id}/to-task`
      );
      if (conv1.status !== 201 || !conv1.data?.task?.id) {
        failures.push(`M1 to-task failed: HTTP ${conv1.status} ${conv1.rawText}`);
      } else {
        const convertedTaskId = conv1.data.task.id;
        const [devAfter1, pmAfter1] = await Promise.all([
          fetchNotifications(dev, '?limit=50'),
          fetchNotifications(pm, '?limit=50'),
        ]);
        const devMatches = devAfter1.items.filter(
          (n) => n.type === 'message.converted_to_task' && n.entityId === convertedTaskId
        );
        if (devMatches.length !== 1) {
          failures.push(
            `Expected 1 message.converted_to_task for demo_dev on task="${convertedTaskId}", got ${devMatches.length}`
          );
        } else {
          const n = devMatches[0]!;
          const serialized = JSON.stringify(n);
          if (
            n.payload?.['taskTitle'] !== 'QA Batch2 Msg Title' ||
            n.payload?.['actorUserId'] !== pm.user!.id
          ) {
            failures.push(`Unexpected M1 notification payload: ${serialized}`);
          }
          if (
            serialized.includes(secretLine2) ||
            Object.prototype.hasOwnProperty.call(n.payload ?? {}, 'body') ||
            Object.prototype.hasOwnProperty.call(n.payload ?? {}, 'description')
          ) {
            failures.push(`M1 notification leaked message body/description: ${serialized}`);
          }
        }
        const pmActorMatches = pmAfter1.items.filter((n) => n.entityId === convertedTaskId);
        if (pmActorMatches.length !== 0) {
          failures.push(`Actor demo_pm unexpectedly received notification on M1 conversion`);
        }

        await noteSecondaryUnreadDelta({
          testId: 'TEST-17C-04',
          label: 'demo_dev',
          client: dev,
          beforeUnread: devBefore.unreadCount,
          expectedDelta: 1,
          baselineIds: devBaselineIds,
          expectedType: 'message.converted_to_task',
          expectedEntityId: convertedTaskId,
          reporter,
        });
      }
    }

    // Case 2: non-member / removed author receives nothing
    const msg2Res = await designer.request<{ id?: string }>(
      'POST',
      `/api/projects/${msgProjId}/messages`,
      { body: 'QA Batch2 Departed Author\nSecret line 2' }
    );
    if (msg2Res.status !== 201 || !msg2Res.data?.id) {
      failures.push(`M2 create failed: HTTP ${msg2Res.status} ${msg2Res.rawText}`);
    } else {
      const remRes = await pm.request(
        'DELETE',
        `/api/projects/${msgProjId}/members/${designer.user!.id}`
      );
      if (remRes.status !== 200) {
        failures.push(`M2 remove designer failed: HTTP ${remRes.status} ${remRes.rawText}`);
      } else {
        const conv2 = await pm.request<{ task?: { id: string } }>(
          'POST',
          `/api/projects/${msgProjId}/messages/${msg2Res.data.id}/to-task`
        );
        if (conv2.status !== 201 || !conv2.data?.task?.id) {
          failures.push(`M2 to-task failed: HTTP ${conv2.status} ${conv2.rawText}`);
        } else {
          const desAfter2 = await fetchNotifications(designer, '?limit=50');
          const leakedToDeparted = desAfter2.items.filter(
            (n) => n.type === 'message.converted_to_task' && n.entityId === conv2.data!.task!.id
          );
          if (leakedToDeparted.length !== 0) {
            failures.push(
              `Removed author demo_designer unexpectedly received ${leakedToDeparted.length} notification(s) on M2 conversion`
            );
          }
        }
      }
    }

    reporter.record({
      id: 'TEST-17C-04',
      suite: 'Batch 2 (Mutating)',
      status: failures.length > 0 ? 'FAIL' : 'PASS',
      summary: 'Message converted to task notifies active author with taskTitle only (no body; non-member excluded)',
      actual:
        failures.length > 0
          ? failures.join(' | ')
          : 'Active author demo_dev received 1 message.converted_to_task without line-2 body; actor demo_pm and removed author demo_designer received 0.',
    });
  }

  // ── TEST-17C-05: Project Member Added Notification ────────────────────────
  {
    const failures: string[] = [];

    const p5Name = `QA batch2 17c-member ${stamp17c}`;
    const p5Create = await pm.request<{ id?: string }>('POST', '/api/projects', {
      name: p5Name,
    });
    if (p5Create.status !== 201 || !p5Create.data?.id) {
      failures.push(`P5 create failed: HTTP ${p5Create.status} ${p5Create.rawText}`);
    } else {
      const p5Id = p5Create.data.id;
      const designerBefore = await fetchNotifications(designer, '?limit=50');
      const designerBaselineIds = new Set(designerBefore.items.map((n) => n.id));
      const adminBefore = await fetchNotifications(admin, '?limit=50');
      const adminBaselineIds = new Set(adminBefore.items.map((n) => n.id));

      // 1. demo_pm adds demo_designer -> demo_designer notified, demo_pm excluded
      const addDes = await pm.request('POST', `/api/projects/${p5Id}/members`, {
        userId: designer.user!.id,
        projectRole: 'member',
      });
      if (addDes.status !== 201) {
        failures.push(`Add demo_designer failed: HTTP ${addDes.status} ${addDes.rawText}`);
      } else {
        const [desAfter, pmAfter] = await Promise.all([
          fetchNotifications(designer, '?limit=50'),
          fetchNotifications(pm, '?limit=50'),
        ]);
        const desMatches = desAfter.items.filter(
          (n) => n.type === 'project.member_added' && n.entityId === p5Id
        );
        if (desMatches.length !== 1) {
          failures.push(
            `Expected 1 project.member_added for demo_designer on project="${p5Id}", got ${desMatches.length}`
          );
        } else {
          const n = desMatches[0]!;
          if (
            n.entityType !== 'project' ||
            n.payload?.['projectId'] !== p5Id ||
            n.payload?.['projectName'] !== p5Name ||
            n.payload?.['actorUserId'] !== pm.user!.id
          ) {
            failures.push(`Unexpected P5 notification metadata: ${JSON.stringify(n)}`);
          }
        }
        const pmMatches = pmAfter.items.filter(
          (n) => n.type === 'project.member_added' && n.entityId === p5Id
        );
        if (pmMatches.length !== 0) {
          failures.push(`Actor demo_pm unexpectedly received project.member_added for P5`);
        }

        await noteSecondaryUnreadDelta({
          testId: 'TEST-17C-05',
          label: 'demo_designer',
          client: designer,
          beforeUnread: designerBefore.unreadCount,
          expectedDelta: 1,
          baselineIds: designerBaselineIds,
          expectedType: 'project.member_added',
          expectedEntityId: p5Id,
          reporter,
        });
      }

      // 2. demo_admin adds self to P5 -> self-notification suppressed
      const addSelf = await admin.request('POST', `/api/projects/${p5Id}/members`, {
        userId: admin.user!.id,
        projectRole: 'member',
      });
      if (addSelf.status !== 201) {
        failures.push(`demo_admin add-self failed: HTTP ${addSelf.status} ${addSelf.rawText}`);
      } else {
        const adminAfter = await fetchNotifications(admin, '?limit=50');
        const adminSelf = adminAfter.items.filter(
          (n) => n.type === 'project.member_added' && n.entityId === p5Id
        );
        if (adminSelf.length !== 0) {
          failures.push(`Actor demo_admin received self project.member_added notification (${adminSelf.length})`);
        }
        await noteSecondaryUnreadDelta({
          testId: 'TEST-17C-05 (add-self)',
          label: 'demo_admin',
          client: admin,
          beforeUnread: adminBefore.unreadCount,
          expectedDelta: 0,
          baselineIds: adminBaselineIds,
          expectedType: 'project.member_added',
          expectedEntityId: p5Id,
          reporter,
        });
      }
    }

    reporter.record({
      id: 'TEST-17C-05',
      suite: 'Batch 2 (Mutating)',
      status: failures.length > 0 ? 'FAIL' : 'PASS',
      summary: 'Project member added notifies added user only (self-addition suppressed)',
      actual:
        failures.length > 0
          ? failures.join(' | ')
          : 'demo_designer received 1 project.member_added notification; demo_pm (actor) and demo_admin (self-add) received 0.',
    });
  }
}
