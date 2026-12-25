import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  FolderKanban,
  ClipboardList,
  ShieldAlert,
  AlertCircle,
  ArrowRight,
  RefreshCw,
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
  getProjectStatusLabelKey,
  getSystemRoleLabelKey,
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
  ProjectStatus,
  SystemRole,
} from '../../types/index.js';

const SYSTEM_ROLE_ORDER: readonly SystemRole[] = [
  'system_admin',
  'hr_admin',
  'project_manager',
  'employee',
  'viewer',
];

const PROJECT_STATUS_ORDER: readonly ProjectStatus[] = [
  'on_track',
  'at_risk',
  'off_track',
  'on_hold',
  'complete',
];

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [notifActionError, setNotifActionError] = useState<string | null>(null);

  const today = getKathmanduToday();
  const isHrAdmin = user?.systemRole === 'hr_admin';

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

  // 0b. Fetch Signed-in Admin's Own Chart Data
  const chartsQuery = useQuery({
    queryKey: ['dashboard', 'charts', user?.id],
    queryFn: fetchDashboardCharts,
    enabled: Boolean(user?.id),
  });

  // 1. Fetch Today's Work Log (only when user has an EmployeeProfile)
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
    enabled: Boolean(user) && hasEmployeeProfile === true,
  });

  const isNoEmployeeProfile =
    hasEmployeeProfile === false ||
    Boolean(logError && getWorkLogErrorInfo(logError).code === 'profile_not_found');

  // 2. Fetch First 5 Projects (disabled for hr_admin per Step 20b Amendment B)
  const {
    data: projectsData,
    isLoading: isLoadingProjects,
  } = useQuery<ProjectListResponse>({
    queryKey: ['projects', 'dashboardList'],
    queryFn: () => fetchProjects({ limit: 5 }),
    enabled: Boolean(user) && !isHrAdmin,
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

  const adminSummary =
    hasValidSummary && summary.role === 'system_admin' ? summary : null;
  const hrSummary =
    hasValidSummary && summary.role === 'hr_admin' ? summary : null;

  const activeUsersTotal = adminSummary
    ? SYSTEM_ROLE_ORDER.reduce(
        (sum, r) => sum + (adminSummary.activeUsersByRole?.[r] ?? 0),
        0
      )
    : 0;
  const projectsTotal = adminSummary
    ? PROJECT_STATUS_ORDER.reduce(
        (sum, st) => sum + (adminSummary.projectsByStatus?.[st] ?? 0),
        0
      )
    : 0;

  const unreadItems = notificationsQuery.data?.items?.slice(0, 3) ?? [];
  const isNotificationsLive =
    !notificationsQuery.isError && Boolean(notificationsQuery.data);

  interface SummaryRow {
    testId: string;
    item: string;
    countText: string;
    statusText: string;
    statusTone: string;
    actionLabel: string | null;
    to: string | null;
  }

  const summaryRows: SummaryRow[] = adminSummary
    ? [
        {
          testId: 'dashboard-card-overtimeRequestsAwaitingMyDecision',
          item: t('dashboard.summary.cards.overtimeRequestsAwaitingMyDecision'),
          countText: String(adminSummary.overtimeRequestsAwaitingMyDecision ?? 0),
          statusText:
            (adminSummary.overtimeRequestsAwaitingMyDecision ?? 0) > 0
              ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            (adminSummary.overtimeRequestsAwaitingMyDecision ?? 0) > 0
              ? 'text-[#8a5300] dark:text-amber-300'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.reviewApprovals', {
            defaultValue: 'Review',
          }),
          to: '/admin/overtime-approvals',
        },
        {
          testId: 'dashboard-card-peopleOnApprovedLeaveToday',
          item: t('dashboard.summary.cards.peopleOnApprovedLeaveToday'),
          countText: String(adminSummary.peopleOnApprovedLeaveToday ?? 0),
          statusText:
            (adminSummary.peopleOnApprovedLeaveToday ?? 0) > 0
              ? t('dashboard.summaryTable.status.active', { defaultValue: 'Active' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            (adminSummary.peopleOnApprovedLeaveToday ?? 0) > 0
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.viewCalendar', {
            defaultValue: 'View calendar',
          }),
          to: '/admin/leave-calendar',
        },
        {
          testId: 'dashboard-card-workLogsNotSubmittedToday',
          item: t('dashboard.summary.cards.workLogsNotSubmittedToday'),
          countText: adminSummary.isWorkingDay
            ? String(adminSummary.workLogsNotSubmittedToday ?? 0)
            : t('dashboard.summary.notWorkingDay'),
          statusText: !adminSummary.isWorkingDay
            ? t('dashboard.summaryTable.status.notWorkingDay', {
                defaultValue: 'Not a working day',
              })
            : (adminSummary.workLogsNotSubmittedToday ?? 0) > 0
              ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            adminSummary.isWorkingDay && (adminSummary.workLogsNotSubmittedToday ?? 0) > 0
              ? 'text-[#8a5300] dark:text-amber-300'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.viewWorkLogs', {
            defaultValue: 'View work logs',
          }),
          to: '/admin/work-log',
        },
        {
          testId: 'dashboard-card-overdueTasksAllProjects',
          item: t('dashboard.summary.cards.overdueTasksAllProjects'),
          countText: String(adminSummary.overdueTasksAllProjects ?? 0),
          statusText:
            (adminSummary.overdueTasksAllProjects ?? 0) > 0
              ? t('dashboard.summaryTable.status.overdue', { defaultValue: 'Overdue' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            (adminSummary.overdueTasksAllProjects ?? 0) > 0
              ? 'text-[#b3261e] dark:text-rose-400'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.reviewProjects', {
            defaultValue: 'View projects',
          }),
          to: '/admin/projects',
        },
        {
          testId: 'dashboard-card-failedLoginsLast24h',
          item: t('dashboard.summary.cards.failedLoginsLast24h'),
          countText: String(adminSummary.failedLoginsLast24h ?? 0),
          statusText:
            (adminSummary.failedLoginsLast24h ?? 0) > 0
              ? t('dashboard.summaryTable.status.active', { defaultValue: 'Active' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            (adminSummary.failedLoginsLast24h ?? 0) > 0
              ? 'text-[#b3261e] dark:text-rose-400'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.viewAuditLog', {
            defaultValue: 'View audit log',
          }),
          to: '/admin/audit-log',
        },
        {
          testId: 'dashboard-card-unreadNotifications',
          item: t('dashboard.summary.cards.unreadNotifications'),
          countText: String(adminSummary.unreadNotifications ?? 0),
          statusText:
            (adminSummary.unreadNotifications ?? 0) > 0
              ? t('dashboard.summaryTable.status.unread', { defaultValue: 'Unread' })
              : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
          statusTone:
            (adminSummary.unreadNotifications ?? 0) > 0
              ? 'text-primary dark:text-sky-300'
              : 'text-imac-muted',
          actionLabel: t('dashboard.summaryTable.actions.viewNotifications', {
            defaultValue: 'View notifications',
          }),
          to: '/admin/notifications',
        },
      ]
    : hrSummary
      ? [
          {
            testId: 'dashboard-card-overtimeRequestsAwaitingMyDecision',
            item: t('dashboard.summary.cards.overtimeRequestsAwaitingMyDecision'),
            countText: String(hrSummary.overtimeRequestsAwaitingMyDecision ?? 0),
            statusText:
              (hrSummary.overtimeRequestsAwaitingMyDecision ?? 0) > 0
                ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              (hrSummary.overtimeRequestsAwaitingMyDecision ?? 0) > 0
                ? 'text-[#8a5300] dark:text-amber-300'
                : 'text-imac-muted',
            actionLabel: t('dashboard.summaryTable.actions.reviewApprovals', {
              defaultValue: 'Review',
            }),
            to: '/admin/overtime-approvals',
          },
          {
            testId: 'dashboard-card-peopleOnApprovedLeaveToday',
            item: t('dashboard.summary.cards.peopleOnApprovedLeaveToday'),
            countText: String(hrSummary.peopleOnApprovedLeaveToday ?? 0),
            statusText:
              (hrSummary.peopleOnApprovedLeaveToday ?? 0) > 0
                ? t('dashboard.summaryTable.status.active', { defaultValue: 'Active' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              (hrSummary.peopleOnApprovedLeaveToday ?? 0) > 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-imac-muted',
            actionLabel: t('dashboard.summaryTable.actions.viewCalendar', {
              defaultValue: 'View calendar',
            }),
            to: '/admin/leave-calendar',
          },
          {
            testId: 'dashboard-card-employeesWithoutWorkRole',
            item: t('dashboard.summary.cards.employeesWithoutWorkRole'),
            countText: String(hrSummary.employeesWithoutWorkRole ?? 0),
            statusText:
              (hrSummary.employeesWithoutWorkRole ?? 0) > 0
                ? t('dashboard.summaryTable.status.pending', { defaultValue: 'Pending' })
                : t('dashboard.summaryTable.status.none', { defaultValue: 'None' }),
            statusTone:
              (hrSummary.employeesWithoutWorkRole ?? 0) > 0
                ? 'text-[#8a5300] dark:text-amber-300'
                : 'text-imac-muted',
            actionLabel: t('dashboard.summaryTable.actions.viewUsers', {
              defaultValue: 'View users',
            }),
            to: '/admin/users',
          },
        ]
      : [];

  return (
    <div className="space-y-[18px]" data-testid="dashboard-page">
      <h1 className="sr-only">{t('dashboard.admin.title')}</h1>
      {/* 1. Top of page: Full-width Blue Work Log Banner */}
      <section
        aria-label={t('dashboard.todayWorkLog')}
        data-testid="dashboard-worklog-card"
        className="rounded-[6px] bg-imac-primary text-white px-6 py-6 md:px-7"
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
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex flex-wrap items-baseline gap-3">
                <h2 className="text-[19px] font-semibold text-white">
                  {t('dashboard.todayWorkLog')}
                </h2>
                {workLogStatus ? (
                  <WorkLogStatusBadge status={workLogStatus} />
                ) : (
                  <span className="inline-flex items-center rounded-full bg-[#ffd58a] px-2.5 py-[3px] text-[13px] font-semibold text-[#4a2f00]">
                    {t('dashboard.notSubmitted', { defaultValue: 'Not submitted' })}
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-2">
                <span className="text-[40px] font-bold leading-none text-white">
                  {roundHoursToTwoDecimals(loggedToday)}
                </span>
                <span className="text-base text-white/95">
                  {t('dashboard.workLogBanner.ofExpectedHoursLogged', {
                    expected: expectedToday,
                    defaultValue: 'of {{expected}} hours logged',
                  })}
                </span>
              </div>

              <div
                className="grid gap-1"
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
                      className="h-[10px] rounded-[3px] bg-[#6fa7d6] overflow-hidden"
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
              onClick={() => navigate('/admin/work-log')}
              className="min-h-[48px] px-[26px] rounded-[8px] bg-white text-[#16325e] hover:bg-white/95 text-base font-bold shrink-0 gap-2 self-start lg:self-center"
            >
              <ClipboardList className="h-4 w-4" />
              {workLogActionLabel}
            </Button>
          </div>
        )}
      </section>

      {/* 2. Main 2-Column Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-[18px] items-start">
        {/* Main Column */}
        <div className="space-y-[18px] min-w-0">
          {summaryQuery.isLoading ? (
            <div className="space-y-5" aria-busy="true" data-testid="dashboard-summary-section">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
            <div className="space-y-[18px]" data-testid="dashboard-summary-section">
              {/* Top 3 Count Cards */}
              {adminSummary ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-[18px] items-stretch">
                  <Card
                    data-testid="dashboard-card-activeUsersByRole"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/users')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/users');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-imac-muted">
                        {t('dashboard.summary.cards.activeUsersByRole')}
                      </span>
                      <span
                        aria-hidden="true"
                        className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                      </span>
                    </div>
                    <div
                      data-testid="dashboard-card-value"
                      className="text-[32px] font-extrabold leading-tight mt-1.5 text-foreground"
                    >
                      {activeUsersTotal}
                    </div>
                    <div className="space-y-1 pt-2.5 mt-2.5 border-t border-imac-border text-xs text-imac-muted">
                      {SYSTEM_ROLE_ORDER.map((r) => (
                        <div
                          key={r}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="break-words">{t(getSystemRoleLabelKey(r))}</span>
                          <span className="font-mono font-semibold text-foreground shrink-0">
                            {String(adminSummary.activeUsersByRole?.[r] ?? 0)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card
                    data-testid="dashboard-card-projectsByStatus"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/projects')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/projects');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-imac-muted">
                        {t('dashboard.summary.cards.projectsByStatus')}
                      </span>
                      <span
                        aria-hidden="true"
                        className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                      </span>
                    </div>
                    <div
                      data-testid="dashboard-card-value"
                      className="text-[32px] font-extrabold leading-tight mt-1.5 text-foreground"
                    >
                      {projectsTotal}
                    </div>
                    <div className="space-y-1 pt-2.5 mt-2.5 border-t border-imac-border text-xs text-imac-muted">
                      {PROJECT_STATUS_ORDER.map((st) => (
                        <div
                          key={st}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="break-words">{t(getProjectStatusLabelKey(st))}</span>
                          <span className="font-mono font-semibold text-foreground shrink-0">
                            {String(adminSummary.projectsByStatus?.[st] ?? 0)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card
                    data-testid="dashboard-card-leaveRequestsAwaitingMyDecision"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/leave-approvals')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/leave-approvals');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-imac-muted">
                          {t('dashboard.summary.cards.leaveRequestsAwaitingMyDecision')}
                        </span>
                        <span
                          aria-hidden="true"
                          className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                        >
                          <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                        </span>
                      </div>
                      <div
                        data-testid="dashboard-card-value"
                        className="text-[32px] font-extrabold leading-tight mt-1.5 text-foreground"
                      >
                        {adminSummary.leaveRequestsAwaitingMyDecision ?? 0}
                      </div>
                    </div>
                    <div
                      className={
                        (adminSummary.leaveRequestsAwaitingMyDecision ?? 0) > 0
                          ? 'text-[13px] font-bold mt-2 text-[#8a5300] dark:text-amber-300'
                          : 'text-[13px] font-bold mt-2 text-imac-muted'
                      }
                    >
                      {(adminSummary.leaveRequestsAwaitingMyDecision ?? 0) > 0
                        ? t('dashboard.summary.subtitles.awaitingDecision', {
                            defaultValue: 'Awaiting decision',
                          })
                        : t('dashboard.summary.subtitles.allCaughtUp', {
                            defaultValue: 'All caught up',
                          })}
                    </div>
                  </Card>
                </div>
              ) : hrSummary ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-[18px]">
                  <Card
                    data-testid="dashboard-card-activeEmployees"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/users')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/users');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-imac-muted">
                        {t('dashboard.summary.cards.activeEmployees')}
                      </span>
                      <span
                        aria-hidden="true"
                        className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                      </span>
                    </div>
                    <div
                      data-testid="dashboard-card-value"
                      className="text-[32px] font-extrabold leading-tight mt-1.5 text-foreground"
                    >
                      {hrSummary.activeEmployees ?? 0}
                    </div>
                    <div className="text-[13px] font-bold mt-0.5 text-imac-muted">
                      {t('dashboard.summary.subtitles.activeStaff', {
                        defaultValue: 'Active staff',
                      })}
                    </div>
                  </Card>

                  <Card
                    data-testid="dashboard-card-submittedToday"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/work-log')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/work-log');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-imac-muted">
                        {t('dashboard.summary.cards.submittedToday')}
                      </span>
                      <span
                        aria-hidden="true"
                        className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                      </span>
                    </div>
                    <div
                      data-testid="dashboard-card-value"
                      className={
                        hrSummary.isWorkingDay
                          ? 'text-[32px] font-extrabold leading-tight mt-1.5 text-foreground'
                          : 'text-base font-extrabold leading-tight mt-2.5 text-imac-muted'
                      }
                    >
                      {hrSummary.isWorkingDay
                        ? String(hrSummary.submittedToday ?? 0)
                        : t('dashboard.summary.notWorkingDay')}
                    </div>
                    <div className="text-[13px] font-bold mt-0.5 text-imac-muted">
                      {t('dashboard.summary.subtitles.workLogsToday', {
                        defaultValue: 'Work logs today',
                      })}
                    </div>
                  </Card>

                  <Card
                    data-testid="dashboard-card-notSubmittedToday"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/work-log')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate('/admin/work-log');
                      }
                    }}
                    className="p-[16px_18px] cursor-pointer transition hover:ring-1 hover:ring-primary"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-imac-muted">
                        {t('dashboard.summary.cards.notSubmittedToday')}
                      </span>
                      <span
                        aria-hidden="true"
                        className="w-[30px] h-[30px] box-border rounded-full border-2 border-[#f39a32] flex items-center justify-center shrink-0"
                      >
                        <span className="w-[10px] h-[10px] rounded-full bg-[#f39a32]" />
                      </span>
                    </div>
                    <div
                      data-testid="dashboard-card-value"
                      className={
                        hrSummary.isWorkingDay
                          ? 'text-[32px] font-extrabold leading-tight mt-1.5 text-foreground'
                          : 'text-base font-extrabold leading-tight mt-2.5 text-imac-muted'
                      }
                    >
                      {hrSummary.isWorkingDay
                        ? String(hrSummary.notSubmittedToday ?? 0)
                        : t('dashboard.summary.notWorkingDay')}
                    </div>
                    <div
                      className={
                        hrSummary.isWorkingDay && (hrSummary.notSubmittedToday ?? 0) > 0
                          ? 'text-[13px] font-bold mt-0.5 text-[#8a5300] dark:text-amber-300'
                          : 'text-[13px] font-bold mt-0.5 text-imac-muted'
                      }
                    >
                      {hrSummary.isWorkingDay && (hrSummary.notSubmittedToday ?? 0) > 0
                        ? t('dashboard.summary.subtitles.needsFollowUp', {
                            defaultValue: 'Pending submission',
                          })
                        : t('dashboard.summary.subtitles.allOnTrack', {
                            defaultValue: 'All on track',
                          })}
                    </div>
                  </Card>
                </div>
              ) : null}

              {/* Summary Table: Item, Count, Status, Next step */}
              <Card className="p-[14px_18px] overflow-x-auto">
                <h2 className="mb-2 text-[15px] font-bold text-foreground">
                  {t('dashboard.summaryTable.title', { defaultValue: 'Summary' })}
                </h2>
                <table className="w-full min-w-[520px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="bg-[#f4f6fb] dark:bg-muted text-[11px] font-bold uppercase text-imac-muted">
                      <th className="px-2 py-[7px]">
                        {t('dashboard.summaryTable.columns.item', { defaultValue: 'ITEM' })}
                      </th>
                      <th className="px-2 py-[7px] text-right">
                        {t('dashboard.summaryTable.columns.count', { defaultValue: 'COUNT' })}
                      </th>
                      <th className="px-2 py-[7px]">
                        {t('dashboard.summaryTable.columns.status', { defaultValue: 'STATUS' })}
                      </th>
                      <th className="px-2 py-[7px]">
                        {t('dashboard.summaryTable.columns.nextStep', {
                          defaultValue: 'NEXT STEP',
                        })}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryRows.map((row) => (
                      <tr
                        key={row.testId}
                        data-testid={row.testId}
                        className="border-b border-[#e9ecf4] dark:border-imac-border last:border-b-0 hover:bg-accent/30 transition-colors"
                      >
                        <td className="px-2 py-[7px] font-bold text-foreground">
                          {row.item}
                        </td>
                        <td className="px-2 py-[7px] text-right font-bold text-foreground">
                          <span data-testid="dashboard-card-value">{row.countText}</span>
                        </td>
                        <td className={`px-2 py-[7px] font-bold ${row.statusTone}`}>
                          {row.statusText}
                        </td>
                        <td className="px-2 py-[7px]">
                          {row.to && row.actionLabel ? (
                            <button
                              type="button"
                              onClick={() => navigate(row.to!)}
                              className="inline-flex items-center text-[13px] font-semibold text-primary hover:text-[#0f4a80] dark:hover:text-sky-300 hover:underline"
                            >
                              {row.actionLabel}
                            </button>
                          ) : (
                            <span className="text-xs text-imac-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          ) : null}

          {/* Admin's Own Charts */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-[18px]">
            <Card className="p-[14px_18px]">
              <h2 className="text-[15px] font-bold text-foreground">
                {t('dashboard.charts.hoursTitle', {
                  defaultValue: 'Hours logged',
                })}
              </h2>
              <div className="text-xs text-imac-muted mb-1.5">
                {t('dashboard.charts.hoursSubtitle', {
                  hours: chartsQuery.data?.standardShiftHours ?? 8,
                  defaultValue: 'Blue: logged · Grey dashed: {{hours}}h target',
                })}
              </div>
              {isNoEmployeeProfile ? (
                <div className="py-6 text-xs text-imac-muted leading-relaxed">
                  {t('dashboard.noProfileDesc')}
                </div>
              ) : chartsQuery.isLoading ? (
                <div className="h-[150px] rounded bg-muted animate-pulse" />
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
            </Card>

            <Card className="p-[14px_18px] space-y-1.5">
              <div>
                <h2 className="text-[15px] font-bold text-foreground">
                  {t('dashboard.charts.tasksCompletedTitle', {
                    defaultValue: 'Tasks completed',
                  })}
                </h2>
                <div className="text-xs text-imac-muted">
                  {t('dashboard.charts.tasksCompletedSubtitle', {
                    defaultValue: 'Per week, last five weeks',
                  })}
                </div>
              </div>
              {chartsQuery.isLoading ? (
                <div className="h-[150px] rounded bg-muted animate-pulse" />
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
                    strokeColor="#d9791a"
                    points={(chartsQuery.data?.completedTasksByWeek ?? []).map((w) => ({
                      label: w.label,
                      value: w.count,
                      tooltip: `${w.weekStart}: ${w.count}`,
                    }))}
                  />
                  {(chartsQuery.data?.completedTasksByWeek ?? []).every(
                    (w) => w.count === 0
                  ) && (
                    <p className="text-[11px] text-imac-muted">
                      {t('dashboard.charts.noCompletionsYet', {
                        defaultValue:
                          'No completed tasks recorded in the last 5 weeks.',
                      })}
                    </p>
                  )}
                  <p className="text-[11px] text-imac-muted">
                    {t('dashboard.charts.tasksCompletedNote', {
                      defaultValue:
                        'Completions are counted from the date task completion tracking was added.',
                    })}
                  </p>
                </>
              )}
            </Card>
          </div>

          {/* My Projects Card (excluded for hr_admin per Step 20b Amendment B) */}
          {!isHrAdmin && (
            <Card className="flex flex-col justify-between" data-testid="dashboard-projects-card">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base font-semibold flex items-center gap-2">
                    <FolderKanban className="h-4 w-4 text-primary" />
                    {t('dashboard.myProjects')}
                  </CardTitle>
                  <Button
                    variant="ghost"
                    onClick={() => navigate('/admin/projects')}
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
                    title={t('dashboard.noProjects')}
                    description={t('projects.emptyAdminDesc')}
                    className="border-dashed shadow-none py-6"
                  />
                ) : (
                  <div className="space-y-2">
                    {recentProjects.map((project) => (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => navigate(`/admin/projects/${project.id}`)}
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
          )}
        </div>

        {/* Right Column */}
        <div className="space-y-[18px] min-w-0">
          {/* Blue Details Card */}
          <section
            aria-label={t('profile.cardAriaLabel', { defaultValue: 'Profile' })}
            className="rounded-[6px] bg-imac-primary text-white p-5"
          >
            <h2 className="text-xs font-bold uppercase tracking-[1px] text-white/95 mb-3">
              {t('profile.detailsTitle', { defaultValue: 'DETAILS' })}
            </h2>
            <div className="text-[18px] font-extrabold text-white pb-3 border-b border-[#6fa7d6] break-words">
              {myProfile?.department || notAdded}
            </div>
            <dl className="grid grid-cols-2 gap-3.5 mt-3.5 text-[13px]">
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase text-white/85">
                  {t('profile.fields.jobTitle', { defaultValue: 'JOB TITLE' })}
                </dt>
                <dd className="mt-0.5 font-bold text-white break-words">
                  {myProfile?.jobTitle || notAdded}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase text-white/85">
                  {t('profile.fields.role', { defaultValue: 'ROLE' })}
                </dt>
                <dd className="mt-0.5 font-bold text-white break-words">
                  {roleLabel || notAdded}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase text-white/85">
                  {t('profile.fields.manager', { defaultValue: 'MANAGER' })}
                </dt>
                <dd className="mt-0.5 font-bold text-white break-words">
                  {managerName || notAdded}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase text-white/85">
                  {t('profile.fields.phone', { defaultValue: 'PHONE' })}
                </dt>
                <dd className="mt-0.5 font-bold text-white break-words">
                  {myProfile?.phone || notAdded}
                </dd>
              </div>
            </dl>
            {user && (
              <div className="mt-4 pt-3 border-t border-[#6fa7d6]">
                <EmployeePhotoControl
                  targetId="me"
                  name={user.displayName || user.username}
                  photoUrl={myProfileQuery.data?.user?.photoUrl ?? user.photoUrl ?? null}
                  variant="onPrimary"
                />
              </div>
            )}
          </section>

          {/* Solid Orange Notifications Card */}
          <section
            aria-label={t('dashboard.notificationsPanel.title', {
              defaultValue: 'Notifications',
            })}
            className="rounded-[6px] bg-[#f39a32] text-[#23160a] p-[16px_18px]"
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-xs font-extrabold uppercase tracking-[1px] text-[#23160a]">
                {t('dashboard.notificationsPanel.uppercaseTitle', {
                  defaultValue: 'NOTIFICATIONS',
                })}
              </h2>
              {isNotificationsLive && (
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#23160a]">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#23160a]" />
                  {t('dashboard.notificationsPanel.live', { defaultValue: 'Live' })}
                </span>
              )}
            </div>

            {notifActionError && (
              <div className="mb-2 rounded border border-[#23160a]/30 bg-white/40 px-2.5 py-1.5 text-xs font-semibold text-[#23160a]">
                {notifActionError}
              </div>
            )}

            {notificationsQuery.isLoading ? (
              <div className="flex items-center justify-center py-6 text-[#23160a]">
                <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                <span className="text-xs font-semibold">{t('common.loading')}</span>
              </div>
            ) : notificationsQuery.isError ? (
              <div className="space-y-2 py-2 text-xs text-[#23160a]">
                <p className="font-semibold">{t('common.error')}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void notificationsQuery.refetch()}
                  className="min-h-[36px] gap-1.5 border-[#23160a]/40 bg-white/80 text-[#23160a] hover:bg-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('common.retry')}
                </Button>
              </div>
            ) : unreadItems.length === 0 ? (
              <div className="py-4 border-t border-[#b96f16] text-xs font-semibold text-[#23160a]">
                {t('dashboard.notificationsPanel.empty', {
                  defaultValue: "You're all caught up — no unread notifications.",
                })}
              </div>
            ) : (
              <div>
                {unreadItems.map((item) => {
                  const message = notificationText(item, t);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleNotificationClick(item)}
                      className="block w-full py-2 border-t border-[#b96f16] text-left hover:bg-black/5 transition-colors"
                    >
                      <span className="block text-[13px] font-bold text-[#23160a] line-clamp-2">
                        {message}
                      </span>
                      <span className="block text-[11px] font-semibold text-[#23160a]/85 mt-0.5">
                        {formatDateTimeDisplay(item.createdAt)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => navigate('/admin/notifications')}
              className="flex w-full items-center min-h-[44px] border-t border-[#b96f16] text-[13px] font-extrabold text-[#23160a] hover:underline"
            >
              {t('dashboard.notificationsPanel.viewAll', {
                defaultValue: 'View all notifications',
              })}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
