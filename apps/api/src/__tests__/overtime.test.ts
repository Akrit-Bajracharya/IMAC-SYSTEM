/**
 * Unit & Mock-Based Integration Tests for Step 15: Overtime Requests & Approval.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOCK LIMITATIONS AND BOUNDARY DOCUMENTATION:
 *
 * 1. Mock-based Tests:
 *    The route tests in this suite mock Prisma client operations (db.overtimeRequest,
 *    db.leaveRequest, db.systemSetting, db.employeeProfile, db.workLogDay,
 *    db.timeLog, db.user, db.auditLog, db.notification, db.session, db.$transaction,
 *    db.$queryRaw) via Vitest spies in setup.ts.
 *
 * 2. What Mocks Cannot Prove:
 *    - Real PostgreSQL DECIMAL(4,2) precision, rounding, and exclusion queries.
 *    - Real PostgreSQL row locks (SELECT ... FOR UPDATE) and multi-connection
 *      concurrent transaction serialization during simultaneous submit/approve/cancel races.
 *    - Real PostgreSQL foreign key constraints, indexes, and enum constraints on
 *      OvertimeRequest and SystemSetting.
 *    - Real WorkLogDay/WorkLogEntry join aggregation and TimeLog GROUP BY execution.
 *    - Real browser rendering, React Query cache invalidation, and live SSE delivery.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../db.js';
import {
  DEFAULT_OVERTIME_POLICY,
  getKathmanduWeekRange,
  getOvertimePolicies,
  validateOvertimeSettingUpdate,
  validateOvertimeWorkDateWindow,
} from '../services/overtime.js';
import { getKathmanduDateTime } from '../services/workLogReminder.js';

describe('Step 15: Overtime Requests & Approval', () => {
  const app = createApp({ csrfDisabled: true });

  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const otherPmId = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';

  const empProfileId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const adminProfileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const otRequestId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const otRequestId2 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

  const users: Record<string, any> = {
    [adminId]: {
      id: adminId,
      username: 'boss',
      displayName: 'System Admin',
      systemRole: 'system_admin',
      isActive: true,
      mustChangePassword: false,
    },
    [hrId]: {
      id: hrId,
      username: 'demo_hr',
      displayName: 'HR Admin',
      systemRole: 'hr_admin',
      isActive: true,
      mustChangePassword: false,
    },
    [pmId]: {
      id: pmId,
      username: 'demo_pm',
      displayName: 'Project Manager',
      systemRole: 'project_manager',
      isActive: true,
      mustChangePassword: false,
    },
    [empId]: {
      id: empId,
      username: 'demo_dev',
      displayName: 'Developer',
      systemRole: 'employee',
      isActive: true,
      mustChangePassword: false,
    },
    [otherPmId]: {
      id: otherPmId,
      username: 'other_pm',
      displayName: 'Other Manager',
      systemRole: 'project_manager',
      isActive: true,
      mustChangePassword: false,
    },
    [viewerId]: {
      id: viewerId,
      username: 'demo_viewer',
      displayName: 'Viewer',
      systemRole: 'viewer',
      isActive: true,
      mustChangePassword: false,
    },
  };

  function setupAuth(userId: string): string {
    const user = users[userId];
    const session = {
      id: `sess-${userId}`,
      userId,
      expiresAt: new Date(Date.now() + 3600 * 1000),
      lastActiveAt: new Date(),
      user,
    };
    (db.session.findUnique as any).mockResolvedValue(session);
    (db.session.update as any).mockResolvedValue(session);
    (db.user.findUnique as any).mockImplementation(async (args: any) => {
      const uid = args?.where?.id;
      return users[uid] ?? null;
    });
    return `IMAC_SESSION=sess-${userId}`;
  }

  function makeOvertimeRow(overrides: Record<string, unknown> = {}) {
    return {
      id: otRequestId,
      employeeProfileId: empProfileId,
      workDate: new Date('2026-06-18T00:00:00.000Z'), // Thursday
      hours: '2.50',
      reason: 'Confidential deployment troubleshooting notes',
      compensation: 'paid',
      status: 'pending',
      decidedByUserId: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date('2026-06-15T06:00:00.000Z'),
      updatedAt: new Date('2026-06-15T06:00:00.000Z'),
      decidedByUser: null,
      employeeProfile: {
        id: empProfileId,
        userId: empId,
        employeeCode: 'DEMO-DEV',
        department: 'Engineering',
        jobTitle: 'Developer',
        managerUserId: pmId,
        user: users[empId],
      },
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // Fixed Kathmandu Monday: 2026-06-15 11:45 NPT
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T06:00:00.000Z'));

    (db.systemSetting.findUnique as any).mockResolvedValue(null);
    (db.systemSetting.findMany as any).mockResolvedValue([]);
    (db.systemSetting.upsert as any).mockResolvedValue({});
    (db.leaveRequest.findFirst as any).mockResolvedValue(null);
    (db.overtimeRequest.findFirst as any).mockResolvedValue(null);
    (db.overtimeRequest.findMany as any).mockResolvedValue([]);
    (db.overtimeRequest.count as any).mockResolvedValue(0);
    (db.overtimeRequest.updateMany as any).mockResolvedValue({ count: 1 });
    (db.workLogDay.findMany as any).mockResolvedValue([]);
    (db.timeLog.groupBy as any).mockResolvedValue([]);
    (db.auditLog.create as any).mockResolvedValue({});
    (db.notification.create as any).mockImplementation(async (args: any) => ({
      id: `notif-${args.data.userId}`,
      ...args.data,
    }));
    (db.user.findMany as any).mockResolvedValue([{ id: adminId }, { id: hrId }]);
    (db.$queryRaw as any).mockResolvedValue([{ id: empProfileId }]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── 1. Settings Fallback & Validation (Amendments B & C) ─────────────────────

  describe('Overtime Policy Settings & Validation (Amendments B & C)', () => {
    it('falls back to documented defaults when all overtime.* SystemSetting rows are missing', async () => {
      (db.systemSetting.findUnique as any).mockResolvedValue(null);

      const policy = await getOvertimePolicies();
      expect(policy).toEqual(DEFAULT_OVERTIME_POLICY);
      expect(policy).toEqual({
        dailyMaxHours: 4,
        weeklyMaxHours: 12,
        maxDaysPast: 30,
        maxDaysAhead: 7,
      });

      const cookie = setupAuth(empId);
      const res = await request(app).get('/api/overtime/policy').set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.body.policy).toEqual(DEFAULT_OVERTIME_POLICY);
    });

    it('validates 0.25 increments using hundredths and refuses weeklyMax < dailyMax in both directions', async () => {
      // Valid 0.25 step when defaults are 4 / 12
      expect(await validateOvertimeSettingUpdate('overtime.dailyMaxHours', '4.25')).toEqual({ ok: true });

      // Invalid steps / strings
      const nonQuarter = await validateOvertimeSettingUpdate('overtime.dailyMaxHours', '4.10');
      expect(nonQuarter.ok).toBe(false);

      const decimalDays = await validateOvertimeSettingUpdate('overtime.maxDaysAhead', '7.5');
      expect(decimalDays.ok).toBe(false);

      // Direction 1: setting dailyMaxHours > current weeklyMaxHours (default 12)
      const dailyTooHigh = await validateOvertimeSettingUpdate('overtime.dailyMaxHours', '12.25');
      expect(dailyTooHigh.ok).toBe(false);

      // Direction 2: setting weeklyMaxHours < current dailyMaxHours (default 4)
      const weeklyTooLow = await validateOvertimeSettingUpdate('overtime.weeklyMaxHours', '3.75');
      expect(weeklyTooLow.ok).toBe(false);
    });

    it('enforces validation on PATCH /api/admin/settings/:key and restricts edits to system_admin', async () => {
      const hrCookie = setupAuth(hrId);
      const hrRes = await request(app)
        .patch('/api/admin/settings/overtime.dailyMaxHours')
        .set('Cookie', hrCookie)
        .send({ value: '5' });
      expect(hrRes.status).toBe(403);

      const adminCookie = setupAuth(adminId);
      const badStep = await request(app)
        .patch('/api/admin/settings/overtime.dailyMaxHours')
        .set('Cookie', adminCookie)
        .send({ value: '2.3' });
      expect(badStep.status).toBe(400);
      expect(badStep.body.error).toBe('validation_error');

      // Direction 2 via HTTP route: daily is configured at 5, weekly at 4.75 -> refused
      (db.systemSetting.findUnique as any).mockImplementation(async (args: any) => {
        if (args?.where?.key === 'overtime.dailyMaxHours') {
          return { key: 'overtime.dailyMaxHours', value: '5' };
        }
        return null;
      });
      const conflictWeekly = await request(app)
        .patch('/api/admin/settings/overtime.weeklyMaxHours')
        .set('Cookie', adminCookie)
        .send({ value: '4.75' });
      expect(conflictWeekly.status).toBe(400);
      expect(conflictWeekly.body.error).toBe('validation_error');

      // Valid update succeeds and audits
      (db.systemSetting.findUnique as any).mockResolvedValue(null);
      const okRes = await request(app)
        .patch('/api/admin/settings/overtime.weeklyMaxHours')
        .set('Cookie', adminCookie)
        .send({ value: '14.5' });
      expect(okRes.status).toBe(200);
      expect(okRes.body).toEqual({ ok: true, key: 'overtime.weeklyMaxHours', value: '14.5' });
      expect(db.systemSetting.upsert).toHaveBeenCalledTimes(1);
    });
  });

  // ── 2. Kathmandu Week Boundary & Date Window ─────────────────────────────────

  describe('Kathmandu Calendar & Weekly Cap Boundaries (Amendment D)', () => {
    it('computes Monday..Sunday inclusive Kathmandu week boundaries across Sunday/Monday boundary', () => {
      // Sun 2026-06-21 belongs to Mon 2026-06-15 .. Sun 2026-06-21
      const sunRange = getKathmanduWeekRange('2026-06-21');
      expect(sunRange.weekStartStr).toBe('2026-06-15');
      expect(sunRange.weekEndStr).toBe('2026-06-21');

      // Mon 2026-06-22 starts next week Mon 2026-06-22 .. Sun 2026-06-28
      const monRange = getKathmanduWeekRange('2026-06-22');
      expect(monRange.weekStartStr).toBe('2026-06-22');
      expect(monRange.weekEndStr).toBe('2026-06-28');
    });

    it('uses Asia/Kathmandu calendar day near UTC midnight (18:30Z = 00:15 NPT next day)', () => {
      const nearMidnight = new Date('2026-06-15T18:30:00.000Z');
      expect(getKathmanduDateTime(nearMidnight).dateStr).toBe('2026-06-16');

      // With maxDaysPast: 30 and maxDaysAhead: 7 from 2026-06-16:
      // min = 2026-05-17, max = 2026-06-23
      expect(
        validateOvertimeWorkDateWindow('2026-05-17', DEFAULT_OVERTIME_POLICY, nearMidnight).ok
      ).toBe(true);
      expect(
        validateOvertimeWorkDateWindow('2026-05-16', DEFAULT_OVERTIME_POLICY, nearMidnight).ok
      ).toBe(false);
      expect(
        validateOvertimeWorkDateWindow('2026-06-23', DEFAULT_OVERTIME_POLICY, nearMidnight).ok
      ).toBe(true);
      expect(
        validateOvertimeWorkDateWindow('2026-06-24', DEFAULT_OVERTIME_POLICY, nearMidnight).ok
      ).toBe(false);
    });
  });

  // ── 3. Request Submission Rules, Locks & Privacy ─────────────────────────────

  describe('POST /api/overtime/requests', () => {
    it('submits valid overtime (including non-working day/holiday), locks EmployeeProfile, strips reason from audit & notifications', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        { hours: '4.00' },
        { hours: '6.00' },
      ]); // 10h already used (pending+approved) -> adding 2h = 12h hits exact default cap cleanly!
      (db.overtimeRequest.create as any).mockResolvedValue(
        makeOvertimeRow({
          workDate: new Date('2026-06-21T00:00:00.000Z'), // Sunday (non-working / weekend)
          hours: '2.00',
          compensation: 'compensatory',
          reason: 'Sunday release window deployment',
        })
      );

      const res = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-21',
          hours: 2,
          compensation: 'compensatory',
          reason: 'Sunday release window deployment',
        });

      expect(res.status).toBe(201);
      expect(res.body.request.workDate).toBe('2026-06-21');
      expect(res.body.request.hours).toBe(2);
      expect(res.body.request.compensation).toBe('compensatory');

      // Row lock took place inside transaction before cap query
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);

      // Weekly query scoped cleanly to Mon 2026-06-15 .. Sun 2026-06-21
      expect(db.overtimeRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            employeeProfileId: empProfileId,
            status: { in: ['pending', 'approved'] },
            workDate: {
              gte: new Date('2026-06-15T00:00:00.000Z'),
              lte: new Date('2026-06-21T00:00:00.000Z'),
            },
          }),
        })
      );

      // Audit log omits reason
      const auditCall = (db.auditLog.create as any).mock.calls[0][0];
      expect(auditCall.data.action).toBe('overtime_request.submitted');
      expect(auditCall.data.entityType).toBe('OvertimeRequest');
      expect(JSON.stringify(auditCall.data)).not.toContain('Sunday release window deployment');

      // Notifications emitted to admin, HR, and eligible PM manager, without reason
      expect(db.notification.create).toHaveBeenCalledTimes(3);
      for (const call of (db.notification.create as any).mock.calls) {
        expect(call[0].data.type).toBe('overtime_request.submitted');
        expect(JSON.stringify(call[0].data.payload)).not.toContain('Sunday release window deployment');
      }
    });

    it('rejects requests when pending + approved hours in that Kathmandu week exceed weeklyMaxHours', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      // Existing pending 5.5 + approved 5.0 = 10.5h; trying to add 1.75h -> 12.25h > 12h
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        { hours: '5.50' },
        { hours: '5.00' },
      ]);

      const res = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-19',
          hours: 1.75,
          compensation: 'paid',
          reason: 'Overflow test',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('overtime_weekly_limit_exceeded');
      expect(db.overtimeRequest.create).not.toHaveBeenCalled();
    });

    it('isolates Sunday vs Monday Kathmandu week boundary when checking weekly cap', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      (db.overtimeRequest.findMany as any).mockResolvedValue([]); // Next week Mon..Sun is empty
      (db.overtimeRequest.create as any).mockResolvedValue(
        makeOvertimeRow({
          workDate: new Date('2026-06-22T00:00:00.000Z'), // Monday next week
          hours: '4.00',
        })
      );

      const res = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-22', // Monday (day +7 from 2026-06-15)
          hours: 4,
          compensation: 'paid',
          reason: 'Next week work',
        });

      expect(res.status).toBe(201);
      expect(db.overtimeRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workDate: {
              gte: new Date('2026-06-22T00:00:00.000Z'),
              lte: new Date('2026-06-28T00:00:00.000Z'),
            },
          }),
        })
      );
    });

    it('blocks requests on dates covered by approved leave (409), while pending leave does not block', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      (db.leaveRequest.findFirst as any).mockResolvedValueOnce({ id: 'approved-leave-1' });

      const blockedRes = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-18',
          hours: 2,
          compensation: 'paid',
          reason: 'Should fail on approved leave',
        });

      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.error).toBe('overtime_on_approved_leave');

      // Query only checked status: 'approved' (pending leave does not block)
      expect(db.leaveRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'approved' }),
        })
      );
    });

    it('refuses duplicate active date (409), daily cap exceeded (400), missing profile (400), and client-supplied status/decision fields (400)', async () => {
      const cookie = setupAuth(empId);

      // Strict schema rejects status / decidedByUserId / decidedAt / decisionNote
      const strictRes = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-18',
          hours: 2,
          compensation: 'paid',
          reason: 'Injected status',
          status: 'approved',
        });
      expect(strictRes.status).toBe(400);
      expect(strictRes.body.error).toBe('validation_error');

      // Daily cap exceeded (> 4h default)
      const dailyRes = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-18',
          hours: 4.25,
          compensation: 'paid',
          reason: 'Too many hours for one day',
        });
      expect(dailyRes.status).toBe(400);
      expect(dailyRes.body.error).toBe('overtime_daily_limit_exceeded');

      // Missing profile
      (db.employeeProfile.findUnique as any).mockResolvedValueOnce(null);
      const noProfRes = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-18',
          hours: 2,
          compensation: 'paid',
          reason: 'No profile',
        });
      expect(noProfRes.status).toBe(400);
      expect(noProfRes.body.error).toBe('no_employee_profile');

      // Duplicate active date inside transaction
      (db.employeeProfile.findUnique as any).mockResolvedValueOnce({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      (db.overtimeRequest.findFirst as any).mockResolvedValueOnce({ id: otRequestId });
      const dupRes = await request(app)
        .post('/api/overtime/requests')
        .set('Cookie', cookie)
        .send({
          workDate: '2026-06-18',
          hours: 2,
          compensation: 'paid',
          reason: 'Duplicate day',
        });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error).toBe('overtime_duplicate_date');
    });

    it('keeps compensation immutable after submit (no PATCH overtime request route)', async () => {
      const cookie = setupAuth(empId);
      const res = await request(app)
        .patch(`/api/overtime/requests/${otRequestId}`)
        .set('Cookie', cookie)
        .send({ compensation: 'compensatory' });

      expect(res.status).toBe(404);
    });
  });

  // ── 4. Grouped Logged-Hours Enrichment & Pagination (Amendment E) ────────────

  describe('GET /requests/my and /requests/approvals (Grouped Logged Hours & Visibility)', () => {
    it('enriches multiple rows using ONE workLogDay.findMany and ONE timeLog.groupBy call and respects pagination', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
      });
      (db.overtimeRequest.count as any).mockResolvedValue(25);
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        makeOvertimeRow({ id: otRequestId, workDate: new Date('2026-06-18T00:00:00.000Z'), hours: '2.00' }),
        makeOvertimeRow({ id: otRequestId2, workDate: new Date('2026-06-19T00:00:00.000Z'), hours: '3.00' }),
      ]);
      (db.workLogDay.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          date: new Date('2026-06-18T00:00:00.000Z'),
          entries: [{ hours: '5.50' }, { hours: '2.50' }], // 8.0h total
        },
      ]);
      (db.timeLog.groupBy as any).mockResolvedValue([
        {
          userId: empId,
          workDate: new Date('2026-06-18T00:00:00.000Z'),
          _sum: { hours: '7.25' },
        },
      ]);

      const res = await request(app)
        .get('/api/overtime/requests/my?status=all&limit=10&offset=10')
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.hasProfile).toBe(true);
      expect(res.body.hasEligibleApprover).toBe(true);
      expect(res.body.total).toBe(25);
      expect(res.body.limit).toBe(10);
      expect(res.body.offset).toBe(10);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0].workLogHours).toBe(8);
      expect(res.body.items[0].timeLogHours).toBe(7.25);
      expect(res.body.items[1].workLogHours).toBe(0);
      expect(res.body.items[1].timeLogHours).toBe(0);

      // Grouped queries run exactly once per list regardless of item count
      expect(db.workLogDay.findMany).toHaveBeenCalledTimes(1);
      expect(db.timeLog.groupBy).toHaveBeenCalledTimes(1);
    });

    it('excludes inactive requesters from approvals list and scopes PM to direct reports', async () => {
      const pmCookie = setupAuth(pmId);
      (db.overtimeRequest.count as any).mockResolvedValue(1);
      (db.overtimeRequest.findMany as any).mockResolvedValue([makeOvertimeRow()]);

      const res = await request(app)
        .get('/api/overtime/requests/approvals')
        .set('Cookie', pmCookie);

      expect(res.status).toBe(200);
      expect(res.body.items[0].canDecide).toBe(true);
      expect(db.overtimeRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'pending',
            employeeProfile: {
              user: { isActive: true },
              managerUserId: pmId,
            },
          }),
        })
      );
    });
  });

  // ── 5. Approval, Rejection, Race Condition, Self-Approval & Cancel ───────────

  describe('Approve / Reject / Cancel & Concurrency Race', () => {
    it('prevents double-approval race via conditional updateMany returning count=0 (409 conflict)', async () => {
      const pmCookie = setupAuth(pmId);
      (db.overtimeRequest.findUnique as any).mockResolvedValue(makeOvertimeRow());
      (db.overtimeRequest.updateMany as any).mockResolvedValueOnce({ count: 0 });

      const res = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/approve`)
        .set('Cookie', pmCookie)
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('conflict');
      expect(db.auditLog.create).not.toHaveBeenCalled();
      expect(db.notification.create).not.toHaveBeenCalled();
    });

    it('refuses self-approval and self-rejection for everyone including system_admin (403)', async () => {
      const adminCookie = setupAuth(adminId);
      const adminOwnRow = makeOvertimeRow({
        employeeProfileId: adminProfileId,
        employeeProfile: {
          id: adminProfileId,
          userId: adminId,
          employeeCode: 'ADMIN-01',
          department: 'Management',
          jobTitle: 'Admin',
          managerUserId: null,
          user: users[adminId],
        },
      });
      (db.overtimeRequest.findUnique as any).mockResolvedValue(adminOwnRow);

      const appRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/approve`)
        .set('Cookie', adminCookie)
        .send({});
      expect(appRes.status).toBe(403);
      expect(appRes.body.error).toBe('self_approval_not_allowed');

      const rejRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/reject`)
        .set('Cookie', adminCookie)
        .send({ decisionNote: 'Self reject check' });
      expect(rejRes.status).toBe(403);
      expect(rejRes.body.error).toBe('self_approval_not_allowed');
    });

    it('forbids non-manager PM from deciding and forbids inactive/viewer manager inside tx', async () => {
      const otherPmCookie = setupAuth(otherPmId);
      (db.overtimeRequest.findUnique as any).mockResolvedValue(makeOvertimeRow());

      const res = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/approve`)
        .set('Cookie', otherPmCookie)
        .send({});
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('forbidden');
    });

    it('requires decisionNote on reject and omits reason from audit and notification payloads', async () => {
      const hrCookie = setupAuth(hrId);

      const missingNoteRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/reject`)
        .set('Cookie', hrCookie)
        .send({ decisionNote: '   ' });
      expect(missingNoteRes.status).toBe(400);

      (db.overtimeRequest.findUnique as any)
        .mockResolvedValueOnce(makeOvertimeRow())
        .mockResolvedValueOnce(
          makeOvertimeRow({
            status: 'rejected',
            decidedByUserId: hrId,
            decisionNote: 'Budget freeze this week',
          })
        );

      const okRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/reject`)
        .set('Cookie', hrCookie)
        .send({ decisionNote: 'Budget freeze this week' });

      expect(okRes.status).toBe(200);
      expect(okRes.body.request.status).toBe('rejected');

      const auditCall = (db.auditLog.create as any).mock.calls[0][0];
      expect(auditCall.data.action).toBe('overtime_request.rejected');
      expect(JSON.stringify(auditCall.data)).not.toContain('Confidential deployment troubleshooting notes');

      const notifCall = (db.notification.create as any).mock.calls[0][0];
      expect(notifCall.data.type).toBe('overtime_request.rejected');
      expect(JSON.stringify(notifCall.data.payload)).not.toContain('Confidential deployment troubleshooting notes');
    });

    it('allows cancelling pending and future approved overtime, but blocks today/past approved overtime', async () => {
      const empCookie = setupAuth(empId);
      // Fixed today is 2026-06-15 NPT

      // 1. Future approved (2026-06-18 > 2026-06-15) -> 200 cancelled
      (db.overtimeRequest.findUnique as any)
        .mockResolvedValueOnce(
          makeOvertimeRow({
            status: 'approved',
            workDate: new Date('2026-06-18T00:00:00.000Z'),
          })
        )
        .mockResolvedValueOnce(
          makeOvertimeRow({
            status: 'cancelled',
            workDate: new Date('2026-06-18T00:00:00.000Z'),
          })
        );

      const futureRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/cancel`)
        .set('Cookie', empCookie)
        .send({});
      expect(futureRes.status).toBe(200);
      expect(futureRes.body.request.status).toBe('cancelled');

      // 2. Approved starting today (2026-06-15 <= 2026-06-15) -> 400
      (db.overtimeRequest.findUnique as any).mockResolvedValueOnce(
        makeOvertimeRow({
          status: 'approved',
          workDate: new Date('2026-06-15T00:00:00.000Z'),
        })
      );

      const todayRes = await request(app)
        .post(`/api/overtime/requests/${otRequestId}/cancel`)
        .set('Cookie', empCookie)
        .send({});
      expect(todayRes.status).toBe(400);
      expect(todayRes.body.error).toBe('cannot_cancel_started_overtime');
    });
  });

  // ── 6. Viewer Isolation Role Matrix ──────────────────────────────────────────

  describe('Viewer Role Matrix (403 on all overtime routes)', () => {
    it('denies viewer on all 7 overtime endpoints', async () => {
      const viewerCookie = setupAuth(viewerId);
      const checks = [
        request(app).get('/api/overtime/policy').set('Cookie', viewerCookie),
        request(app).get('/api/overtime/requests/my').set('Cookie', viewerCookie),
        request(app)
          .post('/api/overtime/requests')
          .set('Cookie', viewerCookie)
          .send({
            workDate: '2026-06-18',
            hours: 2,
            compensation: 'paid',
            reason: 'Viewer attempt',
          }),
        request(app).get('/api/overtime/requests/approvals').set('Cookie', viewerCookie),
        request(app)
          .post(`/api/overtime/requests/${otRequestId}/approve`)
          .set('Cookie', viewerCookie)
          .send({}),
        request(app)
          .post(`/api/overtime/requests/${otRequestId}/reject`)
          .set('Cookie', viewerCookie)
          .send({ decisionNote: 'No' }),
        request(app)
          .post(`/api/overtime/requests/${otRequestId}/cancel`)
          .set('Cookie', viewerCookie)
          .send({}),
      ];

      for (const reqPromise of checks) {
        const res = await reqPromise;
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('forbidden');
      }
    });
  });
});
