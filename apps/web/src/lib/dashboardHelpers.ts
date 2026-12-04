/**
 * Pure helper functions for the Role-Based Dashboard Summary (Step 20b).
 * All logic is purely functional, side-effect free, and unit tested in Node.
 */

import { resolveWorkLogErrorInfo } from './workLogReviewHelpers.js';
import type {
  DashboardSummaryResponse,
  ProjectStatus,
  SystemRole,
  TodayWorkLogStatus,
} from '../types/index.js';

export const KNOWN_DASHBOARD_ROLES: readonly SystemRole[] = [
  'system_admin',
  'hr_admin',
  'project_manager',
  'employee',
  'viewer',
];

export const dashboardKeys = {
  all: ['dashboard'] as const,
  summary: (userId?: string) => ['dashboard', 'summary', userId ?? 'anonymous'] as const,
};

export interface ResolvedDashboardError {
  code: string;
  messageKey: string;
  defaultMessage: string;
  isNetworkError: boolean;
  status?: number;
}

/**
 * Resolves dashboard API and network errors into dashboard-specific i18n keys.
 * Reuses resolveWorkLogErrorInfo for HTTP/network classification.
 * Never exposes raw err.message or raw JSON.
 */
export function resolveDashboardError(error: unknown): ResolvedDashboardError {
  const base = resolveWorkLogErrorInfo(error);

  if (base.isNetworkError) {
    return {
      code: 'network_error',
      messageKey: 'dashboard.summary.errors.network',
      defaultMessage: 'Unable to connect to the server. Please check your connection and try again.',
      isNetworkError: true,
      status: base.status,
    };
  }

  if (base.status === 403) {
    return {
      code: 'forbidden',
      messageKey: 'dashboard.summary.errors.forbidden',
      defaultMessage: 'You do not have permission to view this dashboard summary.',
      isNetworkError: false,
      status: 403,
    };
  }

  return {
    code: base.code || 'unknown_error',
    messageKey: 'dashboard.summary.errors.generic',
    defaultMessage: 'Could not load dashboard summary. Please try again.',
    isNetworkError: false,
    status: base.status,
  };
}

/**
 * Validates that a dashboard summary response has a known role and matches the
 * authenticated user's role (Amendment G).
 */
export function isValidDashboardSummary(
  data: unknown,
  expectedRole?: SystemRole
): data is DashboardSummaryResponse {
  if (!data || typeof data !== 'object') return false;
  const role = (data as { role?: unknown }).role;
  if (typeof role !== 'string' || !KNOWN_DASHBOARD_ROLES.includes(role as SystemRole)) {
    return false;
  }
  if (expectedRole && role !== expectedRole) {
    return false;
  }
  return true;
}

const PROJECT_STATUS_KEYS: Record<ProjectStatus, string> = {
  on_track: 'projects.status.on_track',
  at_risk: 'projects.status.at_risk',
  off_track: 'projects.status.off_track',
  on_hold: 'projects.status.on_hold',
  complete: 'projects.status.complete',
};

export function getProjectStatusLabelKey(status: ProjectStatus): string {
  return PROJECT_STATUS_KEYS[status];
}

const SYSTEM_ROLE_KEYS: Record<SystemRole, string> = {
  system_admin: 'roles.system_admin',
  hr_admin: 'roles.hr_admin',
  project_manager: 'roles.project_manager',
  employee: 'roles.employee',
  viewer: 'roles.viewer',
};

export function getSystemRoleLabelKey(role: SystemRole): string {
  return SYSTEM_ROLE_KEYS[role];
}

const WORK_LOG_STATUS_KEYS: Record<TodayWorkLogStatus, string> = {
  missing: 'dashboard.summary.workLogStatus.missing',
  draft: 'dashboard.summary.workLogStatus.draft',
  submitted: 'dashboard.summary.workLogStatus.submitted',
  approved: 'dashboard.summary.workLogStatus.approved',
  rejected: 'dashboard.summary.workLogStatus.rejected',
};

/**
 * Returns the translation key for today's work log status.
 * If isWorkingDay is false, always returns the "Not a working day" key.
 */
export function getWorkLogStatusLabelKey(
  status: TodayWorkLogStatus,
  isWorkingDay: boolean
): string {
  if (!isWorkingDay) {
    return 'dashboard.summary.notWorkingDay';
  }
  return WORK_LOG_STATUS_KEYS[status] ?? 'dashboard.summary.workLogStatus.missing';
}

