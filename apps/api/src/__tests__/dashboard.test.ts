/**
 * Unit & Integration Tests for Dashboard Summary API (Step 20a).
 *
 * NOTE: These tests run against an in-memory mocked database (mockDb in setup.ts).
 * They verify RBAC, query-parameter rejection, role-scoped DB queries, active-user
 * filtering, non-working-day behavior, single Promise.all error handling, read-only
 * enforcement, and strict privacy (no strings other than known enum values).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../app.js';
import { db } from '../db.js';

const ALLOWED_ENUM_STRINGS = new Set([
  'system_admin',
  'hr_admin',
  'project_manager',
  'employee',
  'viewer',
  'missing',
  'draft',
  'submitted',
  'approved',
  'rejected',
]);

function assertOnlyNumbersBooleansAndKnownEnums(value: unknown, path = 'root'): void {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'string') {
    expect(
      ALLOWED_ENUM_STRINGS.has(value),
      `Unexpected string "${value}" at ${path}`
    ).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      assertOnlyNumbersBooleansAndKnownEnums(item, `${path}[${idx}]`)
    );
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertOnlyNumbersBooleansAndKnownEnums(v, `${path}.${k}`);
    }
    return;
  }
  throw new Error(`Disallowed value type (${typeof value}) at ${path}`);
}

describe('Step 20a: Dashboard Summary API', () => {
  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const viewerId = '55555555-5555-4555-8555-555555555555';

  const users: Record<string, any> = {
    [adminId]: {
      id: adminId,
      username: 'admin',
      displayName: 'Admin',
      systemRole: 'system_admin',
      isActive: true,
      mustChangePassword: false,
    },
    [hrId]: {
      id: hrId,
      username: 'hr',
      displayName: 'HR Admin',
      systemRole: 'hr_admin',
      isActive: true,
      mustChangePassword: false,
    },
    [pmId]: {
      id: pmId,
      username: 'pm',
      displayName: 'Project Manager',
      systemRole: 'project_manager',
      isActive: true,
      mustChangePassword: false,
    },
    [empId]: {
      id: empId,
      username: 'emp',
      displayName: 'Employee',
      systemRole: 'employee',
      isActive: true,
      mustChangePassword: false,
    },
    [viewerId]: {
      id: viewerId,
      username: 'viewer',
      displayName: 'Viewer',
      systemRole: 'viewer',
      isActive: true,
      mustChangePassword: false,
    },
  };

  function setupAuth(userId: string) {
    const u = users[userId];
    (db.session.findUnique as any).mockResolvedValue({
      id: `sess-${userId}`,
      userId: u.id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      lastActiveAt: new Date(),
      user: u,
    });
    (db.session.update as any).mockResolvedValue({});
    return `IMAC_SESSION=sess-${userId}`;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // Default working day: Monday 2026-11-30 10:00 Kathmandu (04:15 UTC)
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T04:15:00.000Z'));

    (db.employeeProfile.findUnique as any).mockResolvedValue({
      id: 'profile-1',
      workingDaysPerWeek: 5,
    });
    (db.employeeProfile.count as any).mockResolvedValue(0);
    (db.projectMember.findMany as any).mockResolvedValue([]);
    (db.projectMember.count as any).mockResolvedValue(0);
    (db.task.count as any).mockResolvedValue(0);
    (db.notification.count as any).mockResolvedValue(0);
    (db.workLogDay.findUnique as any).mockResolvedValue(null);
    (db.workLogDay.count as any).mockResolvedValue(0);
    (db.project.groupBy as any).mockResolvedValue([]);
    (db.user.groupBy as any).mockResolvedValue([]);
    (db.timeLog.aggregate as any).mockResolvedValue({ _sum: { hours: 0 } });
    (db.auditLog.count as any).mockResolvedValue(0);
    (db.leaveRequest.count as any).mockResolvedValue(0);
    (db.leaveRequest.findMany as any).mockResolvedValue([]);
    (db.overtimeRequest.count as any).mockResolvedValue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns 401 when unauthenticated', async () => {
    const res = await request(app).get('/api/dashboard/summary');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('unauthenticated');
  });

  it('rejects any query parameters with 400', async () => {
    const cookie = setupAuth(empId);
    const res = await request(app)
      .get('/api/dashboard/summary?userId=other')
      .set('Cookie', cookie);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('validation_error');
  });

  it('returns 404 for mutating HTTP methods and writes no audit log on GET', async () => {
    const cookie = setupAuth(adminId);
    for (const method of ['post', 'patch', 'put', 'delete'] as const) {
      const res = await (request(app) as any)[method]('/api/dashboard/summary')
        .set('Cookie', cookie)
        .send({});
      expect(res.status).toBe(404);
    }

    await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it('returns employee summary with manager/member myProjects scope and passes privacy walk', async () => {
    const cookie = setupAuth(empId);
    (db.task.count as any)
      .mockResolvedValueOnce(5) // myOpenTasks
      .mockResolvedValueOnce(2) // myOverdueTasks
      .mockResolvedValueOnce(3); // tasksDueNext7Days
    (db.projectMember.count as any).mockResolvedValueOnce(4);
    (db.notification.count as any).mockResolvedValueOnce(7);
    (db.workLogDay.findUnique as any).mockResolvedValueOnce({ status: 'draft' });
    (db.leaveRequest.count as any)
      .mockResolvedValueOnce(1) // myPendingLeaveRequests
      .mockResolvedValueOnce(0); // leaveRequestsAwaitingMyDecision
    (db.leaveRequest.findMany as any).mockResolvedValueOnce([
      { days: '2.00' },
      { days: '0.50' },
    ]);
    (db.overtimeRequest.count as any)
      .mockResolvedValueOnce(2) // myPendingOvertimeRequests
      .mockResolvedValueOnce(0); // overtimeRequestsAwaitingMyDecision

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      role: 'employee',
      isWorkingDay: true,
      hasEmployeeProfile: true,
      myOpenTasks: 5,
      myOverdueTasks: 2,
      tasksDueNext7Days: 3,
      myProjects: 4,
      unreadNotifications: 7,
      todayWorkLogStatus: 'draft',
      myPendingLeaveRequests: 1,
      myApprovedUpcomingLeaveDays: 2.5,
      myPendingOvertimeRequests: 2,
      leaveRequestsAwaitingMyDecision: 0,
      overtimeRequestsAwaitingMyDecision: 0,
    });

    // Approver decision counts filter to direct reports, active requesters, never my own
    expect(db.leaveRequest.count).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        employeeProfile: {
          managerUserId: empId,
          userId: { not: empId },
          user: { isActive: true },
        },
      },
    });
    expect(db.overtimeRequest.count).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        employeeProfile: {
          managerUserId: empId,
          userId: { not: empId },
          user: { isActive: true },
        },
      },
    });

    // employee: myProjects counts manager or member memberships only
    expect(db.projectMember.count).toHaveBeenCalledWith({
      where: {
        userId: empId,
        projectRole: { in: ['manager', 'member'] },
      },
    });

    assertOnlyNumbersBooleansAndKnownEnums(res.body);
  });

  it('returns project_manager summary scoped to managed projects and passes privacy walk', async () => {
    const cookie = setupAuth(pmId);
    const managedProjectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    (db.projectMember.findMany as any).mockResolvedValueOnce([
      { projectId: managedProjectId },
    ]);
    (db.task.count as any)
      .mockResolvedValueOnce(4) // myOpenTasks
      .mockResolvedValueOnce(1) // myOverdueTasks
      .mockResolvedValueOnce(2) // tasksDueNext7Days
      .mockResolvedValueOnce(3) // overdueTasks (managed)
      .mockResolvedValueOnce(1) // blockedTasks (managed)
      .mockResolvedValueOnce(6); // unassignedTasks (managed)
    (db.projectMember.count as any).mockResolvedValueOnce(2);
    (db.notification.count as any).mockResolvedValueOnce(5);
    (db.workLogDay.findUnique as any).mockResolvedValueOnce(null);
    (db.project.groupBy as any).mockResolvedValueOnce([
      { status: 'on_track', _count: { _all: 1 } },
    ]);
    (db.timeLog.aggregate as any).mockResolvedValueOnce({ _sum: { hours: 18.5 } });
    (db.leaveRequest.count as any)
      .mockResolvedValueOnce(1) // myPendingLeaveRequests
      .mockResolvedValueOnce(3); // leaveRequestsAwaitingMyDecision
    (db.leaveRequest.findMany as any).mockResolvedValueOnce([{ days: '4.00' }]);
    (db.overtimeRequest.count as any)
      .mockResolvedValueOnce(0) // myPendingOvertimeRequests
      .mockResolvedValueOnce(2); // overtimeRequestsAwaitingMyDecision

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      role: 'project_manager',
      isWorkingDay: true,
      hasEmployeeProfile: true,
      myOpenTasks: 4,
      myOverdueTasks: 1,
      tasksDueNext7Days: 2,
      myProjects: 2,
      unreadNotifications: 5,
      todayWorkLogStatus: 'missing',
      managedProjectsByStatus: {
        on_track: 1,
        at_risk: 0,
        off_track: 0,
        on_hold: 0,
        complete: 0,
      },
      overdueTasks: 3,
      blockedTasks: 1,
      unassignedTasks: 6,
      hoursLoggedThisWeek: 18.5,
      myPendingLeaveRequests: 1,
      myApprovedUpcomingLeaveDays: 4,
      myPendingOvertimeRequests: 0,
      leaveRequestsAwaitingMyDecision: 3,
      overtimeRequestsAwaitingMyDecision: 2,
    });

    expect(db.projectMember.findMany).toHaveBeenCalledWith({
      where: { userId: pmId, projectRole: 'manager' },
      select: { projectId: true },
    });

    assertOnlyNumbersBooleansAndKnownEnums(res.body);
  });

  it('returns system_admin summary with active-only user counts and createdAt-bounded failedLoginsLast24h', async () => {
    const cookie = setupAuth(adminId);
    (db.user.groupBy as any).mockResolvedValueOnce([
      { systemRole: 'employee', _count: { _all: 12 } },
      { systemRole: 'system_admin', _count: { _all: 1 } },
    ]);
    (db.project.groupBy as any).mockResolvedValueOnce([
      { status: 'at_risk', _count: { _all: 2 } },
    ]);
    (db.task.count as any).mockResolvedValueOnce(9);
    (db.employeeProfile.count as any).mockResolvedValueOnce(10);
    (db.workLogDay.count as any).mockResolvedValueOnce(7);
    (db.notification.count as any).mockResolvedValueOnce(3);
    (db.auditLog.count as any).mockResolvedValueOnce(4);
    (db.leaveRequest.count as any)
      .mockResolvedValueOnce(5) // leaveRequestsAwaitingMyDecision
      .mockResolvedValueOnce(2); // peopleOnApprovedLeaveToday
    (db.overtimeRequest.count as any).mockResolvedValueOnce(3);

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      role: 'system_admin',
      isWorkingDay: true,
      hasEmployeeProfile: true,
      activeUsersByRole: {
        system_admin: 1,
        hr_admin: 0,
        project_manager: 0,
        employee: 12,
        viewer: 0,
      },
      projectsByStatus: {
        on_track: 0,
        at_risk: 2,
        off_track: 0,
        on_hold: 0,
        complete: 0,
      },
      overdueTasksAllProjects: 9,
      workLogsNotSubmittedToday: 3,
      unreadNotifications: 3,
      failedLoginsLast24h: 4,
      leaveRequestsAwaitingMyDecision: 5,
      overtimeRequestsAwaitingMyDecision: 3,
      peopleOnApprovedLeaveToday: 2,
    });

    // Verify active-only user filter
    expect(db.user.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true },
      })
    );
    // Verify createdAt bound on failedLoginsLast24h
    expect(db.auditLog.count).toHaveBeenCalledWith({
      where: {
        action: 'auth.login.failed',
        createdAt: {
          gte: expect.any(Date),
          lte: expect.any(Date),
        },
      },
    });

    assertOnlyNumbersBooleansAndKnownEnums(res.body);
  });

  it('returns hr_admin summary with active-only filter, submittedToday + notSubmittedToday = activeEmployees, and no project/task/audit keys', async () => {
    const cookie = setupAuth(hrId);
    (db.employeeProfile.count as any)
      .mockResolvedValueOnce(15) // activeEmployees (excludes inactive users)
      .mockResolvedValueOnce(2); // employeesWithoutWorkRole
    (db.workLogDay.count as any).mockResolvedValueOnce(11); // submittedToday
    (db.leaveRequest.count as any)
      .mockResolvedValueOnce(4) // leaveRequestsAwaitingMyDecision
      .mockResolvedValueOnce(1); // peopleOnApprovedLeaveToday
    (db.overtimeRequest.count as any).mockResolvedValueOnce(2);

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      role: 'hr_admin',
      isWorkingDay: true,
      hasEmployeeProfile: true,
      activeEmployees: 15,
      submittedToday: 11,
      notSubmittedToday: 4,
      employeesWithoutWorkRole: 2,
      leaveRequestsAwaitingMyDecision: 4,
      overtimeRequestsAwaitingMyDecision: 2,
      peopleOnApprovedLeaveToday: 1,
    });

    // Exclude inactive requesters and caller's own requests from approver counts
    expect(db.leaveRequest.count).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        employeeProfile: {
          userId: { not: hrId },
          user: { isActive: true },
        },
      },
    });
    expect(db.overtimeRequest.count).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        employeeProfile: {
          userId: { not: hrId },
          user: { isActive: true },
        },
      },
    });

    // When caller has no EmployeeProfile, hr_admin summary reports hasEmployeeProfile: false cleanly
    (db.employeeProfile.findUnique as any).mockResolvedValueOnce(null);
    const noProfRes = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(noProfRes.status).toBe(200);
    expect(noProfRes.body.hasEmployeeProfile).toBe(false);
    assertOnlyNumbersBooleansAndKnownEnums(noProfRes.body);
    expect(res.body.submittedToday + res.body.notSubmittedToday).toBe(
      res.body.activeEmployees
    );

    // Ensure inactive users are excluded in every hr_admin user-based query
    expect(db.employeeProfile.count).toHaveBeenCalledWith({
      where: { user: { isActive: true } },
    });
    expect(db.workLogDay.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeProfile: { user: { isActive: true } },
        }),
      })
    );

    // Ensure no project, task, or audit keys
    for (const forbiddenKey of [
      'projects',
      'myProjects',
      'projectsByStatus',
      'tasks',
      'myOpenTasks',
      'overdueTasks',
      'failedLoginsLast24h',
      'audit',
    ]) {
      expect(res.body).not.toHaveProperty(forbiddenKey);
    }

    assertOnlyNumbersBooleansAndKnownEnums(res.body);
  });

  it('returns viewer summary with any-role myProjects and unreadNotifications, and no project-detail/task/audit keys', async () => {
    const cookie = setupAuth(viewerId);
    (db.projectMember.count as any).mockResolvedValueOnce(3);
    (db.notification.count as any).mockResolvedValueOnce(1);

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      role: 'viewer',
      myProjects: 3,
      unreadNotifications: 1,
    });

    // viewer: myProjects counts active memberships of ANY projectRole (no projectRole filter)
    expect(db.projectMember.count).toHaveBeenCalledWith({
      where: { userId: viewerId },
    });

    for (const forbiddenKey of [
      'projectsByStatus',
      'managedProjectsByStatus',
      'myOpenTasks',
      'overdueTasks',
      'blockedTasks',
      'failedLoginsLast24h',
      'audit',
    ]) {
      expect(res.body).not.toHaveProperty(forbiddenKey);
    }

    assertOnlyNumbersBooleansAndKnownEnums(res.body);
  });

  it('returns isWorkingDay: false and 0 work-log counts on a Kathmandu non-working day (Saturday)', async () => {
    // Saturday 2026-11-28 11:45 Kathmandu (06:00 UTC)
    vi.setSystemTime(new Date('2026-11-28T06:00:00.000Z'));

    const hrCookie = setupAuth(hrId);
    (db.employeeProfile.count as any)
      .mockResolvedValueOnce(15)
      .mockResolvedValueOnce(1);

    const hrRes = await request(app).get('/api/dashboard/summary').set('Cookie', hrCookie);
    expect(hrRes.status).toBe(200);
    expect(hrRes.body.isWorkingDay).toBe(false);
    expect(hrRes.body.submittedToday).toBe(0);
    expect(hrRes.body.notSubmittedToday).toBe(0);
    expect(db.workLogDay.count).not.toHaveBeenCalled();

    const adminCookie = setupAuth(adminId);
    const adminRes = await request(app)
      .get('/api/dashboard/summary')
      .set('Cookie', adminCookie);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.isWorkingDay).toBe(false);
    expect(adminRes.body.workLogsNotSubmittedToday).toBe(0);
  });

  it('returns safe 500 with no partial data if any sub-count in Promise.all rejects', async () => {
    const cookie = setupAuth(adminId);
    (db.task.count as any).mockRejectedValueOnce(new Error('DB connection lost'));

    const res = await request(app).get('/api/dashboard/summary').set('Cookie', cookie);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'internal_error',
      message: 'Failed to load dashboard summary',
    });
    expect(res.body).not.toHaveProperty('activeUsersByRole');
    expect(res.body).not.toHaveProperty('projectsByStatus');
  });
});
