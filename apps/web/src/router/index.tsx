import { createBrowserRouter, createMemoryRouter, Navigate, useParams, type RouteObject } from 'react-router-dom';

import { useAuth } from '../hooks/useAuth.js';
import { Spinner } from '../components/layout/Spinner.js';
import { ProtectedRoute } from '../components/layout/ProtectedRoute.js';
import { AdminLayout } from '../components/layout/AdminLayout.js';
import { EmployeeLayout } from '../components/layout/EmployeeLayout.js';

import { LoginPage } from '../pages/auth/LoginPage.js';
import { ChangePasswordPage } from '../pages/auth/ChangePasswordPage.js';
import { AdminDashboardPage } from '../pages/dashboard/AdminDashboardPage.js';
import { EmployeeDashboardPage } from '../pages/dashboard/EmployeeDashboardPage.js';
import { UsersListPage } from '../pages/admin/UsersListPage.js';
import { WorkRolesPage } from '../pages/admin/WorkRolesPage.js';
import { EmployeeWorkRolesPage } from '../pages/admin/EmployeeWorkRolesPage.js';
import { WorkLogSettingsPage } from '../pages/admin/WorkLogSettingsPage.js';
import { LeavePoliciesPage } from '../pages/admin/LeavePoliciesPage.js';
import { MyLeavePage } from '../pages/leave/MyLeavePage.js';
import { LeaveApprovalsPage } from '../pages/leave/LeaveApprovalsPage.js';
import { TeamCalendarPage } from '../pages/leave/TeamCalendarPage.js';
import { LeaveReportPage } from '../pages/leave/LeaveReportPage.js';
import { MyOvertimePage } from '../pages/overtime/MyOvertimePage.js';
import { OvertimeApprovalsPage } from '../pages/overtime/OvertimeApprovalsPage.js';
import { OvertimeReportPage } from '../pages/overtime/OvertimeReportPage.js';
import { AuditLogPage } from '../pages/admin/AuditLogPage.js';
import { NotificationsPage } from '../pages/notifications/NotificationsPage.js';
import { getNotificationsRedirectPath } from '../lib/notificationsHelpers.js';
import { DirectoryPage } from '../pages/directory/DirectoryPage.js';
import { ProjectListPage } from '../pages/projects/ProjectListPage.js';
import { ProjectDetailPage } from '../pages/projects/ProjectDetailPage.js';
import { TaskDetailPage } from '../pages/projects/TaskDetailPage.js';
import { DailyWorkLogPage } from '../pages/workLogs/DailyWorkLogPage.js';
import { WorkLogHistoryPage } from '../pages/workLogs/WorkLogHistoryPage.js';
import { WorkLogExportPage } from '../pages/workLogs/WorkLogExportPage.js';
import { NotFoundPage } from '../pages/errors/NotFoundPage.js';

function RootRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (['system_admin', 'hr_admin'].includes(user.systemRole)) {
    return <Navigate to="/admin" replace />;
  }
  return <Navigate to="/employee" replace />;
}

function RoleBasedDashboard() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (['system_admin', 'hr_admin'].includes(user.systemRole)) {
    return <AdminDashboardPage />;
  }
  return <EmployeeDashboardPage />;
}

function WorkLogRedirect({ subpath = '' }: { subpath?: string }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  const base = ['system_admin', 'hr_admin'].includes(user.systemRole)
    ? '/admin/work-log'
    : '/employee/work-log';
  const target = subpath ? `${base}/${subpath}` : base;
  return <Navigate to={target} replace />;
}


export function getProjectsRedirectPath(systemRole?: string, subpath = ''): string {
  if (systemRole === 'system_admin') {
    return subpath ? `/admin/projects/${subpath}` : '/admin/projects';
  }
  if (systemRole === 'hr_admin') {
    return '/admin';
  }
  const base = '/employee/projects';
  return subpath ? `${base}/${subpath}` : base;
}

function ProjectsRedirect({ subpath = '' }: { subpath?: string }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  const target = getProjectsRedirectPath(user.systemRole, subpath);
  return <Navigate to={target} replace />;
}

function ProjectParamRedirect() {
  const { id } = useParams<{ id: string }>();
  return <ProjectsRedirect subpath={id} />;
}

