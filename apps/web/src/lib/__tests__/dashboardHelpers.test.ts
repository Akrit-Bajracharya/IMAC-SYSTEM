/**
 * Unit tests for dashboardHelpers (Step 20b).
 * Note: Vitest here runs in Node and does not render React components.
 */
import { describe, it, expect } from 'vitest';
import {
  buildDashboardSummaryCards,
  dashboardKeys,
  getProjectStatusLabelKey,
  getSystemRoleLabelKey,
  getWorkLogStatusLabelKey,
  isValidDashboardSummary,
  resolveDashboardError,
  roundHoursToTwoDecimals,
} from '../dashboardHelpers.js';
import type {
  EmployeeDashboardSummary,
  HrAdminDashboardSummary,
  ProjectManagerDashboardSummary,
  SystemAdminDashboardSummary,
  ViewerDashboardSummary,
} from '../../types/index.js';

describe('dashboardHelpers (Step 20b)', () => {
  it('builds user-scoped query keys', () => {
    expect(dashboardKeys.summary('user-1')).toEqual(['dashboard', 'summary', 'user-1']);
    expect(dashboardKeys.summary(undefined)).toEqual(['dashboard', 'summary', 'anonymous']);
  });

  it('maps project statuses and system roles to translation keys', () => {
    expect(getProjectStatusLabelKey('on_track')).toBe('projects.status.on_track');
    expect(getProjectStatusLabelKey('at_risk')).toBe('projects.status.at_risk');
    expect(getProjectStatusLabelKey('off_track')).toBe('projects.status.off_track');
    expect(getProjectStatusLabelKey('on_hold')).toBe('projects.status.on_hold');
    expect(getProjectStatusLabelKey('complete')).toBe('projects.status.complete');

    expect(getSystemRoleLabelKey('system_admin')).toBe('roles.system_admin');
    expect(getSystemRoleLabelKey('hr_admin')).toBe('roles.hr_admin');
    expect(getSystemRoleLabelKey('project_manager')).toBe('roles.project_manager');
    expect(getSystemRoleLabelKey('employee')).toBe('roles.employee');
    expect(getSystemRoleLabelKey('viewer')).toBe('roles.viewer');
  });

  it('maps work log status labels and handles non-working day', () => {
    expect(getWorkLogStatusLabelKey('missing', true)).toBe('dashboard.summary.workLogStatus.missing');
    expect(getWorkLogStatusLabelKey('draft', true)).toBe('dashboard.summary.workLogStatus.draft');
    expect(getWorkLogStatusLabelKey('submitted', true)).toBe('dashboard.summary.workLogStatus.submitted');
    expect(getWorkLogStatusLabelKey('approved', true)).toBe('dashboard.summary.workLogStatus.approved');
    expect(getWorkLogStatusLabelKey('rejected', true)).toBe('dashboard.summary.workLogStatus.rejected');

    expect(getWorkLogStatusLabelKey('missing', false)).toBe('dashboard.summary.notWorkingDay');
    expect(getWorkLogStatusLabelKey('draft', false)).toBe('dashboard.summary.notWorkingDay');
  });

  it('rounds hoursLoggedThisWeek to 2 decimals', () => {
    expect(roundHoursToTwoDecimals(12.3456)).toBe(12.35);
    expect(roundHoursToTwoDecimals(8)).toBe(8);
    expect(roundHoursToTwoDecimals(0)).toBe(0);
  });

  it('validates known roles and rejects unknown or mismatched roles (Amendment G)', () => {
    expect(isValidDashboardSummary({ role: 'employee' }, 'employee')).toBe(true);
    expect(isValidDashboardSummary({ role: 'unknown_role' }, 'employee')).toBe(false);
    expect(isValidDashboardSummary({ role: 'hr_admin' }, 'system_admin')).toBe(false);
    expect(isValidDashboardSummary(null, 'employee')).toBe(false);
  });

  it('builds employee cards and lets authoritative work log status drive status on working days', () => {
    const summary: EmployeeDashboardSummary = {
      role: 'employee',
      isWorkingDay: true,
      myOpenTasks: 4,
      myOverdueTasks: 1,
      tasksDueNext7Days: 2,
      myProjects: 3,
      unreadNotifications: 5,
      todayWorkLogStatus: 'missing',
      myPendingLeaveRequests: 1,
      myApprovedUpcomingLeaveDays: 2.5,
      myPendingOvertimeRequests: 2,
      leaveRequestsAwaitingMyDecision: 0,
      overtimeRequestsAwaitingMyDecision: 0,
    };

    const cards = buildDashboardSummaryCards(summary, 'draft');
    expect(cards.map((c) => c.id)).toEqual([
      'myOpenTasks',
      'myOverdueTasks',
      'tasksDueNext7Days',
      'myProjects',
      'unreadNotifications',
      'todayWorkLogStatus',
      'myPendingLeaveRequests',
      'myApprovedUpcomingLeaveDays',
      'myPendingOvertimeRequests',
    ]);
    expect(cards.find((c) => c.id === 'myProjects')?.to).toBe('/employee/projects');
    expect(cards.find((c) => c.id === 'unreadNotifications')?.to).toBe('/employee/notifications');
    expect(cards.find((c) => c.id === 'myApprovedUpcomingLeaveDays')?.value).toBe(2.5);
    expect(cards.find((c) => c.id === 'todayWorkLogStatus')?.valueLabelKey).toBe(
      'dashboard.summary.workLogStatus.draft'
    );

    const managerEmpCards = buildDashboardSummaryCards({
      ...summary,
      leaveRequestsAwaitingMyDecision: 2,
      overtimeRequestsAwaitingMyDecision: 1,
    });
    expect(managerEmpCards.find((c) => c.id === 'leaveRequestsAwaitingMyDecision')).toBeUndefined();
    expect(managerEmpCards.find((c) => c.id === 'overtimeRequestsAwaitingMyDecision')?.to).toBe(
      '/employee/overtime-approvals'
    );
  });

  it('shows 0 on every managed card when project_manager manages 0 projects (Amendment E)', () => {
    const summary: ProjectManagerDashboardSummary = {
      role: 'project_manager',
      isWorkingDay: true,
      myOpenTasks: 0,
      myOverdueTasks: 0,
      tasksDueNext7Days: 0,
      myProjects: 0,
      unreadNotifications: 0,
      todayWorkLogStatus: 'missing',
      managedProjectsByStatus: {
        on_track: 0,
        at_risk: 0,
        off_track: 0,
        on_hold: 0,
        complete: 0,
      },
      overdueTasks: 0,
      blockedTasks: 0,
      unassignedTasks: 0,
      hoursLoggedThisWeek: 14.337,
    };

    const cards = buildDashboardSummaryCards(summary);
    expect(cards.find((c) => c.id === 'managedProjectsByStatus')?.value).toBe(0);
    expect(cards.find((c) => c.id === 'overdueTasks')?.value).toBe(0);
    expect(cards.find((c) => c.id === 'blockedTasks')?.value).toBe(0);
    expect(cards.find((c) => c.id === 'unassignedTasks')?.value).toBe(0);
    expect(cards.find((c) => c.id === 'hoursLoggedThisWeek')?.value).toBe(14.34);
  });

  it('builds system_admin cards with valid admin route targets and non-working day handling', () => {
    const summary: SystemAdminDashboardSummary = {
      role: 'system_admin',
      isWorkingDay: false,
      activeUsersByRole: {
        system_admin: 1,
        hr_admin: 1,
        project_manager: 1,
        employee: 2,
        viewer: 1,
      },
      projectsByStatus: {
        on_track: 2,
        at_risk: 1,
        off_track: 0,
        on_hold: 1,
        complete: 0,
      },
      overdueTasksAllProjects: 3,
      workLogsNotSubmittedToday: 0,
      unreadNotifications: 2,
      failedLoginsLast24h: 1,
      leaveRequestsAwaitingMyDecision: 3,
      overtimeRequestsAwaitingMyDecision: 1,
    };

    const cards = buildDashboardSummaryCards(summary);
    expect(cards.find((c) => c.id === 'activeUsersByRole')?.to).toBe('/admin/users');
    expect(cards.find((c) => c.id === 'projectsByStatus')?.to).toBe('/admin/projects');
    expect(cards.find((c) => c.id === 'overdueTasksAllProjects')?.to).toBeUndefined();
    expect(cards.find((c) => c.id === 'failedLoginsLast24h')?.to).toBe('/admin/audit-log');

    const leaveCardIdx = cards.findIndex((c) => c.id === 'leaveRequestsAwaitingMyDecision');
    const peopleLeaveIdx = cards.findIndex((c) => c.id === 'peopleOnApprovedLeaveToday');
    const overtimeCardIdx = cards.findIndex((c) => c.id === 'overtimeRequestsAwaitingMyDecision');
    expect(leaveCardIdx).toBe(peopleLeaveIdx + 1);
    expect(overtimeCardIdx).toBe(leaveCardIdx + 1);
    expect(cards[leaveCardIdx]).toMatchObject({
      id: 'leaveRequestsAwaitingMyDecision',
      value: 3,
      tone: 'warning',
      to: '/admin/leave-approvals',
    });

    const wlCard = cards.find((c) => c.id === 'workLogsNotSubmittedToday');
    expect(wlCard?.valueLabelKey).toBe('dashboard.summary.notWorkingDay');
    expect(wlCard?.tone).toBe('muted');
  });

  it('ensures hr_admin has no cards or links to project, task, audit, or settings routes', () => {
    const summary: HrAdminDashboardSummary = {
      role: 'hr_admin',
      isWorkingDay: true,
      activeEmployees: 5,
      submittedToday: 3,
      notSubmittedToday: 2,
      employeesWithoutWorkRole: 1,
      peopleOnApprovedLeaveToday: 2,
      leaveRequestsAwaitingMyDecision: 1,
      overtimeRequestsAwaitingMyDecision: 0,
    };

    const cards = buildDashboardSummaryCards(summary);
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      if (card.to) {
        expect(card.to).not.toMatch(/project|task|audit|settings|work-roles|leave-approvals/i);
      }
      expect(card.id).not.toMatch(/project|task|audit|leaveRequestsAwaitingMyDecision/i);
    }
    expect(cards.find((c) => c.id === 'peopleOnApprovedLeaveToday')?.to).toBe(
      '/admin/leave-calendar'
    );
    expect(cards.find((c) => c.id === 'leaveRequestsAwaitingMyDecision')).toBeUndefined();

    const nonWorkingCards = buildDashboardSummaryCards({ ...summary, isWorkingDay: false });
    expect(nonWorkingCards.find((c) => c.id === 'submittedToday')?.valueLabelKey).toBe(
      'dashboard.summary.notWorkingDay'
    );
    expect(nonWorkingCards.find((c) => c.id === 'notSubmittedToday')?.valueLabelKey).toBe(
      'dashboard.summary.notWorkingDay'
    );
    expect(nonWorkingCards.find((c) => c.id === 'notSubmittedToday')?.tone).toBe('muted');
  });

  it('ensures viewer has only myProjects and unreadNotifications and no task/audit/work-log links', () => {
    const summary: ViewerDashboardSummary = {
      role: 'viewer',
      myProjects: 4,
      unreadNotifications: 2,
    };

    const cards = buildDashboardSummaryCards(summary);
    expect(cards.map((c) => c.id)).toEqual(['myProjects', 'unreadNotifications']);
    for (const card of cards) {
      expect(card.to).not.toMatch(/task|audit|work-log/i);
    }
    expect(cards[0].to).toBe('/employee/projects');
    expect(cards[1].to).toBe('/employee/notifications');
  });

  it('resolves dashboard errors to translated keys without exposing raw err.message', () => {
    const netErr = resolveDashboardError({ isAxiosError: true, message: 'Network Error' });
    expect(netErr.isNetworkError).toBe(true);
    expect(netErr.messageKey).toBe('dashboard.summary.errors.network');

    const forbiddenErr = resolveDashboardError({
      isAxiosError: true,
      response: { status: 403, data: { error: 'forbidden', message: 'secret detail' } },
    });
    expect(forbiddenErr.messageKey).toBe('dashboard.summary.errors.forbidden');
    expect(forbiddenErr.defaultMessage).not.toContain('secret detail');
  });
});
