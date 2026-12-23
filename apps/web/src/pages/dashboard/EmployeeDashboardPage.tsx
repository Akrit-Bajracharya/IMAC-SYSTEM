import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  FolderKanban,
  ClipboardList,
  Clock,
  ShieldAlert,
  AlertCircle,
  ArrowRight,
  RefreshCw,
  Bell,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchEmployeeDetails } from '../../api/directory.js';
import { fetchWorkLogByDate, getWorkLogErrorInfo } from '../../api/workLogs.js';
import { fetchProjects } from '../../api/projects.js';
import { fetchDashboardCharts, fetchDashboardSummary } from '../../api/dashboard.js';
import {
  fetchNotifications,
  markNotificationRead,
  type NotificationItem,
} from '../../api/notifications.js';
import {
  dashboardKeys,
  isValidDashboardSummary,
  resolveDashboardError,
  roundHoursToTwoDecimals,
} from '../../lib/dashboardHelpers.js';
import {
  executeNotificationRowClick,
  notificationKeys,
  notificationText,
} from '../../lib/notificationsHelpers.js';
import { getKathmanduToday, formatDateTimeDisplay } from '../../lib/dateUtils.js';
import { DashboardSummarySection } from '../../components/dashboard/DashboardSummarySection.js';
import { AreaLineChart } from '../../components/dashboard/AreaLineChart.js';
import { EmployeePhotoControl } from '../../components/common/EmployeePhotoControl.js';
import { EmptyState } from '../../components/common/EmptyState.js';
import { Button } from '../../components/ui/button.js';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../components/ui/card.js';
import { WorkLogStatusBadge } from '../../components/common/WorkLogStatusBadge.js';
import { ProjectStatusBadge } from '../../components/projects/ProjectStatusBadge.js';
import type {
  WorkLogDayResponse,
  ProjectListResponse,
  WorkLogStatus,
} from '../../types/index.js';

const PM_ONLY_CARD_IDS = [
  'overtimeRequestsAwaitingMyDecision',
  'managedProjectsByStatus',
  'overdueTasks',
  'blockedTasks',
  'unassignedTasks',
  'hoursLoggedThisWeek',
] as const;

