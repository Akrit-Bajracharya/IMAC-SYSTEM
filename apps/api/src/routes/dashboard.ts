import { Router, type Response } from 'express';
import { ProjectStatus, SystemRole, WorkLogStatus } from '@prisma/client';
import { db } from '../db.js';
import { logger } from '../logger.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../middleware/auth.js';
import { parseDateOnlyUtc } from '../services/workLog.js';
import { getKathmanduDateTime, isWorkingDayForProfile, startOfKathmanduDayUtc } from '../services/workLogReminder.js';
import { buildDashboardChartsData } from '../services/dashboardCharts.js';
import { getSettingNumber } from '../services/settings.js';
import { fromHundredths, toHundredths } from '../services/leave.js';

export const dashboardRouter = Router();

const PROJECT_STATUSES: readonly ProjectStatus[] = [
  'on_track',
  'at_risk',
  'off_track',
  'on_hold',
  'complete',
];

const SYSTEM_ROLES: readonly SystemRole[] = [
  'system_admin',
  'hr_admin',
  'project_manager',
  'employee',
  'viewer',
];

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_COMPANY_WORKING_DAYS_PER_WEEK = 5;

export type TodayWorkLogStatus = WorkLogStatus | 'missing';

function initProjectStatusCounts(): Record<ProjectStatus, number> {
  return {
    on_track: 0,
    at_risk: 0,
    off_track: 0,
    on_hold: 0,
    complete: 0,
  };
}

function initSystemRoleCounts(): Record<SystemRole, number> {
  return {
    system_admin: 0,
    hr_admin: 0,
    project_manager: 0,
    employee: 0,
    viewer: 0,
  };
}

/**
 * Computes Monday 00:00 UTC date-only bound for the current Asia/Kathmandu week,
 * plus the exclusive upper bound (next Monday 00:00 UTC).
 * Assumption: Monday week start (tracked in docs/open-policy-questions.md).
 */
function getKathmanduWeekBoundsUtc(todayUtc: Date, dayOfWeek: number): {
  weekStartUtc: Date;
  nextWeekStartUtc: Date;
} {
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const weekStartUtc = new Date(todayUtc.getTime() - daysSinceMonday * DAY_MS);
  const nextWeekStartUtc = new Date(weekStartUtc.getTime() + 7 * DAY_MS);
  return { weekStartUtc, nextWeekStartUtc };
}

/**
 * GET /api/dashboard/summary
 * Role-scoped dashboard summary containing only plain counts, enum statuses, and booleans.
 * Read-only: writes no audit logs and rejects any query parameters with 400.
 */
