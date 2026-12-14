import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  FolderKanban,
  Users,
  Briefcase,
  BookUser,
  Settings,
  FileText,
  ClipboardList,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  Clock,
  CheckSquare,
  FileSpreadsheet,
  BarChart3,
  Bell,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.js';
import { PortalShell } from './PortalShell.js';

export function AdminLayout() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();

  const isSystemAdmin = user?.systemRole === 'system_admin';

  const navItems = [
    {
      to: '/admin',
      label: t('nav.dashboard'),
      icon: LayoutDashboard,
      end: true,
      visible: true,
    },
    {
      to: '/admin/users',
      label: t('nav.users'),
      icon: Users,
      end: false,
      visible: true,
    },
    {
      to: '/admin/work-roles',
      label: t('nav.workRoles'),
      icon: Briefcase,
      end: false,
      visible: isSystemAdmin,
    },
    {
      to: '/admin/projects',
      label: t('nav.projects'),
      icon: FolderKanban,
      end: false,
      visible: isSystemAdmin,
    },
    {
      to: '/admin/directory',
      label: t('nav.directory'),
      icon: BookUser,
      end: false,
      visible: true,
    },
    {
      to: '/admin/work-log',
      label: t('nav.workLogDaily'),
      icon: ClipboardList,
      end: true,
      visible: true,
    },
    {
      to: '/admin/work-log/history',
      label: t('nav.workLogHistory'),
      icon: Calendar,
      end: false,
      visible: true,
    },
    {
      to: '/admin/work-log/export',
      label: t('nav.workLogExport'),
      icon: FileSpreadsheet,
      end: false,
      visible: true,
    },
    {
      to: '/admin/leave',
      label: t('nav.myLeave'),
      icon: CalendarDays,
      end: true,
      visible: true,
    },
    {
      to: '/admin/leave-approvals',
      label: t('nav.leaveApprovals'),
      icon: CalendarCheck,
      end: false,
      visible: isSystemAdmin,
    },
    {
      to: '/admin/leave-policies',
      label: t('nav.leavePolicies'),
      icon: CalendarOff,
      end: false,
      visible: true,
    },
    {
      to: '/admin/leave-calendar',
      label: t('nav.teamCalendar'),
      icon: CalendarDays,
      end: false,
      visible: true,
    },
    {
      to: '/admin/leave-report',
      label: t('nav.leaveReport'),
      icon: BarChart3,
      end: false,
      visible: true,
    },
    {
      to: '/admin/overtime',
      label: t('nav.myOvertime'),
      icon: Clock,
      end: true,
      visible: true,
    },
    {
      to: '/admin/overtime-approvals',
      label: t('nav.overtimeApprovals'),
      icon: CheckSquare,
      end: false,
      visible: true,
    },
    {
      to: '/admin/overtime-report',
      label: t('nav.overtimeReport'),
      icon: BarChart3,
      end: false,
      visible: true,
    },
    {
      to: '/admin/notifications',
      label: t('nav.notifications'),
      icon: Bell,
      end: false,
      visible: true,
    },
    {
      to: '/admin/settings',
      label: t('nav.settings'),
      icon: Settings,
      end: false,
      visible: isSystemAdmin,
    },
    {
      to: '/admin/audit-log',
      label: t('nav.auditLog'),
      icon: FileText,
      end: false,
      visible: isSystemAdmin,
    },
  ].filter((item) => item.visible);

  const currentNav = navItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
  );
  const pageTitle = currentNav ? currentNav.label : t('nav.dashboard');

  return <PortalShell navItems={navItems} pageTitle={pageTitle} />;
}

export const getAdminNavItems = (isSystemAdmin = true) => [
  { to: '/admin', end: true, visible: true },
  { to: '/admin/users', end: false, visible: true },
  { to: '/admin/work-roles', end: false, visible: isSystemAdmin },
  { to: '/admin/projects', end: false, visible: isSystemAdmin },
  { to: '/admin/directory', end: false, visible: true },
  { to: '/admin/work-log', end: true, visible: true },
  { to: '/admin/work-log/history', end: false, visible: true },
  { to: '/admin/work-log/export', end: false, visible: true },
  { to: '/admin/leave', end: true, visible: true },
  { to: '/admin/leave-approvals', end: false, visible: isSystemAdmin },
  { to: '/admin/leave-policies', end: false, visible: true },
  { to: '/admin/leave-calendar', end: false, visible: true },
  { to: '/admin/leave-report', end: false, visible: true },
  { to: '/admin/overtime', end: true, visible: true },
  { to: '/admin/overtime-approvals', end: false, visible: true },
  { to: '/admin/overtime-report', end: false, visible: true },
  { to: '/admin/notifications', end: false, visible: true },
  { to: '/admin/settings', end: false, visible: isSystemAdmin },
  { to: '/admin/audit-log', end: false, visible: isSystemAdmin },
];