export function EmployeeDashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [notifActionError, setNotifActionError] = useState<string | null>(null);

  const today = getKathmanduToday();
  const isViewer = user?.systemRole === 'viewer';
  const isProjectManager = user?.systemRole === 'project_manager';

  const myProfileQuery = useQuery({
    queryKey: ['employees', 'me', user?.id],
    queryFn: () => fetchEmployeeDetails('me'),
    enabled: Boolean(user?.id),
    retry: false,
  });

  // 0. Fetch Role-Scoped Dashboard Summary
  const summaryQuery = useQuery({
    queryKey: dashboardKeys.summary(user?.id),
    queryFn: fetchDashboardSummary,
    enabled: Boolean(user?.id),
  });

  // 0b. Fetch Per-User Dashboard Charts (hidden for viewer)
  const chartsQuery = useQuery({
    queryKey: ['dashboard', 'charts', user?.id],
    queryFn: fetchDashboardCharts,
    enabled: Boolean(user?.id) && !isViewer,
  });

  // 1. Fetch Today's Work Log (disabled for viewer or when user has no EmployeeProfile)
  const hasEmployeeProfile =
    summaryQuery.data && summaryQuery.data.role !== 'viewer'
      ? summaryQuery.data.hasEmployeeProfile
      : undefined;

  const {
    data: logData,
    isLoading: isLoadingLog,
    error: logError,
    refetch: refetchLog,
  } = useQuery<WorkLogDayResponse>({
    queryKey: ['work-log', 'by-date', today],
    queryFn: () => fetchWorkLogByDate(today),
    retry: false,
    enabled: Boolean(user) && !isViewer && hasEmployeeProfile === true,
  });

  const isNoEmployeeProfile =
    hasEmployeeProfile === false ||
    Boolean(logError && getWorkLogErrorInfo(logError).code === 'profile_not_found');

  const authoritativeWorkLogStatus =
    !isViewer && hasEmployeeProfile === true && !isLoadingLog && !logError && logData
      ? (logData.workLog?.status ?? 'missing')
      : undefined;

  // 2. Fetch First 5 Assigned Projects
  const {
    data: projectsData,
    isLoading: isLoadingProjects,
  } = useQuery<ProjectListResponse>({
    queryKey: ['projects', 'dashboardList'],
    queryFn: () => fetchProjects({ limit: 5 }),
  });

  // 3. Fetch latest 3 unread notifications (polls every 30s, pauses when tab hidden)
  const notificationsQuery = useQuery({
    queryKey: notificationKeys.list({ unreadOnly: true, limit: 3, offset: 0 }),
    queryFn: () => fetchNotifications({ unreadOnly: true, limit: 3, offset: 0 }),
    enabled: Boolean(user?.id),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
  });

  const handleNotificationClick = async (item: NotificationItem) => {
    setNotifActionError(null);
    await executeNotificationRowClick({
      item,
      role: user?.systemRole,
      markRead: (id) => markReadMutation.mutateAsync(id),
      navigate: (to) => navigate(to),
      onMarkReadError: () => {
        setNotifActionError(
          t(
            'notifications.errors.markReadFailed',
            'Could not mark notification as read. Please try again.'
          )
        );
      },
    });
  };

  const recentProjects = projectsData?.items?.slice(0, 5) || [];
  const myProfile = myProfileQuery.data?.employeeProfile ?? null;
  const managerName = myProfileQuery.data?.manager?.displayName ?? null;
  const roleLabel = user
    ? t(`roles.${user.systemRole}`, { defaultValue: user.systemRole })
    : '';
  const notAdded = t('profile.notAdded', { defaultValue: 'Not added' });

  const loggedToday = logData?.totalHours ?? 0;
  const expectedToday = logData?.standardShiftHours ?? 8;
  const segmentCount = Math.max(1, Math.round(expectedToday));
  const totalRatio =
    expectedToday > 0 ? Math.min(1, Math.max(0, loggedToday / expectedToday)) : 0;
  const filledUnits = totalRatio * segmentCount;

  const workLogStatus: WorkLogStatus | null = logData?.workLog?.status ?? null;
  const workLogActionLabel =
    workLogStatus === 'draft'
      ? t('dashboard.workLogBanner.continue', { defaultValue: "Continue today's log" })
      : workLogStatus === 'submitted' || workLogStatus === 'approved'
        ? t('dashboard.workLogBanner.view', { defaultValue: "View today's log" })
        : workLogStatus === 'rejected'
          ? t('dashboard.workLogBanner.fixResubmit', {
              defaultValue: "Fix & resubmit today's log",
            })
          : t('dashboard.workLogBanner.logToday', { defaultValue: "Log today's work" });

  const summary = summaryQuery.data;
  const hasValidSummary = isValidDashboardSummary(summary, user?.systemRole);
  const invalidRolePayload = Boolean(summary) && !hasValidSummary;
  const employeeSummary =
    hasValidSummary &&
    (summary.role === 'employee' ||
      summary.role === 'project_manager' ||
      summary.role === 'viewer')
      ? summary
      : null;
  const staffSummary =
    employeeSummary &&
    (employeeSummary.role === 'employee' ||
      employeeSummary.role === 'project_manager')
      ? employeeSummary
      : null;

  const myOpenTasks = staffSummary ? (staffSummary.myOpenTasks ?? 0) : 0;
  const myOverdueTasks = staffSummary ? (staffSummary.myOverdueTasks ?? 0) : 0;
  const tasksDueNext7Days = staffSummary ? (staffSummary.tasksDueNext7Days ?? 0) : 0;
  const myProjectsCount = employeeSummary ? (employeeSummary.myProjects ?? 0) : 0;
  const unreadNotifications = employeeSummary ? (employeeSummary.unreadNotifications ?? 0) : 0;
  const myPendingOvertime = staffSummary ? (staffSummary.myPendingOvertimeRequests ?? 0) : 0;
  const myPendingLeave = staffSummary ? (staffSummary.myPendingLeaveRequests ?? 0) : 0;
  const upcomingLeaveDays = staffSummary
    ? roundHoursToTwoDecimals(Number(staffSummary.myApprovedUpcomingLeaveDays ?? 0))
    : 0;

  const unreadItems = notificationsQuery.data?.items?.slice(0, 3) ?? [];
  const isNotificationsLive =
    !notificationsQuery.isError && Boolean(notificationsQuery.data);

  const summaryRows = [
    ...(!isViewer
      ? [
          {
            testId: 'dashboard-card-myOverdueTasks-row',
            item: t('dashboard.summaryTable.items.overdueTasks', {
              defaultValue: 'Overdue tasks',
            }),
            countText: String(myOverdueTasks),
            statusText:
              myOverdueTasks > 0
                ? t('dashboard.summaryTable.status.overdue', { defaultValue: 'Overdue' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              myOverdueTasks > 0
                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                : 'bg-muted text-muted-foreground',
            actionLabel: t('dashboard.summaryTable.actions.reviewProjects', {
              defaultValue: 'View projects',
            }),
            to: '/employee/projects',
            hasValueTestId: false,
          },
          {
            testId: 'dashboard-card-tasksDueNext7Days',
            item: t('dashboard.summaryTable.items.dueIn7Days', {
              defaultValue: 'Due in 7 days',
            }),
            countText: String(tasksDueNext7Days),
            statusText:
              tasksDueNext7Days > 0
                ? t('dashboard.summaryTable.status.dueSoon', { defaultValue: 'Due soon' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              tasksDueNext7Days > 0
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                : 'bg-muted text-muted-foreground',
            actionLabel: t('dashboard.summaryTable.actions.reviewProjects', {
              defaultValue: 'View projects',
            }),
            to: '/employee/projects',
            hasValueTestId: true,
          },
          {
            testId: 'dashboard-card-myPendingOvertimeRequests',
            item: t('dashboard.summaryTable.items.pendingOvertime', {
              defaultValue: 'Pending overtime',
            }),
            countText: String(myPendingOvertime),
            statusText:
              myPendingOvertime > 0
                ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              myPendingOvertime > 0
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                : 'bg-muted text-muted-foreground',
            actionLabel: t('dashboard.summaryTable.actions.viewOvertime', {
              defaultValue: 'View overtime',
            }),
            to: '/employee/overtime',
            hasValueTestId: true,
          },
          {
            testId: 'dashboard-card-myPendingLeaveRequests',
            item: t('dashboard.summaryTable.items.pendingLeave', {
              defaultValue: 'Pending leave',
            }),
            countText: String(myPendingLeave),
            statusText:
              myPendingLeave > 0
                ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              myPendingLeave > 0
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                : 'bg-muted text-muted-foreground',
            actionLabel: t('dashboard.summaryTable.actions.viewLeave', {
              defaultValue: 'View leave',
            }),
            to: '/employee/leave',
            hasValueTestId: true,
          },
          {
            testId: 'dashboard-card-myApprovedUpcomingLeaveDays',
            item: t('dashboard.summaryTable.items.approvedUpcomingLeave', {
              defaultValue: 'Approved upcoming leave',
            }),
            countText: t('dashboard.summary.daysUnit', { days: upcomingLeaveDays }),
            statusText:
              upcomingLeaveDays > 0
                ? t('dashboard.summaryTable.status.scheduled', { defaultValue: 'Scheduled' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              upcomingLeaveDays > 0
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-muted text-muted-foreground',
            actionLabel: t('dashboard.summaryTable.actions.requestLeave', {
              defaultValue: 'Request leave',
            }),
            to: '/employee/leave',
            hasValueTestId: true,
          },
        ]
      : []),
    {
      testId: 'dashboard-card-unreadNotifications',
      item: t('dashboard.summaryTable.items.unreadNotifications', {
        defaultValue: 'Unread notifications',
      }),
      countText: String(unreadNotifications),
      statusText:
        unreadNotifications > 0
          ? t('dashboard.summaryTable.status.unread', { defaultValue: 'Unread' })
          : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
      statusTone:
        unreadNotifications > 0
          ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
          : 'bg-muted text-muted-foreground',
      actionLabel: t('dashboard.summaryTable.actions.viewNotifications', {
        defaultValue: 'View notifications',
      }),
      to: '/employee/notifications',
      hasValueTestId: true,
    },
  ];

  return (
    <div className="space-y-6" data-testid="dashboard-page">
      {/* 1. Top of page: Full-width Blue Work Log Banner (hidden for viewer) */}
      {!isViewer && (
        <section
          aria-label={t('dashboard.todayWorkLog')}
          data-testid="dashboard-worklog-card"
          className="rounded-[var(--imac-card-radius,8px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-primary text-primary-foreground p-5"
        >
          {summaryQuery.isLoading || isLoadingLog ? (
            <div className="flex items-center justify-center py-4 text-primary-foreground/90">
              <RefreshCw className="h-5 w-5 animate-spin mr-2" />
              <span className="text-sm">{t('common.loading')}</span>
            </div>
          ) : isNoEmployeeProfile ? (
            <div className="space-y-1.5" data-testid="dashboard-worklog-noprofile">
              <div className="font-semibold flex items-center gap-2 text-sm">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {t('dashboard.noProfileTitle')}
              </div>
              <p className="text-xs text-primary-foreground/90 leading-relaxed">
                {t('dashboard.noProfileDesc')}
              </p>
            </div>
          ) : summaryQuery.error || logError ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="font-semibold flex items-center gap-2 text-sm">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {getWorkLogErrorInfo(logError ?? summaryQuery.error).code === 'network_error'
                    ? t('common.networkError')
                    : t('dashboard.logLoadError')}
                </div>
                <p className="text-xs text-primary-foreground/90">
                  {getWorkLogErrorInfo(logError ?? summaryQuery.error).code === 'network_error'
                    ? t('common.networkErrorDesc')
                    : t('dashboard.logLoadErrorDesc')}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  if (summaryQuery.error) void summaryQuery.refetch();
                  else void refetchLog();
                }}
                className="min-h-[44px] bg-white text-[#16233f] hover:bg-white/90 font-semibold gap-1.5 shrink-0"
              >
                <RefreshCw className="h-4 w-4" />
                {t('common.retry')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="flex-1 min-w-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2 font-semibold text-base">
                    <Clock className="h-4 w-4 shrink-0" />
                    <span>{t('dashboard.todayWorkLog')}</span>
                  </div>
                  {workLogStatus ? (
                    <WorkLogStatusBadge status={workLogStatus} />
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white">
                      {t('dashboard.notSubmitted', { defaultValue: 'Not submitted' })}
                    </span>
                  )}
                  <span className="text-sm font-medium text-primary-foreground/90 sm:ml-auto">
                    {t('dashboard.workLogBanner.hoursOfExpected', {
                      logged: roundHoursToTwoDecimals(loggedToday),
                      expected: expectedToday,
                      defaultValue: '{{logged}} of {{expected}} hours logged',
                    })}
                  </span>
                </div>

                {/* Segmented hours bar (supports partial segments, no rounding) */}
                <div
                  className="grid gap-1.5"
                  style={{
                    gridTemplateColumns: `repeat(${segmentCount}, minmax(0, 1fr))`,
                  }}
                  role="progressbar"
                  aria-valuenow={roundHoursToTwoDecimals(loggedToday)}
                  aria-valuemin={0}
                  aria-valuemax={expectedToday}
                  aria-label={t('dashboard.todayWorkLog')}
                >
                  {Array.from({ length: segmentCount }, (_, idx) => {
                    const segPercent = Math.min(100, Math.max(0, (filledUnits - idx) * 100));
                    return (
                      <div
                        key={idx}
                        className="h-2.5 rounded-sm bg-white/25 overflow-hidden"
                      >
                        <div
                          className="h-full bg-white transition-all duration-300"
                          style={{ width: `${segPercent}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <Button
                type="button"
                onClick={() => navigate('/employee/work-log')}
                className="min-h-[44px] px-5 bg-white text-[#16233f] hover:bg-white/90 font-semibold shrink-0 gap-2 self-start lg:self-center"
              >
                <ClipboardList className="h-4 w-4" />
                {workLogActionLabel}
              </Button>
            </div>
          )}
        </section>
      )}

      {/* 2. Main 2-Column Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.7fr_1fr] gap-5 items-start">
        {/* Main Column */}
        <div className="space-y-5 min-w-0">
          {summaryQuery.isLoading ? (
            <div className="space-y-5" aria-busy="true" data-testid="dashboard-summary-section">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[1, 2, 3].map((n) => (
                  <Card key={n} className="animate-pulse">
                    <CardHeader className="pb-2">
                      <div className="h-3.5 w-24 rounded bg-muted" />
                    </CardHeader>
                    <CardContent>
                      <div className="h-7 w-12 rounded bg-muted" />
                    </CardContent>
                  </Card>
                ))}
              </div>
              <Card className="animate-pulse">
                <CardHeader className="pb-2">
                  <div className="h-4 w-28 rounded bg-muted" />
                </CardHeader>
                <CardContent>
                  <div className="h-40 rounded bg-muted" />
                </CardContent>
              </Card>
            </div>
          ) : summaryQuery.error || invalidRolePayload ? (
            <div data-testid="dashboard-summary-section">
              <Card className="border-destructive/40" data-testid="dashboard-summary-error">
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2 text-destructive">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <CardTitle className="text-sm font-semibold">
                      {t('common.error')}
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm text-foreground">
                    {invalidRolePayload
                      ? t('dashboard.summary.errors.generic')
                      : (() => {
                          const resolved = resolveDashboardError(summaryQuery.error);
                          return t(resolved.messageKey, resolved.defaultMessage);
                        })()}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void summaryQuery.refetch()}
                    className="min-h-[44px] gap-1.5"
                  >
                    <RefreshCw className="h-4 w-4" />
                    {t('common.retry')}
                  </Button>
                </CardContent>
              </Card>
            </div>
          ) : hasValidSummary ? (
            <div className="space-y-5" data-testid="dashboard-summary-section">
              {/* Three Cards: Open tasks, Overdue tasks, My projects */}
              <div
                className={
                  isViewer
                    ? 'grid grid-cols-1 gap-4'
                    : 'grid grid-cols-1 sm:grid-cols-3 gap-4'
                }
              >
                {!isViewer && (
                  <>
                    <Card data-testid="dashboard-card-myOpenTasks">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-xs font-medium text-muted-foreground">
                          {t('dashboard.summary.cards.myOpenTasks')}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="text-2xl font-bold tracking-tight text-foreground">
                          {myOpenTasks}
                        </div>
                      </CardContent>
                    </Card>

                    <Card data-testid="dashboard-card-myOverdueTasks">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-xs font-medium text-muted-foreground">
                          {t('dashboard.summary.cards.myOverdueTasks')}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div
                          className={
                            myOverdueTasks > 0
                              ? 'text-2xl font-bold tracking-tight text-imac-reject'
                              : 'text-2xl font-bold tracking-tight text-foreground'
                          }
                        >
                          {myOverdueTasks}
                        </div>
                      </CardContent>
                    </Card>
                  </>
                )}

                <Card
                  data-testid="dashboard-card-myProjects"
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate('/employee/projects')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate('/employee/projects');
                    }
                  }}
                  className="cursor-pointer transition hover:border-primary hover:shadow-sm"
                >
                  <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      {t('dashboard.summary.cards.myProjects')}
                    </CardTitle>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold tracking-tight text-foreground">
                      {myProjectsCount}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Summary Table: Item, Count, Status, Next step */}
              <Card className="overflow-hidden">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-semibold">
                    {t('dashboard.summaryTable.title', { defaultValue: 'Overview' })}
                  </CardTitle>
                </CardHeader>
                <div className="w-full overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-y border-imac-border bg-muted/40 text-xs font-semibold text-muted-foreground">
                        <th className="px-5 py-2.5">
                          {t('dashboard.summaryTable.columns.item', { defaultValue: 'Item' })}
                        </th>
                        <th className="px-4 py-2.5">
                          {t('dashboard.summaryTable.columns.count', { defaultValue: 'Count' })}
                        </th>
                        <th className="px-4 py-2.5">
                          {t('dashboard.summaryTable.columns.status', { defaultValue: 'Status' })}
                        </th>
                        <th className="px-5 py-2.5 text-right">
                          {t('dashboard.summaryTable.columns.nextStep', {
                            defaultValue: 'Next step',
                          })}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-imac-border bg-card">
                      {summaryRows.map((row) => (
                        <tr
                          key={row.testId}
                          data-testid={row.testId}
                          className="hover:bg-accent/30 transition-colors"
                        >
                          <td className="px-5 py-3 font-medium text-foreground">
                            {row.item}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {row.hasValueTestId ? (
                              <span data-testid="dashboard-card-value">{row.countText}</span>
                            ) : (
                              row.countText
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${row.statusTone}`}
                            >
                              {row.statusText}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => navigate(row.to)}
                              className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-primary hover:underline"
                            >
                              <span>{row.actionLabel}</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          ) : null}

          {/* Phase 3 Charts (hidden for viewer) */}
          {!isViewer && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t('dashboard.charts.hoursTitle', {
                      defaultValue: 'Hours logged this week',
                    })}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {chartsQuery.isLoading ? (
                    <div className="h-[180px] rounded bg-muted animate-pulse" />
                  ) : chartsQuery.isError ? (
                    <div className="py-8 text-center text-xs text-muted-foreground space-y-2">
                      <p>{t('common.error')}</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void chartsQuery.refetch()}
                      >
                        {t('common.retry')}
                      </Button>
                    </div>
                  ) : (
                    <AreaLineChart
                      ariaLabel={t('dashboard.charts.hoursTitle', {
                        defaultValue: 'Hours logged this week',
                      })}
                      targetValue={chartsQuery.data?.standardShiftHours ?? 8}
                      targetLabel={t('dashboard.charts.hoursTarget', {
                        hours: chartsQuery.data?.standardShiftHours ?? 8,
                        defaultValue: 'Shift target ({{hours}}h)',
                      })}
                      valueSuffix="h"
                      points={(chartsQuery.data?.workingDays ?? []).map((d) => ({
                        label: d.isWorkingDay ? d.label : `${d.label}*`,
                        value: d.hours,
                        tooltip: `${d.date} (${d.label}${
                          d.isWorkingDay
                            ? ''
                            : ` — ${t('dashboard.charts.nonWorkingDay', {
                                defaultValue: 'Non-working day',
                              })}`
                        }): ${d.hours}h`,
                      }))}
                    />
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t('dashboard.charts.tasksCompletedTitle', {
                      defaultValue: 'Tasks completed (last 5 weeks)',
                    })}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {chartsQuery.isLoading ? (
                    <div className="h-[180px] rounded bg-muted animate-pulse" />
                  ) : chartsQuery.isError ? (
                    <div className="py-8 text-center text-xs text-muted-foreground space-y-2">
                      <p>{t('common.error')}</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void chartsQuery.refetch()}
                      >
                        {t('common.retry')}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <AreaLineChart
                        ariaLabel={t('dashboard.charts.tasksCompletedTitle', {
                          defaultValue: 'Tasks completed (last 5 weeks)',
                        })}
                        strokeColor="var(--imac-approve)"
                        points={(chartsQuery.data?.completedTasksByWeek ?? []).map((w) => ({
                          label: w.label,
                          value: w.count,
                          tooltip: `${w.weekStart}: ${w.count}`,
                        }))}
                      />
                      {(chartsQuery.data?.completedTasksByWeek ?? []).every(
                        (w) => w.count === 0
                      ) && (
                        <p className="text-[11px] text-muted-foreground">
                          {t('dashboard.charts.noCompletionsYet', {
                            defaultValue:
                              'No completed tasks recorded in the last 5 weeks.',
                          })}
                        </p>
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        {t('dashboard.charts.tasksCompletedNote', {
                          defaultValue:
                            'Completions are counted from the date task completion tracking was added.',
                        })}
                      </p>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* PM-only Summary Cards (project_manager) */}
          {isProjectManager && (
            <DashboardSummarySection
              data={summaryQuery.data}
              expectedRole={user?.systemRole}
              isLoading={false}
              error={null}
              authoritativeWorkLogStatus={authoritativeWorkLogStatus}
              filterCardIds={PM_ONLY_CARD_IDS}
              suppressSectionTestId
              onRetry={() => {
                void summaryQuery.refetch();
              }}
            />
          )}

          {/* My Projects Card */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-projects-card">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-primary" />
                  {t('dashboard.myProjects')}
                </CardTitle>
                <Button
                  variant="ghost"
                  onClick={() => navigate('/employee/projects')}
                  className="min-h-[44px] text-xs px-3"
                >
                  {t('dashboard.viewAllProjects')}
                  <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
              {isLoadingProjects ? (
                <div className="flex items-center justify-center p-8 text-muted-foreground">
                  <RefreshCw className="h-5 w-5 animate-spin mr-2" />
                  <span className="text-xs">{t('common.loading')}</span>
                </div>
              ) : recentProjects.length === 0 ? (
                <EmptyState
                  icon={<FolderKanban className="h-5 w-5" />}
                  title={t('dashboard.myProjects')}
                  description={t('dashboard.noProjectsAssigned')}
                  className="border-dashed shadow-none py-6"
                />
              ) : (
                <div className="space-y-2">
                  {recentProjects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => navigate(`/employee/projects/${project.id}`)}
                      className="w-full min-h-[44px] text-left flex items-center justify-between p-3 rounded-lg border bg-card hover:border-primary hover:bg-accent/40 transition text-xs"
                    >
                      <div className="space-y-0.5 truncate mr-3">
                        <div className="font-semibold text-foreground truncate">
                          {project.name}
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                          <span>
                            {t('projects.memberCount', {
                              count: project.memberCount,
                              defaultValue: `${project.memberCount} members`,
                            })}
                          </span>
                          {project.targetDate && (
                            <span>
                              • {t('projects.targetDate', { date: project.targetDate.slice(0, 10) })}
                            </span>
                          )}
                        </div>
                      </div>
                      <ProjectStatusBadge status={project.status} />
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="space-y-5 min-w-0">
          {/* Blue Info Card */}
          <section
            aria-label={t('profile.cardAriaLabel', { defaultValue: 'Profile' })}
            className="rounded-[var(--imac-card-radius,8px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-primary text-primary-foreground p-5"
          >
            <h2 className="text-sm font-semibold text-white mb-3">
              {t('profile.cardAriaLabel', { defaultValue: 'My Profile' })}
            </h2>
            {user && (
              <div className="mb-3 pb-3 border-b border-white/20">
                <EmployeePhotoControl
                  targetId="me"
                  name={user.displayName || user.username}
                  photoUrl={myProfileQuery.data?.user?.photoUrl ?? user.photoUrl ?? null}
                  variant="onPrimary"
                />
              </div>
            )}
            <dl className="divide-y divide-white/20 text-xs">
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-white/80 shrink-0">
                  {t('profile.fields.department', { defaultValue: 'Department' })}
                </dt>
                <dd className="font-semibold text-white text-right break-words">
                  {myProfile?.department || notAdded}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-white/80 shrink-0">
                  {t('profile.fields.jobTitle', { defaultValue: 'Job title' })}
                </dt>
                <dd className="font-semibold text-white text-right break-words">
                  {myProfile?.jobTitle || notAdded}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-white/80 shrink-0">
                  {t('profile.fields.role', { defaultValue: 'Role' })}
                </dt>
                <dd className="font-semibold text-white text-right break-words">
                  {roleLabel || notAdded}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-white/80 shrink-0">
                  {t('profile.fields.manager', { defaultValue: 'Manager' })}
                </dt>
                <dd className="font-semibold text-white text-right break-words">
                  {managerName || notAdded}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-white/80 shrink-0">
                  {t('profile.fields.phone', { defaultValue: 'Phone' })}
                </dt>
                <dd className="font-semibold text-white text-right break-words">
                  {myProfile?.phone || notAdded}
                </dd>
              </div>
            </dl>
          </section>

          {/* Orange Unread Notifications Card */}
          <Card className="border-amber-500 dark:border-amber-400">
            <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0 gap-2">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Bell className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {t('dashboard.notificationsPanel.title', {
                    defaultValue: 'Unread notifications',
                  })}
                </span>
              </CardTitle>
              {isNotificationsLive && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 dark:bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                  {t('dashboard.notificationsPanel.live', { defaultValue: 'Live' })}
                </span>
              )}
            </CardHeader>
            <CardContent className="space-y-3">
              {notifActionError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {notifActionError}
                </div>
              )}

              {notificationsQuery.isLoading ? (
                <div className="flex items-center justify-center py-6 text-muted-foreground">
                  <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                  <span className="text-xs">{t('common.loading')}</span>
                </div>
              ) : notificationsQuery.isError ? (
                <div className="space-y-2 py-2 text-xs text-muted-foreground">
                  <p>{t('common.error')}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void notificationsQuery.refetch()}
                    className="min-h-[36px] gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t('common.retry')}
                  </Button>
                </div>
              ) : unreadItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-4 text-center text-xs text-muted-foreground">
                  {t('dashboard.notificationsPanel.empty', {
                    defaultValue: "You're all caught up — no unread notifications.",
                  })}
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {unreadItems.map((item) => {
                    const message = notificationText(item, t);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void handleNotificationClick(item)}
                        className="w-full min-h-[44px] py-2.5 px-2 -mx-2 rounded-md text-left hover:bg-amber-50/60 dark:hover:bg-amber-950/30 transition space-y-0.5"
                      >
                        <div className="text-xs font-medium text-foreground line-clamp-2">
                          {message}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {formatDateTimeDisplay(item.createdAt)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 border-t">
                <button
                  type="button"
                  onClick={() => navigate('/employee/notifications')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                >
                  <span>
                    {t('dashboard.notificationsPanel.viewAll', {
                      defaultValue: 'View all notifications',
                    })}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
