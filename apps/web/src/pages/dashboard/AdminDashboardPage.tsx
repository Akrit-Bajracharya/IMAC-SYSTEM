import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Users,
  Briefcase,
  FolderKanban,
  BookUser,
  ClipboardList,
  Settings,
  Clock,
  ChevronRight,
  ShieldAlert,
  AlertCircle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { fetchEmployeeDetails } from '../../api/directory.js';
import { fetchWorkLogByDate, getWorkLogErrorInfo } from '../../api/workLogs.js';
import { fetchProjects } from '../../api/projects.js';
import { fetchDashboardSummary } from '../../api/dashboard.js';
import { dashboardKeys } from '../../lib/dashboardHelpers.js';
import { getKathmanduToday, formatDateDisplay } from '../../lib/dateUtils.js';
import { DashboardSummarySection } from '../../components/dashboard/DashboardSummarySection.js';
import { ProfileCard } from '../../components/common/ProfileCard.js';
import { StatRing } from '../../components/common/StatRing.js';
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
import type { WorkLogDayResponse, ProjectListResponse } from '../../types/index.js';

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();

  const today = getKathmanduToday();
  const isHrAdmin = user?.systemRole === 'hr_admin';

  const myProfileQuery = useQuery({
    queryKey: ['employees', 'me', user?.id],
    queryFn: () => fetchEmployeeDetails('me'),
    enabled: Boolean(user?.id),
  });

  // 0. Fetch Role-Scoped Dashboard Summary
  const summaryQuery = useQuery({
    queryKey: dashboardKeys.summary(user?.id),
    queryFn: fetchDashboardSummary,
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

  const recentProjects = projectsData?.items?.slice(0, 5) || [];

  const quickLinks = [
    {
      to: '/admin/users',
      label: t('dashboard.links.users'),
      icon: Users,
      desc: t('admin.users.pageSubtitle', { defaultValue: 'Manage staff accounts' }),
    },
    ...(!isHrAdmin
      ? [
          {
            to: '/admin/work-roles',
            label: t('dashboard.links.workRoles'),
            icon: Briefcase,
            desc: t('admin.workRoles.pageSubtitle', { defaultValue: 'Operational roles catalog' }),
          },
          {
            to: '/admin/projects',
            label: t('dashboard.links.projects'),
            icon: FolderKanban,
            desc: t('projects.subtitle', { defaultValue: 'Track project initiatives' }),
          },
        ]
      : []),
    {
      to: '/admin/directory',
      label: t('dashboard.links.directory'),
      icon: BookUser,
      desc: t('directory.pageSubtitle', { defaultValue: 'Company staff directory' }),
    },
    {
      to: '/admin/work-log',
      label: t('dashboard.links.workLog'),
      icon: ClipboardList,
      desc: t('workLog.daily.subtitle', { defaultValue: 'Submit shift work hours' }),
    },
    ...(!isHrAdmin
      ? [
          {
            to: '/admin/settings',
            label: t('dashboard.links.settings'),
            icon: Settings,
            desc: t('admin.settings.pageSubtitle', { defaultValue: 'Organization policies' }),
          },
        ]
      : []),
  ];

  const myProfile = myProfileQuery.data?.employeeProfile ?? null;
  const roleLabel = user
    ? t(`roles.${user.systemRole}`, { defaultValue: user.systemRole })
    : '';

  const summary = summaryQuery.data;
  const pendingLeaveCount =
    summary && (summary.role === 'system_admin' || summary.role === 'hr_admin')
      ? summary.leaveRequestsAwaitingMyDecision ?? 0
      : 0;
  const pendingOtCount =
    summary && (summary.role === 'system_admin' || summary.role === 'hr_admin')
      ? summary.overtimeRequestsAwaitingMyDecision ?? 0
      : 0;
  const onLeaveTodayCount =
    summary && (summary.role === 'system_admin' || summary.role === 'hr_admin')
      ? summary.peopleOnApprovedLeaveToday ?? 0
      : 0;

  return (
    <div className="space-y-6" data-testid="dashboard-page">
      {/* Header Greeting */}
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          {t('dashboard.greeting', { name: user?.displayName || user?.username || '' })}
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t('dashboard.subtitle')}
        </p>
      </div>

      {/* Main 2-column prototype grid: ProfileCard + Rings/Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-[300px_1fr] gap-5 items-start">
        <ProfileCard
          name={user?.displayName || user?.username || ''}
          roleLabel={roleLabel}
          jobTitle={myProfile?.jobTitle}
          department={myProfile?.department}
          managerName={myProfileQuery.data?.manager?.displayName ?? null}
          phone={myProfile?.phone ?? null}
        />

        <div className="space-y-5 min-w-0">
          {summary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!isHrAdmin && (
                <StatRing
                  valueText={String(pendingLeaveCount)}
                  label={t('dashboard.summary.cards.leaveRequestsAwaitingMyDecision')}
                  percent={pendingLeaveCount > 0 ? 60 : 0}
                  tone="warn"
                  onClick={() => navigate('/admin/leave-approvals')}
                />
              )}
              <StatRing
                valueText={String(pendingOtCount)}
                label={t('dashboard.summary.cards.overtimeRequestsAwaitingMyDecision')}
                percent={pendingOtCount > 0 ? 60 : 0}
                tone="primary"
                onClick={() => navigate('/admin/overtime-approvals')}
              />
              <StatRing
                valueText={String(onLeaveTodayCount)}
                label={t('dashboard.summary.cards.peopleOnApprovedLeaveToday')}
                percent={onLeaveTodayCount > 0 ? 45 : 0}
                tone="teal"
                onClick={() => navigate('/admin/leave-calendar')}
              />
            </div>
          )}

          {/* Role-Scoped Summary Cards */}
          <DashboardSummarySection
            data={summaryQuery.data}
            expectedRole={user?.systemRole}
            isLoading={summaryQuery.isLoading}
            error={summaryQuery.error}
            onRetry={() => {
              void summaryQuery.refetch();
            }}
          />
        </div>
      </div>

      {/* Main Grid: Work Log Card & Projects Card (Projects hidden for hr_admin) */}
      <div className={isHrAdmin ? 'grid grid-cols-1 gap-6' : 'grid grid-cols-1 lg:grid-cols-2 gap-6'}>
        {/* Today's Work Log Card */}
        <Card className="flex flex-col justify-between" data-testid="dashboard-worklog-card">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                {t('dashboard.todayWorkLog')}
              </CardTitle>
              <span className="text-xs text-muted-foreground font-semibold">
                {t('dashboard.todayDate', { date: formatDateDisplay(today) })}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 flex-1 flex flex-col justify-between">
            {summaryQuery.isLoading || isLoadingLog ? (
              <div className="flex items-center justify-center p-8 text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin mr-2" />
                <span className="text-xs">{t('common.loading')}</span>
              </div>
            ) : isNoEmployeeProfile ? (
              <div className="rounded-xl p-4 bg-muted/40 border text-xs space-y-1.5" data-testid="dashboard-worklog-noprofile">
                <div className="font-bold flex items-center gap-1.5 text-foreground">
                  <ShieldAlert className="h-4 w-4 text-primary" />
                  {t('dashboard.noProfileTitle')}
                </div>
                <p className="text-muted-foreground leading-relaxed">
                  {t('dashboard.noProfileDesc')}
                </p>
              </div>
            ) : summaryQuery.error || logError ? (
              <div className="rounded-xl p-4 bg-destructive/10 border border-destructive/20 text-xs space-y-2">
                <div className="font-bold flex items-center gap-1.5 text-destructive">
                  <AlertCircle className="h-4 w-4" />
                  {getWorkLogErrorInfo(logError ?? summaryQuery.error).code === 'network_error'
                    ? t('common.networkError')
                    : t('dashboard.logLoadError')}
                </div>
                <p className="text-muted-foreground leading-relaxed">
                  {getWorkLogErrorInfo(logError ?? summaryQuery.error).code === 'network_error'
                    ? t('common.networkErrorDesc')
                    : t('dashboard.logLoadErrorDesc')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (summaryQuery.error) void summaryQuery.refetch();
                    else void refetchLog();
                  }}
                  className="gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('common.retry')}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3.5 rounded-xl bg-muted/30 border">
                  <div>
                    <div className="text-xs text-muted-foreground">{t('workLog.daily.statusBadge')}</div>
                    <div className="mt-1">
                      {logData?.workLog ? (
                        <WorkLogStatusBadge status={logData.workLog.status} />
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-muted text-muted-foreground border">
                          {t('dashboard.notStarted')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-muted-foreground">{t('workLog.daily.totalHours')}</div>
                    <div className="text-sm font-extrabold font-mono text-primary mt-1">
                      {t('dashboard.hoursLogged', {
                        logged: logData?.totalHours ?? 0,
                        expected: logData?.standardShiftHours ?? 8,
                      })}
                    </div>
                  </div>
                </div>

                <Button
                  onClick={() => navigate('/admin/work-log')}
                  className="w-full flex items-center justify-center gap-2 rounded-full"
                  size="sm"
                >
                  <ClipboardList className="h-4 w-4" />
                  {t('dashboard.openWorkLog')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* My Projects Card (excluded for hr_admin per Step 20b Amendment B) */}
        {!isHrAdmin && (
          <Card className="flex flex-col justify-between" data-testid="dashboard-projects-card">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-extrabold flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-primary" />
                  {t('dashboard.myProjects')}
                </CardTitle>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate('/admin/projects')}
                  className="text-xs h-7 px-2 rounded-full"
                >
                  {t('dashboard.viewAllProjects')}
                  <ArrowRight className="h-3 w-3 ml-1" />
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
                      className="w-full text-left flex items-center justify-between p-3 rounded-xl border bg-card hover:border-primary/40 hover:bg-accent/40 transition text-xs"
                    >
                      <div className="space-y-0.5 truncate mr-3">
                        <div className="font-bold text-foreground truncate">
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

      {/* Quick Actions Section */}
      <div className="space-y-3">
        <h2 className="text-xs font-extrabold tracking-wider uppercase text-muted-foreground">
          {t('dashboard.quickLinks')}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {quickLinks.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.to}
                type="button"
                onClick={() => navigate(item.to)}
                className="text-left flex items-center justify-between p-4 rounded-[18px] border border-imac-border bg-card shadow-imac hover:border-primary/40 transition group"
              >
                <div className="flex items-center gap-3 truncate">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 group-hover:bg-primary group-hover:text-white transition">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="truncate">
                    <div className="font-bold text-xs text-foreground group-hover:text-primary transition truncate">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {item.desc}
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground shrink-0 ml-2" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