/**
 * Rounds hours to at most 2 decimal places (Amendment F).
 */
export function roundHoursToTwoDecimals(hours: number): number {
  if (!Number.isFinite(hours)) return 0;
  return Math.round(hours * 100) / 100;
}

export interface DashboardSummarySubItem {
  labelKey: string;
  count: number;
}

export interface DashboardSummaryCard {
  id: string;
  titleKey: string;
  value?: number;
  valueLabelKey?: string;
  subItems?: DashboardSummarySubItem[];
  to?: string;
  tone?: 'default' | 'warning' | 'danger' | 'muted';
}

const PROJECT_STATUS_ORDER: readonly ProjectStatus[] = [
  'on_track',
  'at_risk',
  'off_track',
  'on_hold',
  'complete',
];

const SYSTEM_ROLE_ORDER: readonly SystemRole[] = [
  'system_admin',
  'hr_admin',
  'project_manager',
  'employee',
  'viewer',
];

/**
 * Maps a validated DashboardSummaryResponse into display cards for the caller's role.
 * - Links are attached ONLY if the target route exists in router/index.tsx and is allowed for that role.
 * - On non-working days (isWorkingDay === false), work-log cards show "Not a working day" instead of
 *   work-log counts or "missing", and never carry a warning tone.
 * - When authoritativeWorkLogStatus is passed (from Today's Work Log page query), it drives the
 *   employee/PM work-log summary status on working days so the two cards never conflict (Amendment D).
 */
