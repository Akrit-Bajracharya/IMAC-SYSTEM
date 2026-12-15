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

  // ── 4. Step 26: Project Manager Scoped Reports & Server CSV Exports ──────────

  describe('Step 26: Project Manager Reports & Server CSV Exports', () => {
    const fourthUserId = '77777777-7777-4777-8777-777777777777';
    const noReportsPmId = '88888888-8888-4888-8888-888888888888';

    beforeEach(() => {
      users[noReportsPmId] = {
        id: noReportsPmId,
        username: 'demo_pm_empty',
        displayName: 'Empty PM',
        systemRole: 'project_manager',
        isActive: true,
        mustChangePassword: false,
      };
    });

    it('keeps /api/admin/* report and export endpoints restricted to system_admin & hr_admin (403 for PM, employee, viewer)', async () => {
      const adminPaths = [
        '/api/admin/leave/report?year=2026',
        '/api/admin/leave/report/export?year=2026&section=employees',
        '/api/admin/overtime/report?from=2026-12-01&to=2026-12-04',
        '/api/admin/overtime/report/export?from=2026-12-01&to=2026-12-04&section=employees',
      ];

      for (const uid of [pmId, empId, viewerId]) {
        const cookie = setupAuth(uid);
        for (const p of adminPaths) {
          const res = await request(app).get(p).set('Cookie', cookie);
          expect(res.status, `Expected 403 for user ${uid} on ${p}`).toBe(403);
        }
      }

      for (const uid of [adminId, hrId]) {
        const cookie = setupAuth(uid);
        for (const p of adminPaths) {
          const res = await request(app).get(p).set('Cookie', cookie);
          expect(res.status, `Expected 200 for user ${uid} on ${p}`).toBe(200);
        }
      }
    });

    it('denies employee and viewer with 403 on /api/leave/report* and /api/overtime/report*', async () => {
      const pmReportPaths = [
        '/api/leave/report?year=2026',
        '/api/leave/report/export?year=2026&section=types',
        '/api/leave/report/export?year=2026&section=employees',
        '/api/overtime/report?from=2026-12-01&to=2026-12-04',
        '/api/overtime/report/export?from=2026-12-01&to=2026-12-04&section=employees',
        '/api/overtime/report/export?from=2026-12-01&to=2026-12-04&section=weeks',
      ];

      for (const uid of [empId, viewerId]) {
        const cookie = setupAuth(uid);
        for (const p of pmReportPaths) {
          const res = await request(app).get(p).set('Cookie', cookie);
          expect(res.status, `Expected 403 for ${uid} on ${p}`).toBe(403);
        }
      }
    });

    it('still denies project_manager and hr_admin with 403 on leave approval', async () => {
      for (const uid of [pmId, hrId]) {
        const cookie = setupAuth(uid);
        const res = await request(app)
          .post('/api/leave/requests/11111111-1111-4111-8111-111111111111/approve')
          .set('Cookie', cookie)
          .send({});
        expect(res.status).toBe(403);
      }
    });

    it('scopes PM leave report strictly to direct reports (managerUserId = pmId), excludes non-reports and reason/attachments', async () => {
      const pmCookie = setupAuth(pmId);
      (db.leaveType.findMany as any).mockResolvedValue([
        { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave', paid: true, active: true },
      ]);
      (db.leaveRequest.findMany as any).mockResolvedValue([
        {
          leaveTypeId: 'lt-ann',
          status: 'approved',
          days: '2.00',
          employeeProfileId: empProfileId,
          employeeProfile: {
            id: empProfileId,
            managerUserId: pmId,
            department: 'Engineering',
            user: { isActive: true },
          },
        },
        {
          leaveTypeId: 'lt-ann',
          status: 'approved',
          days: '5.00',
          employeeProfileId: thirdProfileId,
          employeeProfile: {
            id: thirdProfileId,
            managerUserId: adminId,
            department: 'Operations',
            user: { isActive: true },
          },
        },
      ]);
      (db.leaveBalance.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '-2.00',
          used: '2.00',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: 'Engineering',
            managerUserId: pmId,
            user: { displayName: 'Alice Dev', isActive: true },
          },
        },
        {
          employeeProfileId: thirdProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '0.00',
          used: '5.00',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);

      const res = await request(app)
        .get('/api/leave/report?year=2026')
        .set('Cookie', pmCookie);

      expect(res.status).toBe(200);
      // Query-level enforcement: managerUserId must be pinned to pmId
      const reqWhere = (db.leaveRequest.findMany as any).mock.calls[0][0].where;
      expect(reqWhere.employeeProfile.managerUserId).toBe(pmId);
      const balWhere = (db.leaveBalance.findMany as any).mock.calls[0][0].where;
      expect(balWhere.employeeProfile.managerUserId).toBe(pmId);

      // Summary and employee rows include ONLY Alice Dev (direct report), never Carol Ops
      expect(res.body.byLeaveType[0].approvedDays).toBe(2);
      expect(res.body.byLeaveType[0].countsByStatus.approved).toBe(1);
      expect(res.body.byEmployee).toHaveLength(1);
      expect(res.body.byEmployee[0].displayName).toBe('Alice Dev');
      expect(res.body.byEmployee[0].totalAdjusted).toBe(-2);
      expect(res.body.byEmployee[0].totalRemaining).toBe(14);

      // Privacy: never select reason, decisionNote, or attachments
      const reqSelect = (db.leaveRequest.findMany as any).mock.calls[0][0].select;
      expect(reqSelect.reason).toBeUndefined();
      expect(reqSelect.decisionNote).toBeUndefined();
      expect(reqSelect.attachments).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('Carol Ops');
    });

    it('returns empty results for PM with zero direct reports and when filtering for a non-report (without widening scope)', async () => {
      const emptyPmCookie = setupAuth(noReportsPmId);
      (db.leaveType.findMany as any).mockResolvedValue([
        { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave', paid: true, active: true },
      ]);
      (db.leaveRequest.findMany as any).mockResolvedValue([]);
      (db.leaveBalance.findMany as any).mockResolvedValue([]);

      const emptyLeave = await request(app)
        .get('/api/leave/report?year=2026')
        .set('Cookie', emptyPmCookie);
      expect(emptyLeave.status).toBe(200);
      expect(emptyLeave.body.byEmployee).toEqual([]);
      expect(emptyLeave.body.byLeaveType[0].approvedDays).toBe(0);
      expect(emptyLeave.body.byLeaveType[0].countsByStatus).toEqual({
        pending: 0,
        approved: 0,
        rejected: 0,
        cancelled: 0,
      });

      const emptyOt = await request(app)
        .get('/api/overtime/report?from=2026-12-01&to=2026-12-10')
        .set('Cookie', emptyPmCookie);
      expect(emptyOt.status).toBe(200);
      expect(emptyOt.body.totals).toEqual({
        paidHours: 0,
        compensatoryHours: 0,
        totalHours: 0,
        requestCount: 0,
      });
      expect(emptyOt.body.byEmployee).toEqual([]);
      expect(emptyOt.body.byWeek).toEqual([]);

      // Filtering for a non-report (thirdProfileId / Operations) by pmId still intersects managerUserId=pmId and returns nothing
      const pmCookie = setupAuth(pmId);
      (db.leaveRequest.findMany as any).mockResolvedValue([
        {
          leaveTypeId: 'lt-ann',
          status: 'approved',
          days: '5.00',
          employeeProfileId: thirdProfileId,
          employeeProfile: {
            id: thirdProfileId,
            managerUserId: adminId,
            department: 'Operations',
            user: { isActive: true },
          },
        },
      ]);
      (db.leaveBalance.findMany as any).mockResolvedValue([
        {
          employeeProfileId: thirdProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '0.00',
          used: '5.00',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);

      const filteredLeaveByEmp = await request(app)
        .get(`/api/leave/report?year=2026&employeeProfileId=${thirdProfileId}`)
        .set('Cookie', pmCookie);
      expect(filteredLeaveByEmp.status).toBe(200);
      expect(filteredLeaveByEmp.body.byEmployee).toEqual([]);
      expect(filteredLeaveByEmp.body.byLeaveType[0].approvedDays).toBe(0);

      const filteredLeaveByDept = await request(app)
        .get('/api/leave/report?year=2026&department=Operations')
        .set('Cookie', pmCookie);
      expect(filteredLeaveByDept.status).toBe(200);
      expect(filteredLeaveByDept.body.byEmployee).toEqual([]);

      // Attempting to pass managerUserId query param is rejected with 400
      const spoofRes = await request(app)
        .get(`/api/leave/report?year=2026&managerUserId=${adminId}`)
        .set('Cookie', pmCookie);
      expect(spoofRes.status).toBe(400);

      // Filtering overtime for a non-report returns empty
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        {
          employeeProfileId: thirdProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          hours: '4.00',
          compensation: 'paid',
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);
      const filteredOt = await request(app)
        .get(`/api/overtime/report?from=2026-12-01&to=2026-12-10&employeeProfileId=${thirdProfileId}`)
        .set('Cookie', pmCookie);
      expect(filteredOt.status).toBe(200);
      expect(filteredOt.body.totals.requestCount).toBe(0);
      expect(filteredOt.body.byEmployee).toEqual([]);
      expect(filteredOt.body.byWeek).toEqual([]);
    });

    it('scopes PM overtime report strictly to direct reports and excludes reason/attachments', async () => {
      const pmCookie = setupAuth(pmId);
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          hours: '2.50',
          compensation: 'paid',
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: 'Engineering',
            managerUserId: pmId,
            user: { displayName: 'Alice Dev', isActive: true },
          },
        },
        {
          employeeProfileId: thirdProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          hours: '6.00',
          compensation: 'compensatory',
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);

      const res = await request(app)
        .get('/api/overtime/report?from=2026-12-01&to=2026-12-10')
        .set('Cookie', pmCookie);

      expect(res.status).toBe(200);
      const otWhere = (db.overtimeRequest.findMany as any).mock.calls[0][0].where;
      expect(otWhere.employeeProfile.managerUserId).toBe(pmId);

      expect(res.body.totals).toEqual({
        paidHours: 2.5,
        compensatoryHours: 0,
        totalHours: 2.5,
        requestCount: 1,
      });
      expect(res.body.byEmployee).toHaveLength(1);
      expect(res.body.byEmployee[0].displayName).toBe('Alice Dev');
      expect(res.body.byWeek).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toContain('Carol Ops');

      const otSelect = (db.overtimeRequest.findMany as any).mock.calls[0][0].select;
      expect(otSelect.reason).toBeUndefined();
      expect(otSelect.decisionNote).toBeUndefined();
      expect(otSelect.attachments).toBeUndefined();
    });

    it('exports server CSVs with pinned headers, PM scoping, text-only formula escaping, and unprefixed negative numbers', async () => {
      const pmCookie = setupAuth(pmId);
      (db.leaveType.findMany as any).mockResolvedValue([
        { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave', paid: true, active: true },
      ]);
      (db.leaveRequest.findMany as any).mockResolvedValue([
        {
          leaveTypeId: 'lt-ann',
          status: 'approved',
          days: '2.00',
          employeeProfileId: empProfileId,
          employeeProfile: {
            id: empProfileId,
            managerUserId: pmId,
            department: '=Eng',
            user: { isActive: true },
          },
        },
        {
          leaveTypeId: 'lt-ann',
          status: 'approved',
          days: '4.00',
          employeeProfileId: thirdProfileId,
          employeeProfile: {
            id: thirdProfileId,
            managerUserId: adminId,
            department: 'Operations',
            user: { isActive: true },
          },
        },
      ]);
      (db.leaveBalance.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '-2.50',
          used: '2.00',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: '=Eng',
            managerUserId: pmId,
            user: { displayName: 'Alice Dev', isActive: true },
          },
        },
        {
          employeeProfileId: thirdProfileId,
          leaveTypeId: 'lt-ann',
          allocated: '18.00',
          adjusted: '0.00',
          used: '4.00',
          leaveType: { id: 'lt-ann', code: 'ANNUAL', name: 'Annual Leave' },
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);

      const leaveEmpCsvRes = await request(app)
        .get('/api/leave/report/export?year=2026&section=employees')
        .set('Cookie', pmCookie);
      expect(leaveEmpCsvRes.status).toBe(200);
      expect(leaveEmpCsvRes.headers['content-type']).toContain('text/csv');
      expect(leaveEmpCsvRes.headers['content-type']).toContain('charset=utf-8');
      const leaveEmpLines = leaveEmpCsvRes.text.split('\r\n');
      expect(leaveEmpLines[0]).toBe(
        'Year,Employee Name,Employee Code,Department,Leave Type Code,Leave Type Name,Allocated,Adjusted,Used,Remaining'
      );
      expect(leaveEmpLines).toHaveLength(2);
      // Text '=Eng' is formula-escaped, while negative number -2.5 is NOT prefixed with '
      expect(leaveEmpLines[1]).toBe(
        "2026,Alice Dev,DEV-01,'=Eng,ANNUAL,Annual Leave,18,-2.5,2,13.5"
      );
      expect(leaveEmpCsvRes.text).not.toContain('Carol Ops');

      const leaveTypesCsvRes = await request(app)
        .get('/api/leave/report/export?year=2026&section=types')
        .set('Cookie', pmCookie);
      expect(leaveTypesCsvRes.status).toBe(200);
      const leaveTypeLines = leaveTypesCsvRes.text.split('\r\n');
      expect(leaveTypeLines[0]).toBe(
        'Year,Leave Type Code,Leave Type Name,Paid,Active,Approved Days,Pending Requests,Approved Requests,Rejected Requests,Cancelled Requests'
      );
      expect(leaveTypeLines[1]).toBe('2026,ANNUAL,Annual Leave,Yes,Yes,2,0,1,0,0');

      // Filtering leave CSV export for non-report returns header only
      const filteredLeaveCsv = await request(app)
        .get(`/api/leave/report/export?year=2026&section=employees&employeeProfileId=${thirdProfileId}`)
        .set('Cookie', pmCookie);
      expect(filteredLeaveCsv.status).toBe(200);
      expect(filteredLeaveCsv.text.split('\r\n')).toHaveLength(1);

      // Overtime CSV exports
      (db.overtimeRequest.findMany as any).mockResolvedValue([
        {
          employeeProfileId: empProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          hours: '2.50',
          compensation: 'paid',
          employeeProfile: {
            id: empProfileId,
            employeeCode: 'DEV-01',
            department: '-Eng',
            managerUserId: pmId,
            user: { displayName: 'Alice Dev', isActive: true },
          },
        },
        {
          employeeProfileId: thirdProfileId,
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          hours: '5.00',
          compensation: 'paid',
          employeeProfile: {
            id: thirdProfileId,
            employeeCode: 'OPS-01',
            department: 'Operations',
            managerUserId: adminId,
            user: { displayName: 'Carol Ops', isActive: true },
          },
        },
      ]);

      const otEmpCsvRes = await request(app)
        .get('/api/overtime/report/export?from=2026-12-01&to=2026-12-10&section=employees')
        .set('Cookie', pmCookie);
      expect(otEmpCsvRes.status).toBe(200);
      const otEmpLines = otEmpCsvRes.text.split('\r\n');
      expect(otEmpLines[0]).toBe(
        'From,To,Employee Name,Employee Code,Department,Paid Hours,Compensatory Hours,Total Approved Hours,Approved Requests'
      );
      expect(otEmpLines).toHaveLength(2);
      expect(otEmpLines[1]).toBe("2026-12-01,2026-12-10,Alice Dev,DEV-01,'-Eng,2.5,0,2.5,1");
      expect(otEmpCsvRes.text).not.toContain('Carol Ops');

      const otWeeksCsvRes = await request(app)
        .get('/api/overtime/report/export?from=2026-12-01&to=2026-12-10&section=weeks')
        .set('Cookie', pmCookie);
      expect(otWeeksCsvRes.status).toBe(200);
      const otWeekLines = otWeeksCsvRes.text.split('\r\n');
      expect(otWeekLines[0]).toBe(
        'From,To,Week Start,Week End,Paid Hours,Compensatory Hours,Total Approved Hours,Approved Requests'
      );
      expect(otWeekLines).toHaveLength(2);
      expect(otWeekLines[1]).toBe('2026-12-01,2026-12-10,2026-11-30,2026-12-06,2.5,0,2.5,1');

      // HR Admin keeps full access across everyone on /api/admin/*/export
      const hrCookie = setupAuth(hrId);
      const hrCsvRes = await request(app)
        .get('/api/admin/overtime/report/export?from=2026-12-01&to=2026-12-10&section=employees')
        .set('Cookie', hrCookie);
      expect(hrCsvRes.status).toBe(200);
      expect(hrCsvRes.text).toContain('Alice Dev');
      expect(hrCsvRes.text).toContain('Carol Ops');
      expect(fourthUserId).toBeDefined();
    });
  });
});
