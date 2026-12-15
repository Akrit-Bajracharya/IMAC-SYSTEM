import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  FolderKanban,
  BookUser,
  ClipboardList,
  Calendar,
  FileSpreadsheet,
  Clock,
  CheckSquare,
  CalendarDays,
  BarChart3,
  Bell,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { PortalShell } from './PortalShell.js';

export function EmployeeLayout() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const isViewer = user?.systemRole === 'viewer';
  const isProjectManager = user?.systemRole === 'project_manager';

  const navItems = [
    {
      to: '/employee',
      label: t('nav.dashboard'),
      icon: LayoutDashboard,
      end: true,
    },
    {
      to: '/employee/projects',
      label: t('nav.projects'),
      icon: FolderKanban,
      end: false,
    },
    {
      to: '/employee/directory',
      label: t('nav.directory'),
      icon: BookUser,
      end: false,
    },
    {
      to: '/employee/work-log',
      label: t('nav.workLogDaily'),
      icon: ClipboardList,
      end: true,
      visible: !isViewer,
    },
    {
      to: '/employee/work-log/history',
      label: t('nav.workLogHistory'),
      icon: Calendar,
      end: false,
      visible: !isViewer,
    },
    {
      to: '/employee/work-log/export',
      label: t('nav.workLogExport'),
      icon: FileSpreadsheet,
      end: false,
      visible: !isViewer,
    },
    {
      to: '/employee/notifications',
      label: t('nav.notifications'),
      icon: Bell,
      end: false,
    },
    {
      to: '/employee/leave',
      label: t('nav.myLeave'),
      icon: CalendarDays,
      end: true,
      visible: !isViewer,
    },
    {
      to: '/employee/leave-calendar',
      label: t('nav.teamCalendar'),
      icon: CalendarDays,
      end: false,
      visible: !isViewer,
    },
    {
      to: '/employee/overtime',
      label: t('nav.myOvertime'),
      icon: Clock,
      end: true,
      visible: !isViewer,
    },
    {
      to: '/employee/overtime-approvals',
      label: t('nav.overtimeApprovals'),
      icon: CheckSquare,
      end: false,
      visible: !isViewer,
    },
    {
      to: '/employee/leave-report',
      label: t('nav.leaveReport'),
      icon: BarChart3,
      end: false,
      visible: isProjectManager,
    },
    {
      to: '/employee/overtime-report',
      label: t('nav.overtimeReport'),
      icon: BarChart3,
      end: false,
      visible: isProjectManager,
    },
  ];

  const visibleNavItems = navItems.filter((item: any) => item.visible !== false);

  const currentNav = visibleNavItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
  );
  const pageTitle = currentNav ? currentNav.label : t('nav.dashboard');

  return <PortalShell navItems={visibleNavItems} pageTitle={pageTitle} />;
}

export const getEmployeeNavItems = (systemRole = 'employee') => {
  const isViewer = systemRole === 'viewer';
  const isProjectManager = systemRole === 'project_manager';
  return [
    { to: '/employee', end: true, visible: true },
    { to: '/employee/projects', end: false, visible: true },
    { to: '/employee/directory', end: false, visible: true },
    { to: '/employee/work-log', end: true, visible: !isViewer },
    { to: '/employee/work-log/history', end: false, visible: !isViewer },
    { to: '/employee/work-log/export', end: false, visible: !isViewer },
    { to: '/employee/notifications', end: false, visible: true },
    { to: '/employee/leave', end: true, visible: !isViewer },
    { to: '/employee/leave-calendar', end: false, visible: !isViewer },
    { to: '/employee/overtime', end: true, visible: !isViewer },
    { to: '/employee/overtime-approvals', end: false, visible: !isViewer },
    { to: '/employee/leave-report', end: false, visible: isProjectManager },
    { to: '/employee/overtime-report', end: false, visible: isProjectManager },
  ];
};
