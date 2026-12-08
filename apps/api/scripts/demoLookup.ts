/**
 * demoLookup.ts
 *
 * Shared helper for looking up demo record IDs across IMAC Operations System models.
 * Used identically by demoStatus.ts and demoRemove.ts to guarantee consistent identification
 * of demo-owned records (including tasks assigned to demo users and demo leave policies).
 */

export interface DemoRecordIds {
  demoUserIds: string[];
  demoProfileIds: string[];
  demoRoleIds: string[];
  demoProjectIds: string[];
  demoTaskIds: string[];
  demoWorkLogDayIds: string[];
  demoLeaveTypeIds: string[];
  demoHolidayIds: string[];
  demoLeaveRequestIds: string[];
  demoOvertimeRequestIds: string[];
  demoAttachmentIds: string[];
  demoAttachmentStoredNames: string[];
}

export interface DemoLookupClient {
  user: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  employeeProfile: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  workRole: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  project: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  task: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  workLogDay: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  leaveType?: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  holiday?: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  leaveRequest?: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  overtimeRequest?: {
    findMany: (args: { where: any; select: { id: true } }) => Promise<{ id: string }[]>;
  };
  attachment?: {
    findMany: (args: {
      where: any;
      select: { id: true; storedName?: true };
    }) => Promise<Array<{ id: string; storedName?: string }>>;
  };
}

/**
 * Queries all demo record IDs across user, profile, work role, project, task, work log,
 * leave type, holiday, leave request, overtime request, and attachment models.
 */
export async function findDemoRecordIds(client: DemoLookupClient): Promise<DemoRecordIds> {
  const demoUsers = await client.user.findMany({
    where: { username: { startsWith: 'demo_' } },
    select: { id: true },
  });
  const demoUserIds = demoUsers.map((u) => u.id);

  const demoProfiles = await client.employeeProfile.findMany({
    where: {
      OR: [
        { userId: { in: demoUserIds } },
        { employeeCode: { startsWith: 'DEMO-' } },
      ],
    },
    select: { id: true },
  });
  const demoProfileIds = demoProfiles.map((p) => p.id);

  const demoRoles = await client.workRole.findMany({
    where: { name: { startsWith: '[DEMO] ' } },
    select: { id: true },
  });
  const demoRoleIds = demoRoles.map((r) => r.id);

  const demoProjects = await client.project.findMany({
    where: {
      OR: [
        { name: { startsWith: '[DEMO] ' } },
        { createdByUserId: { in: demoUserIds } },
      ],
    },
    select: { id: true },
  });
  const demoProjectIds = demoProjects.map((p) => p.id);

  const demoTasks = await client.task.findMany({
    where: {
      OR: [
        { projectId: { in: demoProjectIds } },
        { createdByUserId: { in: demoUserIds } },
        { assigneeUserId: { in: demoUserIds } },
      ],
    },
    select: { id: true },
  });
  const demoTaskIds = demoTasks.map((t) => t.id);

  const demoWorkLogDays = await client.workLogDay.findMany({
    where: { employeeProfileId: { in: demoProfileIds } },
    select: { id: true },
  });
  const demoWorkLogDayIds = demoWorkLogDays.map((d) => d.id);

  const demoLeaveTypes = client.leaveType
    ? await client.leaveType.findMany({
        where: { code: { startsWith: 'DEMO_' } },
        select: { id: true },
      })
    : [];
  const demoLeaveTypeIds = demoLeaveTypes.map((lt) => lt.id);

  const demoHolidays = client.holiday
    ? await client.holiday.findMany({
        where: { name: { startsWith: '[DEMO] ' } },
        select: { id: true },
      })
    : [];
  const demoHolidayIds = demoHolidays.map((h) => h.id);

  const demoLeaveRequests = client.leaveRequest
    ? await client.leaveRequest.findMany({
        where: {
          OR: [
            { employeeProfileId: { in: demoProfileIds } },
            { leaveTypeId: { in: demoLeaveTypeIds } },
            { decidedByUserId: { in: demoUserIds } },
          ],
        },
        select: { id: true },
      })
    : [];
  const demoLeaveRequestIds = demoLeaveRequests.map((lr) => lr.id);

  const demoOvertimeRequests = client.overtimeRequest
    ? await client.overtimeRequest.findMany({
        where: {
          OR: [
            { employeeProfileId: { in: demoProfileIds } },
            { decidedByUserId: { in: demoUserIds } },
          ],
        },
        select: { id: true },
      })
    : [];
  const demoOvertimeRequestIds = demoOvertimeRequests.map((ot) => ot.id);

  const demoAttachments = client.attachment
    ? await client.attachment.findMany({
        where: {
          OR: [
            { uploadedByUserId: { in: demoUserIds } },
            { entityType: 'project', entityId: { in: demoProjectIds } },
            { entityType: 'task', entityId: { in: demoTaskIds } },
            { entityType: 'leave_request', entityId: { in: demoLeaveRequestIds } },
          ],
        },
        select: { id: true, storedName: true },
      })
    : [];
  const demoAttachmentIds = demoAttachments.map((a) => a.id);
  const demoAttachmentStoredNames = demoAttachments
    .map((a) => a.storedName)
    .filter((n): n is string => typeof n === 'string' && n.length > 0);

  return {
    demoUserIds,
    demoProfileIds,
    demoRoleIds,
    demoProjectIds,
    demoTaskIds,
    demoWorkLogDayIds,
    demoLeaveTypeIds,
    demoHolidayIds,
    demoLeaveRequestIds,
    demoOvertimeRequestIds,
    demoAttachmentIds,
    demoAttachmentStoredNames,
  };
}