export function buildDashboardSummaryCards(
  summary: DashboardSummaryResponse,
  authoritativeWorkLogStatus?: TodayWorkLogStatus
): DashboardSummaryCard[] {
  if (summary.role === 'viewer') {
    return [
      {
        id: 'myProjects',
        titleKey: 'dashboard.summary.cards.myProjects',
        value: summary.myProjects ?? 0,
        to: '/employee/projects',
      },
      {
        id: 'unreadNotifications',
        titleKey: 'dashboard.summary.cards.unreadNotifications',
        value: summary.unreadNotifications ?? 0,
        to: '/employee/notifications',
      },
    ];
  }

  if (summary.role === 'hr_admin') {
    return [
      {
        id: 'activeEmployees',
        titleKey: 'dashboard.summary.cards.activeEmployees',
        value: summary.activeEmployees ?? 0,
        to: '/admin/users',
      },
      {
        id: 'submittedToday',
        titleKey: 'dashboard.summary.cards.submittedToday',
        ...(summary.isWorkingDay
          ? { value: summary.submittedToday ?? 0 }
          : { valueLabelKey: 'dashboard.summary.notWorkingDay', tone: 'muted' as const }),
        to: '/admin/work-log',
      },
      {
        id: 'notSubmittedToday',
        titleKey: 'dashboard.summary.cards.notSubmittedToday',
        ...(summary.isWorkingDay
          ? {
              value: summary.notSubmittedToday ?? 0,
              tone: (summary.notSubmittedToday ?? 0) > 0 ? ('warning' as const) : ('default' as const),
            }
          : { valueLabelKey: 'dashboard.summary.notWorkingDay', tone: 'muted' as const }),
        to: '/admin/work-log',
      },
      {
        id: 'employeesWithoutWorkRole',
        titleKey: 'dashboard.summary.cards.employeesWithoutWorkRole',
        value: summary.employeesWithoutWorkRole ?? 0,
        tone: (summary.employeesWithoutWorkRole ?? 0) > 0 ? 'warning' : 'default',
        to: '/admin/users',
      },
      {
        id: 'peopleOnApprovedLeaveToday',
        titleKey: 'dashboard.summary.cards.peopleOnApprovedLeaveToday',
        value: summary.peopleOnApprovedLeaveToday ?? 0,
        to: '/admin/leave-calendar',
      },
      {
        id: 'leaveRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.leaveRequestsAwaitingMyDecision',
        value: summary.leaveRequestsAwaitingMyDecision ?? 0,
        tone: (summary.leaveRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/admin/leave-approvals',
      },
      {
        id: 'overtimeRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.overtimeRequestsAwaitingMyDecision',
        value: summary.overtimeRequestsAwaitingMyDecision ?? 0,
        tone: (summary.overtimeRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/admin/overtime-approvals',
      },
    ];
  }

  if (summary.role === 'system_admin') {
    return [
      {
        id: 'activeUsersByRole',
        titleKey: 'dashboard.summary.cards.activeUsersByRole',
        value: SYSTEM_ROLE_ORDER.reduce(
          (sum, role) => sum + (summary.activeUsersByRole?.[role] ?? 0),
          0
        ),
        subItems: SYSTEM_ROLE_ORDER.map((role) => ({
          labelKey: getSystemRoleLabelKey(role),
          count: summary.activeUsersByRole?.[role] ?? 0,
        })),
        to: '/admin/users',
      },
      {
        id: 'projectsByStatus',
        titleKey: 'dashboard.summary.cards.projectsByStatus',
        value: PROJECT_STATUS_ORDER.reduce(
          (sum, status) => sum + (summary.projectsByStatus?.[status] ?? 0),
          0
        ),
        subItems: PROJECT_STATUS_ORDER.map((status) => ({
          labelKey: getProjectStatusLabelKey(status),
          count: summary.projectsByStatus?.[status] ?? 0,
        })),
        to: '/admin/projects',
      },
      {
        id: 'overdueTasksAllProjects',
        titleKey: 'dashboard.summary.cards.overdueTasksAllProjects',
        value: summary.overdueTasksAllProjects ?? 0,
        tone: (summary.overdueTasksAllProjects ?? 0) > 0 ? 'danger' : 'default',
      },
      {
        id: 'workLogsNotSubmittedToday',
        titleKey: 'dashboard.summary.cards.workLogsNotSubmittedToday',
        ...(summary.isWorkingDay
          ? {
              value: summary.workLogsNotSubmittedToday ?? 0,
              tone:
                (summary.workLogsNotSubmittedToday ?? 0) > 0
                  ? ('warning' as const)
                  : ('default' as const),
            }
          : { valueLabelKey: 'dashboard.summary.notWorkingDay', tone: 'muted' as const }),
        to: '/admin/work-log',
      },
      {
        id: 'unreadNotifications',
        titleKey: 'dashboard.summary.cards.unreadNotifications',
        value: summary.unreadNotifications ?? 0,
        to: '/admin/notifications',
      },
      {
        id: 'failedLoginsLast24h',
        titleKey: 'dashboard.summary.cards.failedLoginsLast24h',
        value: summary.failedLoginsLast24h ?? 0,
        tone: (summary.failedLoginsLast24h ?? 0) > 0 ? 'danger' : 'default',
        to: '/admin/audit-log',
      },
      {
        id: 'peopleOnApprovedLeaveToday',
        titleKey: 'dashboard.summary.cards.peopleOnApprovedLeaveToday',
        value: summary.peopleOnApprovedLeaveToday ?? 0,
        to: '/admin/leave-calendar',
      },
      {
        id: 'leaveRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.leaveRequestsAwaitingMyDecision',
        value: summary.leaveRequestsAwaitingMyDecision ?? 0,
        tone: (summary.leaveRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/admin/leave-approvals',
      },
      {
        id: 'overtimeRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.overtimeRequestsAwaitingMyDecision',
        value: summary.overtimeRequestsAwaitingMyDecision ?? 0,
        tone: (summary.overtimeRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/admin/overtime-approvals',
      },
    ];
  }

  // employee or project_manager
  const effectiveStatus = authoritativeWorkLogStatus ?? summary.todayWorkLogStatus;
  const employeeCards: DashboardSummaryCard[] = [
    {
      id: 'myOpenTasks',
      titleKey: 'dashboard.summary.cards.myOpenTasks',
      value: summary.myOpenTasks ?? 0,
    },
    {
      id: 'myOverdueTasks',
      titleKey: 'dashboard.summary.cards.myOverdueTasks',
      value: summary.myOverdueTasks ?? 0,
      tone: (summary.myOverdueTasks ?? 0) > 0 ? 'danger' : 'default',
    },
    {
      id: 'tasksDueNext7Days',
      titleKey: 'dashboard.summary.cards.tasksDueNext7Days',
      value: summary.tasksDueNext7Days ?? 0,
    },
    {
      id: 'myProjects',
      titleKey: 'dashboard.summary.cards.myProjects',
      value: summary.myProjects ?? 0,
      to: '/employee/projects',
    },
    {
      id: 'unreadNotifications',
      titleKey: 'dashboard.summary.cards.unreadNotifications',
      value: summary.unreadNotifications ?? 0,
      to: '/employee/notifications',
    },
    {
      id: 'todayWorkLogStatus',
      titleKey: 'dashboard.summary.cards.todayWorkLogStatus',
      valueLabelKey: getWorkLogStatusLabelKey(effectiveStatus, summary.isWorkingDay),
      tone: summary.isWorkingDay ? 'default' : 'muted',
      to: '/employee/work-log',
    },
    {
      id: 'myPendingLeaveRequests',
      titleKey: 'dashboard.summary.cards.myPendingLeaveRequests',
      value: summary.myPendingLeaveRequests ?? 0,
      to: '/employee/leave',
    },
    {
      id: 'myApprovedUpcomingLeaveDays',
      titleKey: 'dashboard.summary.cards.myApprovedUpcomingLeaveDays',
      value: roundHoursToTwoDecimals(summary.myApprovedUpcomingLeaveDays ?? 0),
      to: '/employee/leave',
    },
    {
      id: 'myPendingOvertimeRequests',
      titleKey: 'dashboard.summary.cards.myPendingOvertimeRequests',
      value: summary.myPendingOvertimeRequests ?? 0,
      to: '/employee/overtime',
    },
  ];

  if (summary.role === 'employee') {
    const hasApprovals =
      (summary.leaveRequestsAwaitingMyDecision ?? 0) > 0 ||
      (summary.overtimeRequestsAwaitingMyDecision ?? 0) > 0;
    if (!hasApprovals) {
      return employeeCards;
    }
    return [
      ...employeeCards,
      {
        id: 'leaveRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.leaveRequestsAwaitingMyDecision',
        value: summary.leaveRequestsAwaitingMyDecision ?? 0,
        tone: (summary.leaveRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/employee/leave-approvals',
      },
      {
        id: 'overtimeRequestsAwaitingMyDecision',
        titleKey: 'dashboard.summary.cards.overtimeRequestsAwaitingMyDecision',
        value: summary.overtimeRequestsAwaitingMyDecision ?? 0,
        tone: (summary.overtimeRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
        to: '/employee/overtime-approvals',
      },
    ];
  }

  // project_manager: append managed-project cards (zeros when managing 0 projects — Amendment E)
  const managedProjectsTotal = PROJECT_STATUS_ORDER.reduce(
    (sum, status) => sum + (summary.managedProjectsByStatus?.[status] ?? 0),
    0
  );

  return [
    ...employeeCards,
    {
      id: 'leaveRequestsAwaitingMyDecision',
      titleKey: 'dashboard.summary.cards.leaveRequestsAwaitingMyDecision',
      value: summary.leaveRequestsAwaitingMyDecision ?? 0,
      tone: (summary.leaveRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
      to: '/employee/leave-approvals',
    },
    {
      id: 'overtimeRequestsAwaitingMyDecision',
      titleKey: 'dashboard.summary.cards.overtimeRequestsAwaitingMyDecision',
      value: summary.overtimeRequestsAwaitingMyDecision ?? 0,
      tone: (summary.overtimeRequestsAwaitingMyDecision ?? 0) > 0 ? 'warning' : 'default',
      to: '/employee/overtime-approvals',
    },
    {
      id: 'managedProjectsByStatus',
      titleKey: 'dashboard.summary.cards.managedProjectsByStatus',
      value: managedProjectsTotal,
      subItems: PROJECT_STATUS_ORDER.map((status) => ({
        labelKey: getProjectStatusLabelKey(status),
        count: summary.managedProjectsByStatus?.[status] ?? 0,
      })),
      to: '/employee/projects',
    },
    {
      id: 'overdueTasks',
      titleKey: 'dashboard.summary.cards.overdueTasks',
      value: summary.overdueTasks ?? 0,
      tone: (summary.overdueTasks ?? 0) > 0 ? 'danger' : 'default',
    },
    {
      id: 'blockedTasks',
      titleKey: 'dashboard.summary.cards.blockedTasks',
      value: summary.blockedTasks ?? 0,
      tone: (summary.blockedTasks ?? 0) > 0 ? 'warning' : 'default',
    },
    {
      id: 'unassignedTasks',
      titleKey: 'dashboard.summary.cards.unassignedTasks',
      value: summary.unassignedTasks ?? 0,
    },
    {
      id: 'hoursLoggedThisWeek',
      titleKey: 'dashboard.summary.cards.hoursLoggedThisWeek',
      value: roundHoursToTwoDecimals(summary.hoursLoggedThisWeek ?? 0),
    },
  ];
}
