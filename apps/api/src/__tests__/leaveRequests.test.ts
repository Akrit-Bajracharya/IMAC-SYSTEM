/**
 * Unit & Mock-Based Integration Tests for Step 14: Leave Requests & Approval.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOCK LIMITATIONS AND BOUNDARY DOCUMENTATION:
 *
 * 1. Mock-based Tests:
 *    The route tests in this suite mock Prisma client operations (db.leaveRequest,
 *    db.leaveType, db.leaveBalance, db.holiday, db.employeeProfile, db.user,
 *    db.auditLog, db.notification, db.session, db.$transaction, db.$queryRaw)
 *    via Vitest spies in setup.ts.
 *
 * 2. What Mocks Cannot Prove:
 *    - Real PostgreSQL DECIMAL(6,2) precision, rounding, and atomic increment/decrement.
 *    - Real PostgreSQL row locks (SELECT ... FOR UPDATE) and multi-connection
 *      concurrent transaction serialization during simultaneous submit/approve/cancel races.
 *    - Real PostgreSQL foreign key / unique constraints on LeaveRequest and LeaveBalance.
 *    - Real browser rendering, React Query cache invalidation, and live network calls.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../db.js';
import {
  computeLeaveRequestDays,
  validateLeaveRequestDateWindow,
} from '../services/leave.js';
import { getKathmanduDateTime } from '../services/workLogReminder.js';

describe('Step 14: Leave Requests & Approval', () => {
  const app = createApp({ csrfDisabled: true });

  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const otherEmpId = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';

  const empProfileId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherProfileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const adminProfileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const leaveTypeId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const requestId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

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
    [otherEmpId]: {
      id: otherEmpId,
      username: 'demo_designer',
      displayName: 'Designer',
      systemRole: 'employee',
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

  function makeLeaveType(overrides: Record<string, unknown> = {}) {
    return {
      id: leaveTypeId,
      code: 'ANNUAL',
      name: 'Annual Leave',
      paid: true,
      annualAllowanceDays: '18.00',
      accrualMode: 'annual_upfront',
      carryOverMaxDays: '5.00',
      requiresDocumentAfterDays: 3,
      allowsHalfDay: true,
      preventNegativeBalance: true,
      active: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    };
  }

  function makeLeaveRequestRow(overrides: Record<string, unknown> = {}) {
    return {
      id: requestId,
      employeeProfileId: empProfileId,
      leaveTypeId,
      startDate: new Date('2026-06-22T00:00:00.000Z'), // Monday
      endDate: new Date('2026-06-23T00:00:00.000Z'), // Tuesday
      startHalf: false,
      endHalf: false,
      days: '2.00',
      reason: 'Private family travel reason',
      status: 'pending',
      decidedByUserId: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date('2026-06-15T06:00:00.000Z'),
      updatedAt: new Date('2026-06-15T06:00:00.000Z'),
      leaveType: makeLeaveType(),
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

    (db.auditLog.create as any).mockResolvedValue({});
    (db.notification.create as any).mockImplementation(async (args: any) => ({
      id: `notif-${args.data.userId}`,
      ...args.data,
    }));
    (db.user.findMany as any).mockResolvedValue([{ id: adminId }]);
    (db.holiday.findMany as any).mockResolvedValue([]);
    (db.leaveRequest.updateMany as any).mockResolvedValue({ count: 1 });
    (db.$queryRaw as any).mockResolvedValue([{ id: empProfileId }]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── 1. Pure Day Counting & Kathmandu Boundaries ─────────────────────────────

  describe('1. Day counting with holidays, weekends, half days, and Kathmandu boundary', () => {
    it('excludes weekends based on workingDaysPerWeek and excludes only non-optional holidays', () => {
      // 2026-06-19 (Fri) to 2026-06-22 (Mon): Fri, Sat, Sun, Mon
      // For workingDaysPerWeek=5 (Mon-Fri): Fri + Mon = 2 working days
      const res = computeLeaveRequestDays({
        startDateStr: '2026-06-19',
        endDateStr: '2026-06-22',
        startHalf: false,
        endHalf: false,
        allowsHalfDay: true,
        workingDaysPerWeek: 5,
        holidayDates: new Set(), // optional holidays NOT in this set
      });
      expect(res).toEqual({ ok: true, days: 2 });

      // Excluding Monday 2026-06-22 as a non-optional holiday leaves 1 working day (Fri)
      const withHoliday = computeLeaveRequestDays({
        startDateStr: '2026-06-19',
        endDateStr: '2026-06-22',
        startHalf: false,
        endHalf: false,
        allowsHalfDay: true,
        workingDaysPerWeek: 5,
        holidayDates: new Set(['2026-06-22']),
      });
      expect(withHoliday).toEqual({ ok: true, days: 1 });
    });

    it('supports startHalf and endHalf when allowsHalfDay=true, and refuses when disallowed or zero days', () => {
      // Single day half
      expect(
        computeLeaveRequestDays({
          startDateStr: '2026-06-16',
          endDateStr: '2026-06-16',
          startHalf: true,
          endHalf: false,
          allowsHalfDay: true,
          workingDaysPerWeek: 5,
          holidayDates: new Set(),
        })
      ).toEqual({ ok: true, days: 0.5 });

      // Multi-day with both halves -> 3 working days - 0.5 - 0.5 = 2.0
      expect(
        computeLeaveRequestDays({
          startDateStr: '2026-06-16',
          endDateStr: '2026-06-18',
          startHalf: true,
          endHalf: true,
          allowsHalfDay: true,
          workingDaysPerWeek: 5,
          holidayDates: new Set(),
        })
      ).toEqual({ ok: true, days: 2 });

      // Half-day disallowed
      const disallowed = computeLeaveRequestDays({
        startDateStr: '2026-06-16',
        endDateStr: '2026-06-16',
        startHalf: true,
        endHalf: false,
        allowsHalfDay: false,
        workingDaysPerWeek: 5,
        holidayDates: new Set(),
      });
      expect(disallowed.ok).toBe(false);
      if (!disallowed.ok) expect(disallowed.error).toBe('half_day_not_allowed');

      // Zero working days (Saturday-Sunday on 5-day week)
      const zeroDays = computeLeaveRequestDays({
        startDateStr: '2026-06-20',
        endDateStr: '2026-06-21',
        startHalf: false,
        endHalf: false,
        allowsHalfDay: true,
        workingDaysPerWeek: 5,
        holidayDates: new Set(),
      });
      expect(zeroDays.ok).toBe(false);
      if (!zeroDays.ok) expect(zeroDays.error).toBe('zero_working_days');
    });

    it('respects Kathmandu midnight boundary (18:14:59Z vs 18:15:00Z) for 30-day window and cross-year', () => {
      // 2026-06-15T18:14:59.999Z -> still 2026-06-15 in Kathmandu (minDate = 2026-05-16)
      const beforeMidnight = new Date('2026-06-15T18:14:59.999Z');
      expect(getKathmanduDateTime(beforeMidnight).dateStr).toBe('2026-06-15');
      expect(
        validateLeaveRequestDateWindow('2026-05-16', '2026-05-16', beforeMidnight).ok
      ).toBe(true);

      // 2026-06-15T18:15:00.000Z -> rolls over to 2026-06-16 in Kathmandu (minDate = 2026-05-17)
      const afterMidnight = new Date('2026-06-15T18:15:00.000Z');
      expect(getKathmanduDateTime(afterMidnight).dateStr).toBe('2026-06-16');
      const tooOld = validateLeaveRequestDateWindow('2026-05-16', '2026-05-16', afterMidnight);
      expect(tooOld.ok).toBe(false);
      if (!tooOld.ok) expect(tooOld.error).toBe('date_out_of_range');

      // Amendment G: cross-year refused with clear message
      const crossYear = validateLeaveRequestDateWindow(
        '2026-12-30',
        '2027-01-02',
        new Date('2026-12-20T06:00:00.000Z')
      );
      expect(crossYear.ok).toBe(false);
      if (!crossYear.ok) {
        expect(crossYear.error).toBe('cross_year_not_allowed');
        expect(crossYear.message).toContain('split');
      }
    });
  });

  // ── 2. Submission Rules, FOR UPDATE Lock, Overlap, Balance, Optional Holiday ─

  describe('2. Submit leave request rules & transaction safety', () => {
    it('rejects client-supplied days via strict schema, inactive leave types, and >1 year ahead', async () => {
      const cookie = setupAuth(empId);

      // Client sends days
      const withDays = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-22',
          days: 1,
          reason: 'Should reject',
        });
      expect(withDays.status).toBe(400);

      // > 1 year ahead
      const tooFar = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2027-06-16',
          endDate: '2027-06-16',
          reason: 'Next year',
        });
      expect(tooFar.status).toBe(400);
      expect(tooFar.body.error).toBe('date_out_of_range');

      // Inactive leave type
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
        workingDaysPerWeek: 5,
      });
      (db.leaveType.findUnique as any).mockResolvedValue(makeLeaveType({ active: false }));

      const inactiveRes = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-22',
          reason: 'Inactive type',
        });
      expect(inactiveRes.status).toBe(400);
      expect(inactiveRes.body.error).toBe('inactive_leave_type');
    });

    it('acquires FOR UPDATE row lock on EmployeeProfile, checks overlap, excludes only optional:false holidays, and omits reason from audit/notifications', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
        workingDaysPerWeek: 5,
      });
      (db.leaveType.findUnique as any).mockResolvedValue(makeLeaveType({ preventNegativeBalance: true }));
      // Query filters optional: false so optional holidays are not returned
      (db.holiday.findMany as any).mockResolvedValue([
        { date: new Date('2026-06-23T00:00:00.000Z') }, // Tue is non-optional holiday
      ]);
      (db.leaveRequest.findFirst as any).mockResolvedValue(null);
      (db.leaveBalance.findUnique as any).mockResolvedValue({
        allocated: '10.00',
        adjusted: '0.00',
        used: '0.00',
      });
      (db.leaveRequest.create as any).mockImplementation(async (args: any) =>
        makeLeaveRequestRow({
          days: args.data.days,
          reason: args.data.reason,
          startDate: args.data.startDate,
          endDate: args.data.endDate,
        })
      );

      const res = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-24', // Mon, Tue(holiday), Wed -> 2 working days
          reason: 'CONFIDENTIAL_MEDICAL_REASON',
        });

      expect(res.status).toBe(201);
      expect(res.body.request.days).toBe(2);

      // Amendment F: holiday query explicitly filtered optional: false
      expect(db.holiday.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ optional: false }),
        })
      );

      // Amendment B: FOR UPDATE lock on EmployeeProfile executed inside tx
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      const rawQuery = (db.$queryRaw as any).mock.calls[0][0];
      const rawSqlText = Array.isArray(rawQuery?.strings)
        ? rawQuery.strings.join('')
        : String(rawQuery);
      expect(rawSqlText).toContain('FOR UPDATE');

      // Audit log MUST NOT contain reason
      const auditCall = (db.auditLog.create as any).mock.calls[0][0].data;
      expect(auditCall.action).toBe('leave_request.submitted');
      expect(auditCall.entityType).toBe('LeaveRequest');
      expect(JSON.stringify(auditCall)).not.toContain('CONFIDENTIAL_MEDICAL_REASON');
      expect(auditCall.afterSnapshot).not.toHaveProperty('reason');

      // Notifications created ONLY for system_admin users (not manager, not hr_admin), NO reason in payload
      expect(db.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isActive: true,
            systemRole: 'system_admin',
            id: { not: empId },
          }),
        })
      );
      expect(db.notification.create).toHaveBeenCalledTimes(1);
      for (const call of (db.notification.create as any).mock.calls) {
        const notifData = call[0].data;
        expect(notifData.type).toBe('leave_request.submitted');
        expect(notifData.userId).toBe(adminId);
        expect(notifData.userId).not.toBe(pmId);
        expect(notifData.userId).not.toBe(hrId);
        expect(notifData.payload).not.toHaveProperty('reason');
        expect(JSON.stringify(notifData)).not.toContain('CONFIDENTIAL_MEDICAL_REASON');
      }
    });

    it('returns 409 on overlapping pending/approved request and enforces preventNegativeBalance', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
        workingDaysPerWeek: 5,
      });
      (db.leaveType.findUnique as any).mockResolvedValue(
        makeLeaveType({ preventNegativeBalance: true })
      );

      // Overlap case
      (db.leaveRequest.findFirst as any).mockResolvedValueOnce({ id: 'existing-req' });
      const overlapRes = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-22',
          reason: 'Overlap test',
        });
      expect(overlapRes.status).toBe(409);
      expect(overlapRes.body.error).toBe('leave_overlap');

      // Insufficient balance when preventNegativeBalance=true
      (db.leaveRequest.findFirst as any).mockResolvedValue(null);
      (db.leaveBalance.findUnique as any).mockResolvedValueOnce({
        allocated: '0.50',
        adjusted: '0.00',
        used: '0.00',
      });
      const insuffRes = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-23',
          reason: '2 days on 0.5 balance',
        });
      expect(insuffRes.status).toBe(400);
      expect(insuffRes.body.error).toBe('insufficient_leave_balance');

      // Allowed when preventNegativeBalance=false
      (db.leaveType.findUnique as any).mockResolvedValueOnce(
        makeLeaveType({ preventNegativeBalance: false })
      );
      (db.leaveRequest.create as any).mockResolvedValueOnce(makeLeaveRequestRow({ days: '2.00' }));
      const negAllowed = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-23',
          reason: 'Allowed negative',
        });
      expect(negAllowed.status).toBe(201);
    });

    it('notifies system_admin only on submit (never manager or hr_admin)', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        userId: empId,
        managerUserId: pmId,
        workingDaysPerWeek: 5,
      });
      (db.leaveType.findUnique as any).mockResolvedValue(
        makeLeaveType({ preventNegativeBalance: false })
      );
      (db.leaveRequest.findFirst as any).mockResolvedValue(null);
      (db.leaveRequest.create as any).mockResolvedValue(makeLeaveRequestRow({ days: '1.00' }));

      const res = await request(app)
        .post('/api/leave/requests')
        .set('Cookie', cookie)
        .send({
          leaveTypeId,
          startDate: '2026-06-22',
          endDate: '2026-06-22',
          reason: 'Notify system_admin only',
        });

      expect(res.status).toBe(201);
      const notifiedUserIds = (db.notification.create as any).mock.calls.map(
        (c: any) => c[0].data.userId
      );
      expect(notifiedUserIds).toEqual([adminId]);
      expect(notifiedUserIds).not.toContain(pmId);
      expect(notifiedUserIds).not.toContain(hrId);
      expect(notifiedUserIds).not.toContain(viewerId);
    });
  });

  // ── 3. Atomic Approval, Race Condition (409), Self-Approval, Reject, Cancel ─

  describe('3. Approval, race condition, self-approval, rejection, and cancellation', () => {
    it('system_admin approves atomically using LeaveBalance.used increment and writes audit + notification without reason', async () => {
      const cookie = setupAuth(adminId);
      const row = makeLeaveRequestRow({ days: '2.00', reason: 'SECRET_REASON_TEXT' });
      (db.leaveRequest.findUnique as any)
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...row, status: 'approved', decidedByUserId: adminId });
      (db.leaveRequest.updateMany as any).mockResolvedValue({ count: 1 });
      (db.leaveBalance.upsert as any).mockResolvedValue({
        id: 'bal-1',
        allocated: '10.00',
        adjusted: '0.00',
        used: '2.00',
      });

      const res = await request(app)
        .post(`/api/leave/requests/${requestId}/approve`)
        .set('Cookie', cookie)
        .send({ decisionNote: 'Enjoy your time off' });

      expect(res.status).toBe(200);
      expect(res.body.request.status).toBe('approved');

      // Amendment A: atomic increment on used, never read-modify-write
      expect(db.leaveBalance.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { used: { increment: 2 } },
        })
      );

      const auditData = (db.auditLog.create as any).mock.calls[0][0].data;
      expect(auditData.action).toBe('leave_request.approved');
      expect(JSON.stringify(auditData)).not.toContain('SECRET_REASON_TEXT');

      const notifData = (db.notification.create as any).mock.calls[0][0].data;
      expect(notifData.type).toBe('leave_request.approved');
      expect(notifData.userId).toBe(empId);
      expect(notifData.payload).not.toHaveProperty('reason');
    });

    it('returns 403 when project_manager, hr_admin, or employee attempts to approve or reject leave', async () => {
      for (const nonSystemAdminId of [pmId, hrId, otherEmpId]) {
        const cookie = setupAuth(nonSystemAdminId);
        const approveRes = await request(app)
          .post(`/api/leave/requests/${requestId}/approve`)
          .set('Cookie', cookie)
          .send({ decisionNote: 'Trying to approve' });
        expect(approveRes.status).toBe(403);
        expect(approveRes.body.error).toBe('forbidden');

        const rejectRes = await request(app)
          .post(`/api/leave/requests/${requestId}/reject`)
          .set('Cookie', cookie)
          .send({ decisionNote: 'Trying to reject' });
        expect(rejectRes.status).toBe(403);
        expect(rejectRes.body.error).toBe('forbidden');
      }
      expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
    });

    it('returns 409 when concurrent/second decision runs (updateMany count === 0)', async () => {
      const cookie = setupAuth(adminId);
      (db.leaveRequest.findUnique as any).mockResolvedValue(makeLeaveRequestRow());
      (db.leaveRequest.updateMany as any).mockResolvedValueOnce({ count: 0 });

      const res = await request(app)
        .post(`/api/leave/requests/${requestId}/approve`)
        .set('Cookie', cookie)
        .send({});

      expect(res.status).toBe(409);
      expect(db.leaveBalance.upsert).not.toHaveBeenCalled();
      expect(db.auditLog.create).not.toHaveBeenCalled();
    });

    it('throws inside transaction to roll back when atomic increment breaches preventNegativeBalance', async () => {
      const cookie = setupAuth(adminId);
      (db.leaveRequest.findUnique as any).mockResolvedValue(
        makeLeaveRequestRow({
          days: '3.00',
          leaveType: makeLeaveType({ preventNegativeBalance: true }),
        })
      );
      (db.leaveRequest.updateMany as any).mockResolvedValue({ count: 1 });
      (db.leaveBalance.upsert as any).mockResolvedValue({
        id: 'bal-1',
        allocated: '2.00',
        adjusted: '0.00',
        used: '3.00', // remaining = -1.00 < 0
      });

      const res = await request(app)
        .post(`/api/leave/requests/${requestId}/approve`)
        .set('Cookie', cookie)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('insufficient_leave_balance');
      expect(db.auditLog.create).not.toHaveBeenCalled();
    });

    it('refuses self-approval and self-rejection (403) for system_admin', async () => {
      const cookie = setupAuth(adminId);
      const selfRow = makeLeaveRequestRow({
        employeeProfileId: adminProfileId,
        employeeProfile: {
          id: adminProfileId,
          userId: adminId,
          employeeCode: 'SELF',
          department: 'Ops',
          jobTitle: 'Admin',
          managerUserId: adminId,
          user: users[adminId],
        },
      });
      (db.leaveRequest.findUnique as any).mockResolvedValue(selfRow);

      const approveRes = await request(app)
        .post(`/api/leave/requests/${requestId}/approve`)
        .set('Cookie', cookie)
        .send({});
      expect(approveRes.status).toBe(403);
      expect(approveRes.body.error).toBe('self_approval_not_allowed');

      const rejectRes = await request(app)
        .post(`/api/leave/requests/${requestId}/reject`)
        .set('Cookie', cookie)
        .send({ decisionNote: 'Self reject check' });
      expect(rejectRes.status).toBe(403);
      expect(rejectRes.body.error).toBe('self_approval_not_allowed');
    });

    it('requires decisionNote on reject and allows system_admin to reject with employee notification', async () => {
      const cookieAdmin = setupAuth(adminId);
      const missingNote = await request(app)
        .post(`/api/leave/requests/${requestId}/reject`)
        .set('Cookie', cookieAdmin)
        .send({ decisionNote: '   ' });
      expect(missingNote.status).toBe(400);

      // system_admin rejects cleanly and notifies employee
      const freshCookieAdmin = setupAuth(adminId);
      const row = makeLeaveRequestRow({ reason: 'PRIVATE_REASON' });
      (db.leaveRequest.findUnique as any)
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...row, status: 'rejected', decisionNote: 'Coverage needed' });
      (db.leaveRequest.updateMany as any).mockResolvedValueOnce({ count: 1 });

      const ok = await request(app)
        .post(`/api/leave/requests/${requestId}/reject`)
        .set('Cookie', freshCookieAdmin)
        .send({ decisionNote: 'Coverage needed' });
      expect(ok.status).toBe(200);
      expect(ok.body.request.status).toBe('rejected');
      expect(JSON.stringify((db.auditLog.create as any).mock.calls[0][0].data)).not.toContain(
        'PRIVATE_REASON'
      );
      const notifData = (db.notification.create as any).mock.calls[0][0].data;
      expect(notifData.type).toBe('leave_request.rejected');
      expect(notifData.userId).toBe(empId);
    });

    it('cancels pending request without touching balance, restores used atomically for approved future request, and refuses started approved request', async () => {
      const cookie = setupAuth(empId);

      // 1. Approved future request (2026-06-22 > 2026-06-15) -> restores used atomically
      const futureApproved = makeLeaveRequestRow({
        status: 'approved',
        days: '2.00',
        startDate: new Date('2026-06-22T00:00:00.000Z'),
        endDate: new Date('2026-06-23T00:00:00.000Z'),
      });
      (db.leaveRequest.findUnique as any)
        .mockResolvedValueOnce(futureApproved)
        .mockResolvedValueOnce({ ...futureApproved, status: 'cancelled' });
      (db.leaveRequest.updateMany as any).mockResolvedValueOnce({ count: 1 });
      (db.leaveBalance.update as any).mockResolvedValueOnce({
        id: 'bal-1',
        allocated: '10.00',
        adjusted: '0.00',
        used: '0.00',
      });

      const cancelFuture = await request(app)
        .post(`/api/leave/requests/${requestId}/cancel`)
        .set('Cookie', cookie)
        .send({});
      expect(cancelFuture.status).toBe(200);
      expect(cancelFuture.body.request.status).toBe('cancelled');
      expect(db.leaveBalance.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { used: { decrement: 2 } },
        })
      );

      // 2. Approved request starting today (2026-06-15 <= 2026-06-15) -> refused 400
      const startedApproved = makeLeaveRequestRow({
        status: 'approved',
        startDate: new Date('2026-06-15T00:00:00.000Z'),
      });
      (db.leaveRequest.findUnique as any).mockResolvedValueOnce(startedApproved);

      const cancelStarted = await request(app)
        .post(`/api/leave/requests/${requestId}/cancel`)
        .set('Cookie', cookie)
        .send({});
      expect(cancelStarted.status).toBe(400);
      expect(cancelStarted.body.error).toBe('cannot_cancel_started_leave');

      // 3. Another employee cannot cancel -> 403
      const otherCookie = setupAuth(otherEmpId);
      (db.leaveRequest.findUnique as any).mockResolvedValueOnce(makeLeaveRequestRow());
      const cancelOther = await request(app)
        .post(`/api/leave/requests/${requestId}/cancel`)
        .set('Cookie', otherCookie)
        .send({});
      expect(cancelOther.status).toBe(403);
    });
  });

  // ── 4. Role, Visibility, Viewer Exclusion, and Empty Profile/Approver Notices ─

  describe('4. Visibility, viewer exclusion (Amendment D), and notices (Amendments E & I)', () => {
    it('denies viewer (403) on ALL leave-request endpoints', async () => {
      const cookie = setupAuth(viewerId);

      expect((await request(app).get('/api/leave/types').set('Cookie', cookie)).status).toBe(403);
      expect((await request(app).get('/api/leave/requests/my').set('Cookie', cookie)).status).toBe(403);
      expect(
        (
          await request(app)
            .post('/api/leave/requests')
            .set('Cookie', cookie)
            .send({
              leaveTypeId,
              startDate: '2026-06-22',
              endDate: '2026-06-22',
              reason: 'Viewer attempt',
            })
        ).status
      ).toBe(403);
      expect(
        (await request(app).post(`/api/leave/requests/${requestId}/cancel`).set('Cookie', cookie).send({})).status
      ).toBe(403);
      expect(
        (await request(app).get('/api/leave/requests/approvals').set('Cookie', cookie)).status
      ).toBe(403);
      expect(
        (await request(app).post(`/api/leave/requests/${requestId}/approve`).set('Cookie', cookie).send({})).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/leave/requests/${requestId}/reject`)
            .set('Cookie', cookie)
            .send({ decisionNote: 'No' })
        ).status
      ).toBe(403);
    });

    it('returns hasProfile:false when employee has no profile, and hasEligibleApprover:false when no approvers exist', async () => {
      const cookie = setupAuth(empId);

      // No profile
      (db.employeeProfile.findUnique as any).mockResolvedValueOnce(null);
      const noProfileRes = await request(app)
        .get('/api/leave/requests/my')
        .set('Cookie', cookie);
      expect(noProfileRes.status).toBe(200);
      expect(noProfileRes.body).toEqual({
        hasProfile: false,
        hasEligibleApprover: false,
        workingDaysPerWeek: null,
        items: [],
      });

      // Profile exists, no manager and no active admins
      (db.employeeProfile.findUnique as any).mockResolvedValueOnce({
        id: empProfileId,
        userId: empId,
        managerUserId: null,
        workingDaysPerWeek: 5,
      });
      (db.user.findMany as any).mockResolvedValueOnce([]);
      (db.leaveRequest.findMany as any).mockResolvedValueOnce([]);
      const noApproverRes = await request(app)
        .get('/api/leave/requests/my')
        .set('Cookie', cookie);
      expect(noApproverRes.status).toBe(200);
      expect(noApproverRes.body.hasProfile).toBe(true);
      expect(noApproverRes.body.hasEligibleApprover).toBe(false);
    });

    it('returns 403 on GET /api/leave/requests/approvals for non-system_admin roles and excludes inactive requesters for system_admin', async () => {
      for (const nonAdminId of [pmId, hrId, empId]) {
        const cookie = setupAuth(nonAdminId);
        const deniedRes = await request(app)
          .get('/api/leave/requests/approvals?status=pending')
          .set('Cookie', cookie);
        expect(deniedRes.status).toBe(403);
      }

      const adminCookie = setupAuth(adminId);
      (db.leaveRequest.findMany as any).mockResolvedValueOnce([
        makeLeaveRequestRow(),
        makeLeaveRequestRow({
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          employeeProfileId: adminProfileId,
          employeeProfile: {
            id: adminProfileId,
            userId: adminId,
            employeeCode: 'ADM',
            department: 'IT',
            jobTitle: 'Admin',
            managerUserId: null,
            user: users[adminId],
          },
        }),
      ]);
      const adminRes = await request(app)
        .get('/api/leave/requests/approvals')
        .set('Cookie', adminCookie);
      expect(adminRes.status).toBe(200);
      expect(db.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'pending',
            employeeProfile: {
              user: { isActive: true },
            },
          },
        })
      );
      // Admin sees all active staff requests, with canDecide=false on own request
      expect(adminRes.body.items[0].canDecide).toBe(true);
      expect(adminRes.body.items[1].canDecide).toBe(false);
    });
  });
});