function TaskParamRedirect() {
  const { id, taskId } = useParams<{ id: string; taskId: string }>();
  return <ProjectsRedirect subpath={`${id}/tasks/${taskId}`} />;
}

function NotificationsRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={getNotificationsRedirectPath(user.systemRole)} replace />;
}

function LeaveRedirect({ subpath = '' }: { subpath?: string }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (subpath === 'leave-approvals') {
    const target =
      user.systemRole === 'system_admin'
        ? '/admin/leave-approvals'
        : user.systemRole === 'hr_admin'
          ? '/admin'
          : '/employee';
    return <Navigate to={target} replace />;
  }
  if (subpath === 'leave-report') {
    const target = ['system_admin', 'hr_admin'].includes(user.systemRole)
      ? '/admin/leave-report'
      : user.systemRole === 'project_manager'
        ? '/employee/leave-report'
        : '/employee';
    return <Navigate to={target} replace />;
  }
  const base = ['system_admin', 'hr_admin'].includes(user.systemRole)
    ? '/admin'
    : '/employee';
  const target = subpath ? `${base}/${subpath}` : `${base}/leave`;
  return <Navigate to={target} replace />;
}

function OvertimeRedirect({ subpath = '' }: { subpath?: string }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (subpath === 'overtime-report') {
    const target = ['system_admin', 'hr_admin'].includes(user.systemRole)
      ? '/admin/overtime-report'
      : user.systemRole === 'project_manager'
        ? '/employee/overtime-report'
        : '/employee';
    return <Navigate to={target} replace />;
  }
  const base = ['system_admin', 'hr_admin'].includes(user.systemRole)
    ? '/admin'
    : '/employee';
  const target = subpath ? `${base}/${subpath}` : `${base}/overtime`;
  return <Navigate to={target} replace />;
}

