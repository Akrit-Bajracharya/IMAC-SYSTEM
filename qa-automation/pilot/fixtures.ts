import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import type { SessionClient } from '../lib/httpClient.js';
import type { PilotReporter } from '../lib/reporter.js';

// Guard at top of file BEFORE any dynamic DB import (Condition 1).
assertQaDatabaseUrl();

export interface PilotFixtures {
  managedProjectId: string;
  managedProjectName: string;
  unmanagedProjectId: string;
  unmanagedProjectName: string;
  seededNullActorAuditId: string;
}

/**
 * Creates disposable pilot fixtures AFTER database proof and BEFORE the read-only suite:
 * a) demo_pm creates "QA fixture managed <timestamp>" and changes its status once.
 * b) demo_admin creates "QA fixture unmanaged <timestamp>" (demo_pm is NOT a member) + 1 status change.
 * c) Directly inserts ONE AuditLog row in imac_qa with actorUserId = null, entityType = 'project',
 *    entityId = managed fixture project id, action = 'project.updated', afterSnapshot = { name }.
 */
export async function setupPilotFixtures(
  sessions: { admin: SessionClient; pm: SessionClient },
  reporter: PilotReporter
): Promise<PilotFixtures> {
  assertQaDatabaseUrl();
  const { db } = await import('../../apps/api/src/db.js');

  const stamp = new Date().toISOString();
  const managedProjectName = `QA fixture managed ${stamp}`;
  const unmanagedProjectName = `QA fixture unmanaged ${stamp}`;

  // a) Managed project created & status-changed by demo_pm
  const managedCreate = await sessions.pm.request<any>('POST', '/api/projects', {
    name: managedProjectName,
  });
  if (managedCreate.status !== 201 || !managedCreate.data?.id) {
    throw new Error(
      `Fixture setup (a) create failed: HTTP ${managedCreate.status} ${managedCreate.rawText}`
    );
  }
  const managedProjectId: string = managedCreate.data.id;

  const managedStatus = await sessions.pm.request<any>(
    'POST',
    `/api/projects/${managedProjectId}/status`,
    {
      status: 'at_risk',
      reason: 'QA fixture initial status transition',
    }
  );
  if (managedStatus.status !== 200) {
    throw new Error(
      `Fixture setup (a) status change failed: HTTP ${managedStatus.status} ${managedStatus.rawText}`
    );
  }

  // b) Unmanaged project created & status-changed by demo_admin (demo_pm is NOT a member)
  const unmanagedCreate = await sessions.admin.request<any>('POST', '/api/projects', {
    name: unmanagedProjectName,
  });
  if (unmanagedCreate.status !== 201 || !unmanagedCreate.data?.id) {
    throw new Error(
      `Fixture setup (b) create failed: HTTP ${unmanagedCreate.status} ${unmanagedCreate.rawText}`
    );
  }
  const unmanagedProjectId: string = unmanagedCreate.data.id;

  const unmanagedStatus = await sessions.admin.request<any>(
    'POST',
    `/api/projects/${unmanagedProjectId}/status`,
    {
      status: 'on_hold',
      reason: 'QA fixture unmanaged status transition',
    }
  );
  if (unmanagedStatus.status !== 200) {
    throw new Error(
      `Fixture setup (b) status change failed: HTTP ${unmanagedStatus.status} ${unmanagedStatus.rawText}`
    );
  }

  // c) Insert ONE null-actor AuditLog row in imac_qa ONLY (SEEDED FIXTURE, not app-produced)
  const seededAudit = await db.auditLog.create({
    data: {
      actorUserId: null,
      action: 'project.updated',
      entityType: 'project',
      entityId: managedProjectId,
      afterSnapshot: { name: managedProjectName },
    },
    select: { id: true },
  });

  reporter.addNote(
    `SEEDED FIXTURE (not app-produced): inserted AuditLog row id="${seededAudit.id}" with actorUserId=null, entityType="project", entityId="${managedProjectId}", action="project.updated", afterSnapshot={name:"${managedProjectName}"} for TEST-19A-04.`
  );
  reporter.addNote(
    `Disposable fixture projects created in imac_qa: managed="${managedProjectName}" (${managedProjectId}), unmanaged="${unmanagedProjectName}" (${unmanagedProjectId}).`
  );

  return {
    managedProjectId,
    managedProjectName,
    unmanagedProjectId,
    unmanagedProjectName,
    seededNullActorAuditId: seededAudit.id,
  };
}
