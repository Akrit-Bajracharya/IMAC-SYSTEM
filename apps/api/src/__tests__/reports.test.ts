/**
 * Unit & Mock-Based Integration Tests for Step 16:
 * Team Leave Calendar & HR/Admin Leave and Overtime Reports.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOCK LIMITATIONS AND BOUNDARY DOCUMENTATION:
 *
 * 1. Mock-based Tests:
 *    The route tests mock Prisma queries (db.leaveRequest, db.holiday, db.leaveType,
 *    db.leaveBalance, db.overtimeRequest, db.session) via Vitest spies in setup.ts.
 *
 * 2. What Mocks Cannot Prove:
 *    - Real PostgreSQL date overlap comparisons on @db.Date columns.
 *    - Real PostgreSQL Decimal(6,2) / Decimal(4,2) storage & precision.
 *    - Real browser CSV download & Excel/LibreOffice spreadsheet rendering.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../db.js';

describe('Step 16: Team Calendar & Admin Reports', () => {
  const app = createApp({ csrfDisabled: true });

  const adminId = '11111111-1111-4111-8111-111111111111';
  const hrId = '22222222-2222-4222-8222-222222222222';
  const pmId = '33333333-3333-4333-8333-333333333333';
  const empId = '44444444-4444-4444-8444-444444444444';
  const otherEmpId = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';

  const empProfileId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherProfileId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const thirdProfileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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
      displayName: 'Alice Dev',
      systemRole: 'employee',
      isActive: true,
      mustChangePassword: false,
    },
    [otherEmpId]: {
      id: otherEmpId,
      username: 'demo_designer',
      displayName: 'Bob Designer',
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

  beforeEach(() => {
    vi.clearAllMocks();
    // Fixed Kathmandu date: 2026-12-04 12:00 NPT
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T06:15:00.000Z'));

    (db.leaveRequest.findMany as any).mockResolvedValue([]);
    (db.holiday.findMany as any).mockResolvedValue([]);
    (db.leaveType.findMany as any).mockResolvedValue([]);
    (db.leaveBalance.findMany as any).mockResolvedValue([]);
    (db.overtimeRequest.findMany as any).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── 1. Team Leave Calendar ───────────────────────────────────────────────────

  describe('GET /api/leave/calendar', () => {
    const sampleApprovedLeaves = [
      {
        id: 'lr-1',
        employeeProfileId: empProfileId, // Alice Dev (reports to pmId)
        startDate: new Date('2026-12-10T00:00:00.000Z'), // Thu
        endDate: new Date('2026-12-11T00:00:00.000Z'), // Fri
        startHalf: false,
        endHalf: true,
        leaveType: { code: 'ANNUAL', name: 'Annual Leave' },
        employeeProfile: {
          id: empProfileId,
          userId: empId,
          managerUserId: pmId,
          workingDaysPerWeek: 5,
          user: { id: empId, displayName: 'Alice Dev', isActive: true },
        },
      },
      {
        id: 'lr-2',
        employeeProfileId: otherProfileId, // Bob Designer (reports to pmId)
        startDate: new Date('2026-12-10T00:00:00.000Z'), // Thu
        endDate: new Date('2026-12-10T00:00:00.000Z'),
        startHalf: false,
        endHalf: false,
        leaveType: { code: 'SICK', name: 'Sick Leave' },
        employeeProfile: {
          id: otherProfileId,
          userId: otherEmpId,
          managerUserId: pmId,
          workingDaysPerWeek: 5,
          user: { id: otherEmpId, displayName: 'Bob Designer', isActive: true },
        },
      },
      {
        id: 'lr-3',
        employeeProfileId: thirdProfileId, // Carol Ops (reports to adminId, NOT pmId)
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-10T00:00:00.000Z'),
        startHalf: false,
        endHalf: false,
        leaveType: { code: 'CASUAL', name: 'Casual Leave' },
        employeeProfile: {
          id: thirdProfileId,
          userId: '77777777-7777-4777-8777-777777777777',
          managerUserId: adminId,
          workingDaysPerWeek: 5,
          user: {
            id: '77777777-7777-4777-8777-777777777777',
            displayName: 'Carol Ops',
            isActive: true,
          },
        },
      },
    ];

    const sampleHolidays = [
      {
        id: 'hol-1',
        date: new Date('2026-12-25T00:00:00.000Z'),
        name: 'Christmas Day',
        optional: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];

    it('denies viewer with 403 and rejects unknown query parameters or out-of-range months with 400', async () => {
      const viewerCookie = setupAuth(viewerId);
      const viewerRes = await request(app)
        .get('/api/leave/calendar?month=2026-12')
        .set('Cookie', viewerCookie);
      expect(viewerRes.status).toBe(403);

      const empCookie = setupAuth(empId);
      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2026-12&extra=1')
            .set('Cookie', empCookie)
        ).status
      ).toBe(400);

      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2026-13')
            .set('Cookie', empCookie)
        ).status
      ).toBe(400);

      // Limit: 12 months back (2025-12 OK, 2025-11 refused) and 12 months ahead (2027-12 OK, 2028-01 refused)
      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2025-12')
            .set('Cookie', empCookie)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2025-11')
            .set('Cookie', empCookie)
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2027-12')
            .set('Cookie', empCookie)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/leave/calendar?month=2028-01')
            .set('Cookie', empCookie)
        ).status
      ).toBe(400);
    });

    it('scopes employee to own display name & type while returning total counts, and omits others leaveType/reason/note', async () => {
      const empCookie = setupAuth(empId);
      (db.leaveRequest.findMany as any).mockResolvedValue(sampleApprovedLeaves);
      (db.holiday.findMany as any).mockResolvedValue(sampleHolidays);

      const res = await request(app)
        .get('/api/leave/calendar?month=2026-12')
        .set('Cookie', empCookie);

      expect(res.status).toBe(200);
      expect(res.body.month).toBe('2026-12');
      expect(res.body.holidays).toHaveLength(1);

      // Select clause never selects reason or decisionNote
      const findManySelect = (db.leaveRequest.findMany as any).mock.calls[0][0].select;
      expect(findManySelect.reason).toBeUndefined();
      expect(findManySelect.decisionNote).toBeUndefined();

      const dec10 = res.body.days.find((d: any) => d.date === '2026-12-10');
      expect(dec10.approvedCount).toBe(3);
      expect(dec10.entries).toHaveLength(1);
      expect(dec10.entries[0]).toEqual({
        employeeProfileId: empProfileId,
        displayName: 'Alice Dev',
        isOwn: true,
        isHalfDay: false,
        leaveTypeCode: 'ANNUAL',
        leaveTypeName: 'Annual Leave',
      });
    });

    it('scopes manager to direct reports (without others leave type) and admin/hr_admin to all active staff (without others leave type)', async () => {
      // Project Manager sees Alice & Bob (direct reports) on 2026-12-10, not Carol, and no leaveTypeCode for them
      const pmCookie = setupAuth(pmId);
      (db.leaveRequest.findMany as any).mockResolvedValue(sampleApprovedLeaves);

      const pmRes = await request(app)
        .get('/api/leave/calendar?month=2026-12')
        .set('Cookie', pmCookie);
      expect(pmRes.status).toBe(200);
      const pmDec10 = pmRes.body.days.find((d: any) => d.date === '2026-12-10');
      expect(pmDec10.approvedCount).toBe(3);
      expect(pmDec10.entries.map((e: any) => e.displayName)).toEqual([
        'Alice Dev',
        'Bob Designer',
      ]);
      for (const entry of pmDec10.entries) {
        expect(entry.isOwn).toBe(false);
        expect(entry.leaveTypeCode).toBeUndefined();
        expect(entry.leaveTypeName).toBeUndefined();
      }

      // HR Admin sees all 3 active staff, still with NO leaveTypeCode for others
      const hrCookie = setupAuth(hrId);
      const hrRes = await request(app)
        .get('/api/leave/calendar?month=2026-12')
        .set('Cookie', hrCookie);
      expect(hrRes.status).toBe(200);
      const hrDec10 = hrRes.body.days.find((d: any) => d.date === '2026-12-10');
      expect(hrDec10.entries.map((e: any) => e.displayName)).toEqual([
        'Alice Dev',
        'Bob Designer',
        'Carol Ops',
      ]);
      for (const entry of hrDec10.entries) {
        expect(entry.leaveTypeCode).toBeUndefined();
      }
    });
  });

  // ── 2. Leave Report ──────────────────────────────────────────────────────────

  describe('GET /api/admin/leave/report', () => {
    it('restricts access to system_admin & hr_admin (403 for PM/employee/viewer) and rejects unknown query params', async () => {
      for (const uid of [pmId, empId, viewerId]) {
        const cookie = setupAuth(uid);
        const res = await request(app)
          .get('/api/admin/leave/report?year=2026')
          .set('Cookie', cookie);
        expect(res.status).toBe(403);
      }

      const hrCookie = setupAuth(hrId);
      expect(
        (
          await request(app)
            .get('/api/admin/leave/report?year=2026&userId=x')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
      expect(
        (
          await request(app)
            .get('/api/admin/leave/report?year=1999')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
    });

    it('aggregates leave totals by type/status and employee balances without selecting or returning reason text', async () => {
      const adminCookie = setupAuth(adminId);
      (db.leaveType.findMany as any).mockResolvedValue([
        { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave', paid: true, active: true },
        { id: 'lt-sick', code: 'SICK', name: 'Sick Leave', paid: true, active: true },
      ]);
      (db.leaveRequest.findMany as any).mockResolvedValue([
        { leaveTypeId: 'lt-ann', status: 'approved', days: '2.50' },
        { leaveTypeId: 'lt-ann', status: 'approved', days: '1.00' },
        { leaveTypeId: 'lt-ann', status: 'pending', days: '3.00' },
        { leaveTypeId: 'lt-sick', status: 'rejected', days: '1.00' },
      ]);
      (db.leaveBalance.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '1.00',
          used: '3.50',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: 'Engineering',
            user: { displayName: 'Alice Dev' },
          },
        },
      ]);

      const res = await request(app)
        .get('/api/admin/leave/report?year=2026')
        .set('Cookie', adminCookie);

      expect(res.status).toBe(200);
      expect(res.body.year).toBe(2026);
      expect(res.body.byLeaveType).toEqual([
        {
          leaveTypeId: 'lt-ann',
          code: 'ANNUAL',
          name: 'Annual Leave',
          paid: true,
          active: true,
          approvedDays: 3.5,
          countsByStatus: { pending: 1, approved: 2, rejected: 0, cancelled: 0 },
        },
        {
          leaveTypeId: 'lt-sick',
          code: 'SICK',
          name: 'Sick Leave',
          paid: true,
          active: true,
          approvedDays: 0,
          countsByStatus: { pending: 0, approved: 0, rejected: 1, cancelled: 0 },
        },
      ]);

      expect(res.body.byEmployee).toEqual([
        {
          employeeProfileId: empProfileId,
          displayName: 'Alice Dev',
          employeeCode: 'DEV-01',
          department: 'Engineering',
          totalAllocated: 18,
          totalAdjusted: 1,
          totalUsed: 3.5,
          totalRemaining: 15.5,
          balances: [
            {
              leaveTypeId: 'lt-ann',
              leaveTypeCode: 'ANNUAL',
              leaveTypeName: 'Annual Leave',
              allocated: 18,
              adjusted: 1,
              used: 3.5,
              remaining: 15.5,
            },
          ],
        },
      ]);

      const reqSelect = (db.leaveRequest.findMany as any).mock.calls[0][0].select;
      expect(reqSelect.reason).toBeUndefined();
      expect(reqSelect.decisionNote).toBeUndefined();
    });
  });

  // ── 3. Overtime Report ───────────────────────────────────────────────────────

  describe('GET /api/admin/overtime/report', () => {
    it('restricts access to system_admin & hr_admin and enforces valid <= 366 day range & strict query params', async () => {
      for (const uid of [pmId, empId, viewerId]) {
        const cookie = setupAuth(uid);
        const res = await request(app)
          .get('/api/admin/overtime/report?from=2026-12-01&to=2026-12-04')
          .set('Cookie', cookie);
        expect(res.status).toBe(403);
      }

      const hrCookie = setupAuth(hrId);
      // Unknown param -> 400
      expect(
        (
          await request(app)
            .get('/api/admin/overtime/report?from=2026-12-01&to=2026-12-04&foo=bar')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
      // Partial range -> 400
      expect(
        (
          await request(app)
            .get('/api/admin/overtime/report?from=2026-12-01')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
      // to < from -> 400
      expect(
        (
          await request(app)
            .get('/api/admin/overtime/report?from=2026-12-10&to=2026-12-01')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
      // > 366 days -> 400 (2025-01-01 .. 2026-01-02 is 367 days)
      expect(
        (
          await request(app)
            .get('/api/admin/overtime/report?from=2025-01-01&to=2026-01-02')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(400);
      // Exactly 366 days (2024-01-01 .. 2024-12-31 leap year) -> 200
      expect(
        (
          await request(app)
            .get('/api/admin/overtime/report?from=2024-01-01&to=2024-12-31')
            .set('Cookie', hrCookie)
        ).status
      ).toBe(200);
    });

    it('aggregates approved hours by employee and Kathmandu week split by compensation without selecting reason', async () => {
      const hrCookie = setupAuth(hrId);
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'), // Fri in week 2026-11-30..2026-12-06
          hours: '2.50',
          compensation: 'paid',
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: 'Engineering',
            user: { displayName: 'Alice Dev' },
          },
        },
        {
          employeeProfileId: empProfileId,
          workDate: new Date('2026-12-06T00:00:00.000Z'), // Sun in week 2026-11-30..2026-12-06
          hours: '1.25',
          compensation: 'compensatory',
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: 'Engineering',
            user: { displayName: 'Alice Dev' },
          },
        },
        {
          employeeProfileId: otherProfileId,
          workDate: new Date('2026-12-07T00:00:00.000Z'), // Mon in week 2026-12-07..2026-12-13
          hours: '3.00',
          compensation: 'paid',
          employeeProfile: {
            id: otherProfileId,
            employeeCode: 'DES-01',
            department: 'Design',
            user: { displayName: 'Bob Designer' },
          },
        },
      ]);

      const res = await request(app)
        .get('/api/admin/overtime/report?from=2026-12-01&to=2026-12-10')
        .set('Cookie', hrCookie);

      expect(res.status).toBe(200);
      expect(res.body.totals).toEqual({
        paidHours: 5.5,
        compensatoryHours: 1.25,
        totalHours: 6.75,
        requestCount: 3,
      });

      expect(res.body.byEmployee).toEqual([
        {
          employeeProfileId: empProfileId,
          displayName: 'Alice Dev',
          employeeCode: 'DEV-01',
          department: 'Engineering',
          paidHours: 2.5,
          compensatoryHours: 1.25,
          totalHours: 3.75,
          requestCount: 2,
        },
        {
          employeeProfileId: otherProfileId,
          displayName: 'Bob Designer',
          employeeCode: 'DES-01',
          department: 'Design',
          paidHours: 3,
          compensatoryHours: 0,
          totalHours: 3,
          requestCount: 1,
        },
      ]);

      expect(res.body.byWeek).toEqual([
        {
          weekStart: '2026-11-30',
          weekEnd: '2026-12-06',
          paidHours: 2.5,
          compensatoryHours: 1.25,
          totalHours: 3.75,
          requestCount: 2,
        },
        {
          weekStart: '2026-12-07',
          weekEnd: '2026-12-13',
          paidHours: 3,
          compensatoryHours: 0,
          totalHours: 3,
          requestCount: 1,
        },
      ]);

      const otSelect = (db.overtimeRequest.findMany as any).mock.calls[0][0].select;
      expect(otSelect.reason).toBeUndefined();
      expect(otSelect.decisionNote).toBeUndefined();
    });
  });
});