export const routes: RouteObject[] = [
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    element: <ProtectedRoute requirePasswordChanged={false} />,
    children: [
      {
        path: '/change-password',
        element: <ChangePasswordPage />,
      },
    ],
  },
  {
    path: '/',
    element: <ProtectedRoute requirePasswordChanged={true} />,
    children: [
      {
        index: true,
        element: <RootRedirect />,
      },
      {
        path: 'dashboard',
        element: <RoleBasedDashboard />,
      },
      {
        path: 'projects',
        element: <ProjectsRedirect />,
      },
      {
        path: 'projects/:id',
        element: <ProjectParamRedirect />,
      },
      {
        path: 'projects/:id/tasks/:taskId',
        element: <TaskParamRedirect />,
      },
      {
        path: 'work-log',
        element: <WorkLogRedirect />,
      },
      {
        path: 'work-log/history',
        element: <WorkLogRedirect subpath="history" />,
      },
      {
        path: 'work-log/export',
        element: <WorkLogRedirect subpath="export" />,
      },
      {
        path: 'notifications',
        element: <NotificationsRedirect />,
      },
      {
        path: 'leave',
        element: <LeaveRedirect />,
      },
      {
        path: 'leave-approvals',
        element: <LeaveRedirect subpath="leave-approvals" />,
      },
      {
        path: 'leave-calendar',
        element: <LeaveRedirect subpath="leave-calendar" />,
      },
      {
        path: 'leave-report',
        element: <LeaveRedirect subpath="leave-report" />,
      },
      {
        path: 'overtime',
        element: <OvertimeRedirect />,
      },
      {
        path: 'overtime-approvals',
        element: <OvertimeRedirect subpath="overtime-approvals" />,
      },
      {
        path: 'overtime-report',
        element: <OvertimeRedirect subpath="overtime-report" />,
      },
      {
        path: 'admin',
        element: (
          <ProtectedRoute allowedRoles={['system_admin', 'hr_admin']} />
        ),
        children: [
          {
            element: <AdminLayout />,
            children: [
              {
                index: true,
                element: <AdminDashboardPage />,
              },
              {
                path: 'users',
                element: <UsersListPage />,
              },
              {
                element: <ProtectedRoute allowedRoles={['system_admin']} />,
                children: [
                  {
                    path: 'users/:userId/work-roles',
                    element: <EmployeeWorkRolesPage />,
                  },
                  {
                    path: 'work-roles',
                    element: <WorkRolesPage />,
                  },
                  {
                    path: 'work-roles/assign/:userId',
                    element: <EmployeeWorkRolesPage />,
                  },
                  {
                    path: 'projects',
                    element: <ProjectListPage />,
                  },
                  {
                    path: 'projects/:id',
                    element: <ProjectDetailPage />,
                  },
                  {
                    path: 'projects/:id/tasks/:taskId',
                    element: <TaskDetailPage />,
                  },
                  {
                    path: 'leave-approvals',
                    element: <LeaveApprovalsPage />,
                  },
                ],
              },
              {
                path: 'directory',
                element: <DirectoryPage />,
              },
              {
                path: 'work-log',
                element: <DailyWorkLogPage />,
              },
              {
                path: 'work-log/history',
                element: <WorkLogHistoryPage />,
              },
              {
                path: 'work-log/export',
                element: <WorkLogExportPage />,
              },
              {
                path: 'leave',
                element: <MyLeavePage />,
              },
              {
                path: 'leave-calendar',
                element: <TeamCalendarPage />,
              },
              {
                path: 'overtime',
                element: <MyOvertimePage />,
              },
              {
                path: 'overtime-approvals',
                element: <OvertimeApprovalsPage />,
              },
              {
                path: 'leave-policies',
                element: <LeavePoliciesPage />,
              },
              {
                path: 'leave-report',
                element: <LeaveReportPage />,
              },
              {
                path: 'overtime-report',
                element: <OvertimeReportPage />,
              },
              {
                path: 'notifications',
                element: <NotificationsPage />,
              },
              {
                path: 'settings',
                element: <ProtectedRoute allowedRoles={['system_admin']} />,
                children: [
                  {
                    index: true,
                    element: <WorkLogSettingsPage />,
                  },
                ],
              },
              {
                path: 'audit-log',
                element: <ProtectedRoute allowedRoles={['system_admin']} />,
                children: [
                  {
                    index: true,
                    element: <AuditLogPage />,
                  },
                ],
              },
              {
                path: '*',
                element: <NotFoundPage />,
              },
            ],
          },
        ],
      },
      {
        path: 'employee',
        element: (
          <ProtectedRoute
            allowedRoles={['employee', 'project_manager', 'viewer']}
          />
        ),
        children: [
          {
            element: <EmployeeLayout />,
            children: [
              {
                index: true,
                element: <EmployeeDashboardPage />,
              },
              {
                path: 'projects',
                element: <ProjectListPage />,
              },
              {
                path: 'projects/:id',
                element: <ProjectDetailPage />,
              },
              {
                path: 'projects/:id/tasks/:taskId',
                element: <TaskDetailPage />,
              },
              {
                path: 'directory',
                element: <DirectoryPage />,
              },
              {
                element: <ProtectedRoute allowedRoles={['employee', 'project_manager']} />,
                children: [
                  {
                    path: 'work-log',
                    element: <DailyWorkLogPage />,
                  },
                  {
                    path: 'work-log/history',
                    element: <WorkLogHistoryPage />,
                  },
                  {
                    path: 'work-log/export',
                    element: <WorkLogExportPage />,
                  },
                  {
                    path: 'leave',
                    element: <MyLeavePage />,
                  },
                  {
                    path: 'leave-calendar',
                    element: <TeamCalendarPage />,
                  },
                  {
                    path: 'overtime',
                    element: <MyOvertimePage />,
                  },
                  {
                    path: 'overtime-approvals',
                    element: <OvertimeApprovalsPage />,
                  },
                ],
              },
              {
                element: <ProtectedRoute allowedRoles={['project_manager']} />,
                children: [
                  {
                    path: 'leave-report',
                    element: <LeaveReportPage />,
                  },
                  {
                    path: 'overtime-report',
                    element: <OvertimeReportPage />,
                  },
                ],
              },
              {
                path: 'notifications',
                element: <NotificationsPage />,
              },
              {
                path: '*',
                element: <NotFoundPage />,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
];

export const router = typeof document !== 'undefined'
  ? createBrowserRouter(routes)
  : createMemoryRouter(routes);
