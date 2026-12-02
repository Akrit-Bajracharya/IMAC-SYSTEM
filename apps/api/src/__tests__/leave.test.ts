/**
 * Unit & Mock-Based Integration Tests for Step 13: Leave Policy Foundation.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOCK LIMITATIONS AND BOUNDARY DOCUMENTATION:
 *
 * 1. Mock-based Tests:
 *    The route tests in this suite mock Prisma client operations (db.leaveType,
 *    db.leaveBalance, db.holiday, db.employeeProfile, db.auditLog, db.session,
 *    db.$transaction) via Vitest spies in setup.ts.
 *
 * 2. What Mocks Cannot Prove:
 *    - Real PostgreSQL DECIMAL(6,2) precision, rounding, and overflow behavior.
 *    - Real PostgreSQL UNIQUE constraint races on LeaveType.code, Holiday(date, name),
 *      and LeaveBalance(employeeProfileId, leaveTypeId, year).
 *    - Real multi-connection transactional isolation on concurrent balance adjustments.
 *    - Real browser rendering, React Query cache invalidation, and live network flow.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../db.js';
import {
  applyBalanceAdjustment,
  computeRemainingDays,
  getKathmanduYear,
  getKathmanduYearDateRange,
} from '../services/leave.js';

describe('Step 13: Leave Policy Foundation', () => {
  const app = createApp({ csrfDisabled: true });

  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const emp2Id = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';

  const empProfileId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const emp2ProfileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const viewerProfileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const leaveTypeId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const holidayId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const balanceId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

  const users: Record<string, any> = {
    [adminId]: {
      id: adminId,
      username: 'boss',
      displayName: 'Boss',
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
    [emp2Id]: {
      id: emp2Id,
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
    return `IMAC_SESSION=sess-${userId}`;
  }

  function makeLeaveTypeRow(overrides: Record<string, unknown> = {}) {
    return {
      id: leaveTypeId,
      code: 'ANNUAL',
      name: 'Annual Leave',
      paid: true,
      annualAllowanceDays: '18.00',
      accrualMode: 'monthly',
      carryOverMaxDays: '6.00',
      requiresDocumentAfterDays: null,
      allowsHalfDay: true,
      preventNegativeBalance: false,
      active: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    (db.auditLog.create as any).mockResolvedValue({});
  });

  // ── 1. Balance Decimal & Half-Day Arithmetic ────────────────────────────────

  describe('1. Balance arithmetic with decimals and half days', () => {
    it.each([
      { allocated: 12, adjusted: 0, used: 0.5, expected: 11.5 },
      { allocated: 12.5, adjusted: 1.5, used: 3.5, expected: 10.5 },
      { allocated: 0.1, adjusted: 0.2, used: 0, expected: 0.3 }, // avoids binary float drift
      { allocated: 5, adjusted: -7.5, used: 0, expected: -2.5 }, // negative remaining allowed
      { allocated: 0, adjusted: 0, used: 1.5, expected: -1.5 },
    ])(
      'computes remaining($allocated + $adjusted - $used) = $expected',
      ({ allocated, adjusted, used, expected }) => {
        expect(computeRemainingDays(allocated, adjusted, used)).toBe(expected);
      }
    );

    it('applies half-day and decimal adjustments accurately', () => {
      const addRes = applyBalanceAdjustment({
        allocated: '18.00',
        adjusted: '1.50',
        used: '2.50',
        direction: 'add',
        amount: 0.5,
      });
      expect(addRes).toEqual({
        oldAdjusted: 1.5,
        newAdjusted: 2,
        delta: 0.5,
        oldRemaining: 17,
        newRemaining: 17.5,
      });

      const deductRes = applyBalanceAdjustment({
        allocated: '1.00',
        adjusted: '0.00',
        used: '0.50',
        direction: 'deduct',
        amount: 2.5,
      });
      expect(deductRes).toEqual({
        oldAdjusted: 0,
        newAdjusted: -2.5,
        delta: -2.5,
        oldRemaining: 0.5,
        newRemaining: -2,
      });
    });
  });

  // ── 2. Kathmandu Year Boundaries & Date-Range Filtering (Amendment B) ───────

  describe('2. Kathmandu year boundaries and holiday date-range filtering', () => {
    it.each([
      {
        name: '2026-12-31T18:14:59.999Z is still 2026-12-31 23:59:59 in Kathmandu',
        iso: '2026-12-31T18:14:59.999Z',
        expectedYear: 2026,
      },
      {
        name: '2026-12-31T18:15:00.000Z rolls over to 2027-01-01 00:00:00 in Kathmandu',
        iso: '2026-12-31T18:15:00.000Z',
        expectedYear: 2027,
      },
      {
        name: '2025-12-31T18:15:00.000Z rolls over to 2026 in Kathmandu',
        iso: '2025-12-31T18:15:00.000Z',
        expectedYear: 2026,
      },
    ])('$name', ({ iso, expectedYear }) => {
      expect(getKathmanduYear(new Date(iso))).toBe(expectedYear);
    });

    it('computes exact UTC date-only bounds for a Kathmandu year', () => {
      const { startDate, endExclusiveDate } = getKathmanduYearDateRange(2026);
      expect(startDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
      expect(endExclusiveDate.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    });

    it('GET /api/leave/holidays filters Holiday.date by Kathmandu year range and rejects extra query params (Amendments B & E)', async () => {
      const cookie = setupAuth(empId);
      (db.holiday.findMany as any).mockResolvedValue([
        {
          id: holidayId,
          date: new Date('2026-12-31T00:00:00.000Z'),
          name: 'Year End Holiday',
          optional: false,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        },
      ]);

      const res = await request(app)
        .get('/api/leave/holidays?year=2026')
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body.year).toBe(2026);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        date: '2026-12-31',
        name: 'Year End Holiday',
        optional: false,
      });

      expect(db.holiday.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            date: {
              gte: new Date('2026-01-01T00:00:00.000Z'),
              lt: new Date('2027-01-01T00:00:00.000Z'),
            },
          },
        })
      );

      // Extra query params rejected
      const badQuery = await request(app)
        .get('/api/leave/holidays?year=2026&optional=true')
        .set('Cookie', cookie);
      expect(badQuery.status).toBe(400);
      expect(badQuery.body.error).toBe('validation_error');
    });
  });

  // ── 3. Role Permission Matrix Across Endpoints ──────────────────────────────

  describe('3. Role permissions across admin and self-read leave endpoints', () => {
    it('allows system_admin and hr_admin on /api/admin/leave/* and denies project_manager, employee, viewer with 403', async () => {
      for (const roleUserId of [adminId, hrId]) {
        const cookie = setupAuth(roleUserId);
        (db.leaveType.findMany as any).mockResolvedValue([]);
        const res = await request(app).get('/api/admin/leave/types').set('Cookie', cookie);
        expect(res.status).toBe(200);
      }

      for (const nonAdminId of [pmId, empId, viewerId]) {
        const cookie = setupAuth(nonAdminId);

        const r1 = await request(app).get('/api/admin/leave/types').set('Cookie', cookie);
        expect(r1.status).toBe(403);

        const r2 = await request(app)
          .post('/api/admin/leave/types')
          .set('Cookie', cookie)
          .send({});
        expect(r2.status).toBe(403);

        const r3 = await request(app).get('/api/admin/leave/holidays').set('Cookie', cookie);
        expect(r3.status).toBe(403);

        const r4 = await request(app)
          .post('/api/admin/leave/holidays')
          .set('Cookie', cookie)
          .send({});
        expect(r4.status).toBe(403);

        const r5 = await request(app).get('/api/admin/leave/balances').set('Cookie', cookie);
        expect(r5.status).toBe(403);

        const r6 = await request(app)
          .post('/api/admin/leave/balances/adjust')
          .set('Cookie', cookie)
          .send({});
        expect(r6.status).toBe(403);
      }
    });

    it('allows all 5 roles to read GET /api/leave/holidays (Amendment E)', async () => {
      (db.holiday.findMany as any).mockResolvedValue([]);
      for (const uid of [adminId, hrId, pmId, empId, viewerId]) {
        const cookie = setupAuth(uid);
        const res = await request(app).get('/api/leave/holidays?year=2026').set('Cookie', cookie);
        expect(res.status).toBe(200);
      }
    });
  });

  // ── 4. Employee Own-Balance Isolation, No-Profile 200, and Viewer Behavior ──

  describe('4. Employee balance isolation, no-profile 200, and viewer behavior (Amendment D)', () => {
    it('returns ONLY caller own balances derived from req.user.id and refuses attempts to target another employee', async () => {
      const cookie = setupAuth(empId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({ id: empProfileId });
      (db.leaveBalance.findMany as any).mockResolvedValue([
        {
          id: balanceId,
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          allocated: '18.00',
          used: '2.50',
          adjusted: '0.50',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          leaveType: makeLeaveTypeRow(),
        },
      ]);

      const res = await request(app)
        .get('/api/leave/balances/my?year=2026')
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(db.employeeProfile.findUnique).toHaveBeenCalledWith({
        where: { userId: empId },
        select: { id: true },
      });
      expect(db.leaveBalance.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { employeeProfileId: empProfileId, year: 2026 },
        })
      );
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].remaining).toBe(16);

      // Attempting to pass another employeeProfileId or userId is rejected
      const idor1 = await request(app)
        .get(`/api/leave/balances/my?employeeProfileId=${emp2ProfileId}`)
        .set('Cookie', cookie);
      expect(idor1.status).toBe(400);

      const idor2 = await request(app)
        .get(`/api/leave/balances/my?userId=${emp2Id}`)
        .set('Cookie', cookie);
      expect(idor2.status).toBe(400);
    });

    it('returns 200 with an empty items list when caller has no EmployeeProfile', async () => {
      const cookie = setupAuth(adminId);
      (db.employeeProfile.findUnique as any).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/leave/balances/my?year=2026')
        .set('Cookie', cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ year: 2026, items: [] });
      expect(db.leaveBalance.findMany).not.toHaveBeenCalled();
    });

    it('viewer gets 200 with own balances when profile exists (or empty list when no profile), and 403 on admin endpoints', async () => {
      const cookie = setupAuth(viewerId);
      (db.employeeProfile.findUnique as any).mockResolvedValueOnce({ id: viewerProfileId });
      (db.leaveBalance.findMany as any).mockResolvedValueOnce([
        {
          id: balanceId,
          employeeProfileId: viewerProfileId,
          leaveTypeId,
          year: 2026,
          allocated: '18.00',
          used: '0.00',
          adjusted: '0.00',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          leaveType: makeLeaveTypeRow(),
        },
      ]);

      const withProfile = await request(app)
        .get('/api/leave/balances/my?year=2026')
        .set('Cookie', cookie);
      expect(withProfile.status).toBe(200);
      expect(withProfile.body.items).toHaveLength(1);

      (db.employeeProfile.findUnique as any).mockResolvedValueOnce(null);
      const withoutProfile = await request(app)
        .get('/api/leave/balances/my?year=2026')
        .set('Cookie', cookie);
      expect(withoutProfile.status).toBe(200);
      expect(withoutProfile.body).toEqual({ year: 2026, items: [] });

      const adminDenied = await request(app).get('/api/admin/leave/balances').set('Cookie', cookie);
      expect(adminDenied.status).toBe(403);
    });
  });

  // ── 5. Validation & Non-Destructive Deactivation (Amendment G) ──────────────

  describe('5. Validation rules and deactivation behavior (Amendment G)', () => {
    it('rejects invalid code, out-of-range/non-0.5 amounts, carryOver > annualAllowance, and unknown fields', async () => {
      const cookie = setupAuth(adminId);

      // Invalid code (lowercase / hyphen / too short)
      for (const badCode of ['annual', 'A', 'BAD-CODE']) {
        const res = await request(app)
          .post('/api/admin/leave/types')
          .set('Cookie', cookie)
          .send({
            code: badCode,
            name: 'Test',
            annualAllowanceDays: 10,
            carryOverMaxDays: 2,
          });
        expect(res.status).toBe(400);
      }

      // Non-0.5 step or out of 0..366 range
      for (const badDays of [-0.5, 366.5, 1.25, 0.3]) {
        const res = await request(app)
          .post('/api/admin/leave/types')
          .set('Cookie', cookie)
          .send({
            code: 'VALID_CODE',
            name: 'Test',
            annualAllowanceDays: badDays,
            carryOverMaxDays: 0,
          });
        expect(res.status).toBe(400);
      }

      // carryOverMaxDays > annualAllowanceDays
      const badCarry = await request(app)
        .post('/api/admin/leave/types')
        .set('Cookie', cookie)
        .send({
          code: 'VALID_CODE',
          name: 'Test',
          annualAllowanceDays: 10,
          carryOverMaxDays: 10.5,
        });
      expect(badCarry.status).toBe(400);

      // Unknown field rejected by .strict()
      const unknownField = await request(app)
        .post('/api/admin/leave/types')
        .set('Cookie', cookie)
        .send({
          code: 'VALID_CODE',
          name: 'Test',
          annualAllowanceDays: 10,
          carryOverMaxDays: 2,
          extraField: 'nope',
        });
      expect(unknownField.status).toBe(400);
    });

    it('rejects carryOver > annualAllowance when patching only one of the fields', async () => {
      const cookie = setupAuth(hrId);
      (db.leaveType.findUnique as any).mockResolvedValue(
        makeLeaveTypeRow({ annualAllowanceDays: '10.00', carryOverMaxDays: '5.00' })
      );

      const res = await request(app)
        .patch(`/api/admin/leave/types/${leaveTypeId}`)
        .set('Cookie', cookie)
        .send({ annualAllowanceDays: 4 });

      expect(res.status).toBe(400);
      expect(db.leaveType.update).not.toHaveBeenCalled();
    });

    it('deactivating a leave type updates active=false without deleting, and DELETE route does not exist', async () => {
      const cookie = setupAuth(adminId);
      (db.leaveType.findUnique as any).mockResolvedValue(makeLeaveTypeRow({ active: true }));
      (db.leaveType.update as any).mockResolvedValue(makeLeaveTypeRow({ active: false }));

      const res = await request(app)
        .patch(`/api/admin/leave/types/${leaveTypeId}`)
        .set('Cookie', cookie)
        .send({ active: false });

      expect(res.status).toBe(200);
      expect(res.body.leaveType.active).toBe(false);
      expect(db.leaveType.delete).not.toHaveBeenCalled();
      expect(db.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'leave_type.updated',
            entityType: 'LeaveType',
            entityId: leaveTypeId,
          }),
        })
      );

      const delRes = await request(app)
        .delete(`/api/admin/leave/types/${leaveTypeId}`)
        .set('Cookie', cookie);
      expect(delRes.status).toBe(404);
    });
  });

  // ── 6. Adjust Endpoint, Read-Only Used, Negative Balance Flag, Audit Logs ───

  describe('6. Balance adjust endpoint, read-only used, negative flag, and audit snapshots (Amendments C & H)', () => {
    it('rejects attempts to supply "used" or omit/blank "reason"', async () => {
      const cookie = setupAuth(hrId);

      const withUsed = await request(app)
        .post('/api/admin/leave/balances/adjust')
        .set('Cookie', cookie)
        .send({
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          direction: 'add',
          amount: 1,
          used: 5,
          reason: 'Should fail',
        });
      expect(withUsed.status).toBe(400);

      const blankReason = await request(app)
        .post('/api/admin/leave/balances/adjust')
        .set('Cookie', cookie)
        .send({
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          direction: 'add',
          amount: 1,
          reason: '   ',
        });
      expect(blankReason.status).toBe(400);

      const multiLineReason = await request(app)
        .post('/api/admin/leave/balances/adjust')
        .set('Cookie', cookie)
        .send({
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          direction: 'add',
          amount: 1,
          reason: 'Line 1\nLine 2',
        });
      expect(multiLineReason.status).toBe(400);
    });

    it('updates ONLY "adjusted", writes reason + old/new values to audit log, and allows negative remaining when preventNegativeBalance=false', async () => {
      const cookie = setupAuth(hrId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        employeeCode: 'DEMO-DEV',
      });
      (db.leaveType.findUnique as any).mockResolvedValue(
        makeLeaveTypeRow({ preventNegativeBalance: false })
      );
      (db.leaveBalance.findUnique as any).mockResolvedValue({
        id: balanceId,
        employeeProfileId: empProfileId,
        leaveTypeId,
        year: 2026,
        allocated: '2.00',
        used: '1.00',
        adjusted: '0.00',
      });
      (db.leaveBalance.upsert as any).mockResolvedValue({
        id: balanceId,
        employeeProfileId: empProfileId,
        leaveTypeId,
        year: 2026,
        allocated: '2.00',
        used: '1.00',
        adjusted: '-2.50',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-02T00:00:00Z'),
        leaveType: makeLeaveTypeRow({ preventNegativeBalance: false }),
      });

      const res = await request(app)
        .post('/api/admin/leave/balances/adjust')
        .set('Cookie', cookie)
        .send({
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          direction: 'deduct',
          amount: 2.5,
          reason: 'Advance leave deduction',
        });

      expect(res.status).toBe(200);
      expect(res.body.balance.adjusted).toBe(-2.5);
      expect(res.body.balance.remaining).toBe(-1.5);

      // Verify upsert update changed ONLY adjusted
      expect(db.leaveBalance.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { adjusted: -2.5 },
        })
      );

      // Verify audit log snapshot has old/new values and reason (and only codes/names/numbers)
      expect(db.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorUserId: hrId,
          action: 'leave_balance.adjusted',
          entityType: 'LeaveBalance',
          entityId: balanceId,
          beforeSnapshot: {
            employeeProfileId: empProfileId,
            employeeCode: 'DEMO-DEV',
            leaveTypeId,
            leaveTypeCode: 'ANNUAL',
            leaveTypeName: 'Annual Leave',
            year: 2026,
            adjusted: 0,
            remaining: 1,
          },
          afterSnapshot: {
            employeeProfileId: empProfileId,
            employeeCode: 'DEMO-DEV',
            leaveTypeId,
            leaveTypeCode: 'ANNUAL',
            leaveTypeName: 'Annual Leave',
            year: 2026,
            adjusted: -2.5,
            delta: -2.5,
            remaining: -1.5,
            adjustmentReason: 'Advance leave deduction',
          },
        }),
      });
    });

    it('refuses adjustment resulting in negative remaining balance when preventNegativeBalance=true', async () => {
      const cookie = setupAuth(adminId);
      (db.employeeProfile.findUnique as any).mockResolvedValue({
        id: empProfileId,
        employeeCode: 'DEMO-DEV',
      });
      (db.leaveType.findUnique as any).mockResolvedValue(
        makeLeaveTypeRow({ preventNegativeBalance: true })
      );
      (db.leaveBalance.findUnique as any).mockResolvedValue({
        id: balanceId,
        employeeProfileId: empProfileId,
        leaveTypeId,
        year: 2026,
        allocated: '2.00',
        used: '1.50',
        adjusted: '0.00',
      });

      const res = await request(app)
        .post('/api/admin/leave/balances/adjust')
        .set('Cookie', cookie)
        .send({
          employeeProfileId: empProfileId,
          leaveTypeId,
          year: 2026,
          direction: 'deduct',
          amount: 1,
          reason: 'Should refuse negative',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('negative_balance_not_allowed');
      expect(db.leaveBalance.upsert).not.toHaveBeenCalled();
      expect(db.auditLog.create).not.toHaveBeenCalled();
    });
  });
});