dashboardRouter.get(
  '/summary',
  requireAuth,
  requirePasswordChanged,
  requirePermission('dashboard:read'),
  async (req: AuthRequest, res: Response) => {
    if (Object.keys(req.query).length > 0) {
      res.status(400).json({
        error: 'validation_error',
        message: 'Query parameters are not supported on this endpoint',
      });
      return;
    }

    const user = req.user!;
    const now = new Date();
    const ktmNow = getKathmanduDateTime(now);
    const todayUtc = parseDateOnlyUtc(ktmNow.dateStr);
    const todayPlus7Utc = new Date(todayUtc.getTime() + 7 * DAY_MS);
    const { weekStartUtc, nextWeekStartUtc } = getKathmanduWeekBoundsUtc(todayUtc, ktmNow.dayOfWeek);
    const twentyFourHoursAgo = new Date(now.getTime() - DAY_MS);

    try {
      if (user.systemRole === 'viewer') {
        // viewer: myProjects counts active memberships of ANY projectRole
        const [myProjects, unreadNotifications] = await Promise.all([
          db.projectMember.count({
            where: { userId: user.id },
          }),
          db.notification.count({
            where: { userId: user.id, readAt: null },
          }),
        ]);

        res.json({
          role: 'viewer',
          myProjects,
          unreadNotifications,
        });
        return;
      }

      if (user.systemRole === 'hr_admin') {
        const isWorkingDay = isWorkingDayForProfile(
          ktmNow.dayOfWeek,
          DEFAULT_COMPANY_WORKING_DAYS_PER_WEEK
        );

        const [
          activeEmployees,
          submittedTodayRaw,
          employeesWithoutWorkRole,
          overtimeRequestsAwaitingMyDecision,
          peopleOnApprovedLeaveToday,
          callerProfile,
        ] = await Promise.all([
          db.employeeProfile.count({
            where: { user: { isActive: true } },
          }),
          isWorkingDay
            ? db.workLogDay.count({
                where: {
                  date: todayUtc,
                  status: { in: ['submitted', 'approved'] },
                  employeeProfile: { user: { isActive: true } },
                },
              })
            : Promise.resolve(0),
          db.employeeProfile.count({
            where: {
              user: { isActive: true },
              workRoles: { none: {} },
            },
          }),
          db.overtimeRequest.count({
            where: {
              status: 'pending',
              employeeProfile: {
                userId: { not: user.id },
                user: { isActive: true },
              },
            },
          }),
          db.leaveRequest.count({
            where: {
              status: 'approved',
              startDate: { lte: todayUtc },
              endDate: { gte: todayUtc },
              employeeProfile: { user: { isActive: true } },
            },
          }),
          db.employeeProfile.findUnique({
            where: { userId: user.id },
            select: { id: true },
          }),
        ]);

        const submittedToday = isWorkingDay ? submittedTodayRaw : 0;
        const notSubmittedToday = isWorkingDay
          ? Math.max(0, activeEmployees - submittedToday)
          : 0;

        res.json({
          role: 'hr_admin',
          isWorkingDay,
          hasEmployeeProfile: Boolean(callerProfile),
          activeEmployees,
          submittedToday,
          notSubmittedToday,
          employeesWithoutWorkRole,
          leaveRequestsAwaitingMyDecision: 0,
          overtimeRequestsAwaitingMyDecision,
          peopleOnApprovedLeaveToday,
        });
        return;
      }

      if (user.systemRole === 'system_admin') {
        const isWorkingDay = isWorkingDayForProfile(
          ktmNow.dayOfWeek,
          DEFAULT_COMPANY_WORKING_DAYS_PER_WEEK
        );

        const [
          activeUserGroups,
          projectGroups,
          overdueTasksAllProjects,
          activeEmployeesCount,
          submittedOrApprovedTodayCount,
          unreadNotifications,
          failedLoginsLast24h,
          leaveRequestsAwaitingMyDecision,
          overtimeRequestsAwaitingMyDecision,
          peopleOnApprovedLeaveToday,
          callerProfile,
        ] = await Promise.all([
          db.user.groupBy({
            by: ['systemRole'],
            where: { isActive: true },
            _count: { _all: true },
          }),
          db.project.groupBy({
            by: ['status'],
            _count: { _all: true },
          }),
          // Reuse existing overdue definition from projects.ts (includes tasks & subtasks)
          db.task.count({
            where: {
              status: { not: 'done' },
              dueDate: { lt: todayUtc },
            },
          }),
          isWorkingDay
            ? db.employeeProfile.count({
                where: { user: { isActive: true } },
              })
            : Promise.resolve(0),
          isWorkingDay
            ? db.workLogDay.count({
                where: {
                  date: todayUtc,
                  status: { in: ['submitted', 'approved'] },
                  employeeProfile: { user: { isActive: true } },
                },
              })
            : Promise.resolve(0),
          db.notification.count({
            where: { userId: user.id, readAt: null },
          }),
          db.auditLog.count({
            where: {
              action: 'auth.login.failed',
              createdAt: {
                gte: twentyFourHoursAgo,
                lte: now,
              },
            },
          }),
          db.leaveRequest.count({
            where: {
              status: 'pending',
              employeeProfile: {
                userId: { not: user.id },
                user: { isActive: true },
              },
            },
          }),
          db.overtimeRequest.count({
            where: {
              status: 'pending',
              employeeProfile: {
                userId: { not: user.id },
                user: { isActive: true },
              },
            },
          }),
          db.leaveRequest.count({
            where: {
              status: 'approved',
              startDate: { lte: todayUtc },
              endDate: { gte: todayUtc },
              employeeProfile: { user: { isActive: true } },
            },
          }),
          db.employeeProfile.findUnique({
            where: { userId: user.id },
            select: { id: true },
          }),
        ]);

        const activeUsersByRole = initSystemRoleCounts();
        for (const group of activeUserGroups) {
          if (SYSTEM_ROLES.includes(group.systemRole)) {
            activeUsersByRole[group.systemRole] = group._count._all;
          }
        }

        const projectsByStatus = initProjectStatusCounts();
        for (const group of projectGroups) {
          if (PROJECT_STATUSES.includes(group.status)) {
            projectsByStatus[group.status] = group._count._all;
          }
        }

        const workLogsNotSubmittedToday = isWorkingDay
          ? Math.max(0, activeEmployeesCount - submittedOrApprovedTodayCount)
          : 0;

        res.json({
          role: 'system_admin',
          isWorkingDay,
          hasEmployeeProfile: Boolean(callerProfile),
          activeUsersByRole,
          projectsByStatus,
          overdueTasksAllProjects,
          workLogsNotSubmittedToday,
          unreadNotifications,
          failedLoginsLast24h,
          leaveRequestsAwaitingMyDecision,
          overtimeRequestsAwaitingMyDecision,
          peopleOnApprovedLeaveToday,
        });
        return;
      }

      // employee or project_manager: resolve caller's EmployeeProfile (and managed projects for PM) first,
      // then run all sub-counts in a single Promise.all.
      const [profile, managedMemberships] = await Promise.all([
        db.employeeProfile.findUnique({
          where: { userId: user.id },
          select: { id: true, workingDaysPerWeek: true },
        }),
        user.systemRole === 'project_manager'
          ? db.projectMember.findMany({
              where: { userId: user.id, projectRole: 'manager' },
              select: { projectId: true },
            })
          : Promise.resolve([]),
      ]);

      const isWorkingDay = isWorkingDayForProfile(
        ktmNow.dayOfWeek,
        profile?.workingDaysPerWeek ?? DEFAULT_COMPANY_WORKING_DAYS_PER_WEEK
      );

      const managedProjectIds = managedMemberships.map((m) => m.projectId);
      const hasManagedProjects = managedProjectIds.length > 0;

      const [
        myOpenTasks,
        myOverdueTasks,
        tasksDueNext7Days,
        myProjects,
        unreadNotifications,
        todayWorkLog,
        managedProjectGroups,
        overdueTasks,
        blockedTasks,
        unassignedTasks,
        hoursAggregate,
        myPendingLeaveRequests,
        myApprovedUpcomingLeaveRows,
        myPendingOvertimeRequests,
        overtimeRequestsAwaitingMyDecision,
      ] = await Promise.all([
        // Reuse existing task status & overdue definitions (includes tasks & subtasks)
        db.task.count({
          where: {
            assigneeUserId: user.id,
            status: { not: 'done' },
          },
        }),
        db.task.count({
          where: {
            assigneeUserId: user.id,
            status: { not: 'done' },
            dueDate: { lt: todayUtc },
          },
        }),
        db.task.count({
          where: {
            assigneeUserId: user.id,
            status: { not: 'done' },
            dueDate: {
              gte: todayUtc,
              lt: todayPlus7Utc,
            },
          },
        }),
        // employee and project_manager: myProjects counts manager or member memberships only
        db.projectMember.count({
          where: {
            userId: user.id,
            projectRole: { in: ['manager', 'member'] },
          },
        }),
        db.notification.count({
          where: { userId: user.id, readAt: null },
        }),
        profile
          ? db.workLogDay.findUnique({
              where: {
                employeeProfileId_date: {
                  employeeProfileId: profile.id,
                  date: todayUtc,
                },
              },
              select: { status: true },
            })
          : Promise.resolve(null),
        user.systemRole === 'project_manager' && hasManagedProjects
          ? db.project.groupBy({
              by: ['status'],
              where: { id: { in: managedProjectIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        user.systemRole === 'project_manager' && hasManagedProjects
          ? db.task.count({
              where: {
                projectId: { in: managedProjectIds },
                status: { not: 'done' },
                dueDate: { lt: todayUtc },
              },
            })
          : Promise.resolve(0),
        user.systemRole === 'project_manager' && hasManagedProjects
          ? db.task.count({
              where: {
                projectId: { in: managedProjectIds },
                status: 'blocked',
              },
            })
          : Promise.resolve(0),
        user.systemRole === 'project_manager' && hasManagedProjects
          ? db.task.count({
              where: {
                projectId: { in: managedProjectIds },
                assigneeUserId: null,
                status: { not: 'done' },
              },
            })
          : Promise.resolve(0),
        user.systemRole === 'project_manager' && hasManagedProjects
          ? db.timeLog.aggregate({
              where: {
                projectId: { in: managedProjectIds },
                workDate: {
                  gte: weekStartUtc,
                  lt: nextWeekStartUtc,
                },
              },
              _sum: { hours: true },
            })
          : Promise.resolve({ _sum: { hours: 0 } }),
        profile
          ? db.leaveRequest.count({
              where: {
                employeeProfileId: profile.id,
                status: 'pending',
              },
            })
          : Promise.resolve(0),
        profile
          ? db.leaveRequest.findMany({
              where: {
                employeeProfileId: profile.id,
                status: 'approved',
                startDate: { gte: todayUtc },
              },
              select: { days: true },
            })
          : Promise.resolve([]),
        profile
          ? db.overtimeRequest.count({
              where: {
                employeeProfileId: profile.id,
                status: 'pending',
              },
            })
          : Promise.resolve(0),
        db.overtimeRequest.count({
          where: {
            status: 'pending',
            employeeProfile: {
              managerUserId: user.id,
              userId: { not: user.id },
              user: { isActive: true },
            },
          },
        }),
      ]);

      const todayWorkLogStatus: TodayWorkLogStatus = todayWorkLog?.status ?? 'missing';
      let upcomingLeaveCents = 0;
      for (const r of myApprovedUpcomingLeaveRows) {
        upcomingLeaveCents += toHundredths(r.days);
      }
      const myApprovedUpcomingLeaveDays = fromHundredths(upcomingLeaveCents);

      if (user.systemRole === 'project_manager') {
        const managedProjectsByStatus = initProjectStatusCounts();
        for (const group of managedProjectGroups) {
          if (PROJECT_STATUSES.includes(group.status)) {
            managedProjectsByStatus[group.status] = group._count._all;
          }
        }

        res.json({
          role: 'project_manager',
          isWorkingDay,
          hasEmployeeProfile: Boolean(profile),
          myOpenTasks,
          myOverdueTasks,
          tasksDueNext7Days,
          myProjects,
          unreadNotifications,
          todayWorkLogStatus,
          managedProjectsByStatus,
          overdueTasks,
          blockedTasks,
          unassignedTasks,
          hoursLoggedThisWeek: hoursAggregate._sum.hours ?? 0,
          myPendingLeaveRequests,
          myApprovedUpcomingLeaveDays,
          myPendingOvertimeRequests,
          leaveRequestsAwaitingMyDecision: 0,
          overtimeRequestsAwaitingMyDecision,
        });
        return;
      }

      res.json({
        role: 'employee',
        isWorkingDay,
        hasEmployeeProfile: Boolean(profile),
        myOpenTasks,
        myOverdueTasks,
        tasksDueNext7Days,
        myProjects,
        unreadNotifications,
        todayWorkLogStatus,
        myPendingLeaveRequests,
        myApprovedUpcomingLeaveDays,
        myPendingOvertimeRequests,
        leaveRequestsAwaitingMyDecision: 0,
        overtimeRequestsAwaitingMyDecision,
      });
    } catch (err) {
      logger.error({ err, userId: user.id, role: user.systemRole }, 'Failed to load dashboard summary');
      res.status(500).json({
        error: 'internal_error',
        message: 'Failed to load dashboard summary',
      });
    }
  }
);

/**
 * GET /api/dashboard/charts
 * Returns per-user chart series:
 * - workingDays: hours logged per working day this week (plus any non-working day with hours > 0)
 * - completedTasksByWeek: tasks completed per week over the last 5 weeks (using Task.completedAt)
 */
dashboardRouter.get(
  '/charts',
  requireAuth,
  requirePasswordChanged,
  requirePermission('dashboard:read'),
  async (req: AuthRequest, res: Response) => {
    if (Object.keys(req.query).length > 0) {
      res.status(400).json({
        error: 'validation_error',
        message: 'Query parameters are not supported on this endpoint',
      });
      return;
    }

    const user = req.user!;
    const now = new Date();
    const ktmNow = getKathmanduDateTime(now);
    const todayUtc = parseDateOnlyUtc(ktmNow.dateStr);
    const { weekStartUtc, nextWeekStartUtc } = getKathmanduWeekBoundsUtc(todayUtc, ktmNow.dayOfWeek);

    const fiveWeeksStartDate = new Date(weekStartUtc.getTime() - 4 * 7 * DAY_MS);
    const fiveWeeksStartStr = `${fiveWeeksStartDate.getUTCFullYear()}-${String(fiveWeeksStartDate.getUTCMonth() + 1).padStart(2, '0')}-${String(fiveWeeksStartDate.getUTCDate()).padStart(2, '0')}`;
    const fiveWeeksStartKtmUtc = startOfKathmanduDayUtc(fiveWeeksStartStr);
    const nextWeekStartStr = `${nextWeekStartUtc.getUTCFullYear()}-${String(nextWeekStartUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(nextWeekStartUtc.getUTCDate()).padStart(2, '0')}`;
    const nextWeekEndKtmUtc = startOfKathmanduDayUtc(nextWeekStartStr);

    try {
      const [profile, defaultWorkingDays, defaultShiftHours] = await Promise.all([
        db.employeeProfile.findUnique({
          where: { userId: user.id },
          select: { id: true, workingDaysPerWeek: true, standardShiftHours: true },
        }),
        getSettingNumber('employee.defaultWorkingDays', DEFAULT_COMPANY_WORKING_DAYS_PER_WEEK),
        getSettingNumber('employee.defaultShiftHours', 8),
      ]);

      const workingDaysPerWeek = profile?.workingDaysPerWeek ?? defaultWorkingDays;
      const standardShiftHours = profile?.standardShiftHours ?? defaultShiftHours;

      const [workLogDays, completedTasks] = await Promise.all([
        profile
          ? db.workLogDay.findMany({
              where: {
                employeeProfileId: profile.id,
                date: {
                  gte: weekStartUtc,
                  lt: nextWeekStartUtc,
                },
              },
              select: {
                date: true,
                entries: {
                  select: { hours: true },
                },
              },
            })
          : Promise.resolve([]),
        db.task.findMany({
          where: {
            assigneeUserId: user.id,
            status: 'done',
            completedAt: {
              gte: fiveWeeksStartKtmUtc,
              lt: nextWeekEndKtmUtc,
            },
          },
          select: { completedAt: true },
        }),
      ]);

      const data = buildDashboardChartsData({
        weekStartUtc,
        workingDaysPerWeek,
        standardShiftHours,
        workLogDays,
        completedTaskDates: completedTasks
          .map((t) => t.completedAt)
          .filter((d): d is Date => d instanceof Date),
      });

      res.json(data);
    } catch (err) {
      logger.error({ err, userId: user.id, role: user.systemRole }, 'Failed to load dashboard charts');
      res.status(500).json({
        error: 'internal_error',
        message: 'Failed to load dashboard charts',
      });
    }
  }
);
