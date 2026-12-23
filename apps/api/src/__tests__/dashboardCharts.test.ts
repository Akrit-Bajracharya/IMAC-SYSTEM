import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../db.js';
import { resolveTaskCompletedAt } from '../services/taskCompletion.js';
import { buildDashboardChartsData } from '../services/dashboardCharts.js';

describe('Phase 3: Task completedAt & Dashboard Charts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.systemSetting.findUnique).mockResolvedValue({
      key: 'session.inactivityTimeoutMinutes',
      value: '30',
    } as any);
  });

  describe('resolveTaskCompletedAt', () => {
    it('sets completedAt when transitioning into done', () => {
      const now = new Date('2026-12-23T08:00:00.000Z');
      expect(resolveTaskCompletedAt('in_progress', 'done', null, now)).toEqual(now);
      expect(resolveTaskCompletedAt('todo', 'done', null, now)).toEqual(now);
    });

    it('preserves existing completedAt when already done', () => {
      const original = new Date('2026-12-10T09:00:00.000Z');
      const now = new Date('2026-12-23T08:00:00.000Z');
      expect(resolveTaskCompletedAt('done', 'done', original, now)).toEqual(original);
    });

    it('clears completedAt when transitioning away from done', () => {
      const original = new Date('2026-12-10T09:00:00.000Z');
      expect(resolveTaskCompletedAt('done', 'in_progress', original)).toBeNull();
      expect(resolveTaskCompletedAt('done', 'todo', original)).toBeNull();
      expect(resolveTaskCompletedAt('done', 'blocked', original)).toBeNull();
    });
  });

  describe('buildDashboardChartsData', () => {
    it('respects configured 6-day work week and includes non-working day if hours > 0', () => {
      const weekStartUtc = new Date('2026-12-21T00:00:00.000Z'); // Monday
      const result = buildDashboardChartsData({
        weekStartUtc,
        workingDaysPerWeek: 6,
        standardShiftHours: 8,
        workLogDays: [
          { date: new Date('2026-12-21T00:00:00.000Z'), entries: [{ hours: 7.5 }] },
          { date: new Date('2026-12-27T00:00:00.000Z'), entries: [{ hours: 3 }] }, // Sunday (non-working in 6-day week)
        ],
        completedTaskDates: [],
      });

      expect(result.standardShiftHours).toBe(8);
      // 6 configured days (Mon..Sat) + 1 non-working day with hours > 0 (Sun) = 7 entries
      expect(result.workingDays).toHaveLength(7);
      expect(result.workingDays[0]).toEqual({
        date: '2026-12-21',
        label: 'Mon',
        hours: 7.5,
        isWorkingDay: true,
      });
      expect(result.workingDays[6]).toEqual({
        date: '2026-12-27',
        label: 'Sun',
        hours: 3,
        isWorkingDay: false,
      });
    });

    it('buckets completed tasks across 5 weeks and handles empty weeks with 0', () => {
      const weekStartUtc = new Date('2026-12-21T00:00:00.000Z');
      const result = buildDashboardChartsData({
        weekStartUtc,
        workingDaysPerWeek: 5,
        standardShiftHours: 8,
        workLogDays: [],
        completedTaskDates: [
          new Date('2026-11-25T10:00:00.000Z'), // Week 0 (Nov 23)
          new Date('2026-12-22T12:00:00.000Z'), // Week 4 (Dec 21)
          new Date('2026-12-23T06:00:00.000Z'), // Week 4 (Dec 21)
        ],
      });

      expect(result.completedTasksByWeek).toHaveLength(5);
      expect(result.completedTasksByWeek.map((w) => w.count)).toEqual([1, 0, 0, 0, 2]);
    });
  });

  describe('GET /api/dashboard/charts', () => {
    it('returns 401 when unauthenticated', async () => {
      const app = createApp({ csrfDisabled: true });
      const res = await request(app).get('/api/dashboard/charts');
      expect(res.status).toBe(401);
    });

    it('queries only caller userId and employeeProfileId', async () => {
      vi.mocked(db.session.findUnique).mockResolvedValue({
        id: 'sess-1',
        userId: 'user-1',
        expiresAt: new Date(Date.now() + 60_000),
        lastActiveAt: new Date(),
        user: {
          id: 'user-1',
          username: 'emp1',
          displayName: 'Emp One',
          systemRole: 'employee',
          isActive: true,
          mustChangePassword: false,
        },
      } as any);
      vi.mocked(db.session.update).mockResolvedValue({} as any);
      vi.mocked(db.employeeProfile.findUnique).mockResolvedValue({
        id: 'prof-1',
        workingDaysPerWeek: 5,
        standardShiftHours: 8,
      } as any);
      vi.mocked(db.workLogDay.findMany).mockResolvedValue([]);
      vi.mocked(db.task.findMany).mockResolvedValue([]);

      const app = createApp({ csrfDisabled: true });
      const res = await request(app)
        .get('/api/dashboard/charts')
        .set('Cookie', ['IMAC_SESSION=sess-1']);

      expect(res.status).toBe(200);
      expect(res.body.workingDays).toHaveLength(5);
      expect(res.body.completedTasksByWeek).toHaveLength(5);
      expect(db.workLogDay.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employeeProfileId: 'prof-1' }),
        })
      );
      expect(db.task.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ assigneeUserId: 'user-1', status: 'done' }),
        })
      );
    });
  });
});
