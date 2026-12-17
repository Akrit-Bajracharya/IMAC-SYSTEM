import { describe, it, expect } from 'vitest';
import { matchRoutes } from 'react-router-dom';
import { routes, getDashboardRedirectPath, getProjectsRedirectPath } from '../index.js';
import { ProtectedRoute } from '../../components/layout/ProtectedRoute.js';
import { getTaskDetailPath } from '../../lib/taskLinks.js';
import { getAdminNavItems } from '../../components/layout/AdminLayout.js';
import { getEmployeeNavItems } from '../../components/layout/EmployeeLayout.js';

describe('Web App Route Table and Navigation Integrity Tests', () => {
  // Helper to test if a path matches a real route and not the wildcard catch-all
  function matchConcreteRoute(pathname: string) {
    const matches = matchRoutes(routes, pathname);
    expect(matches, `Expected pathname "${pathname}" to match at least one route`).not.toBeNull();
    expect(matches!.length).toBeGreaterThan(0);

    const leafMatch = matches![matches!.length - 1];
    // Must not be the catch-all '*' 404 route
    expect(leafMatch.route.path, `Route for "${pathname}" resolved to catch-all '*'` ).not.toBe('*');
    return leafMatch;
  }

  describe('1. Sidebar Navigation Links Matching', () => {
    it('every active sidebar link in AdminLayout resolves to a registered concrete route', () => {
      const navItems = getAdminNavItems(true).filter((item) => item.visible !== false);
      expect(navItems.length).toBeGreaterThan(0);

      for (const item of navItems) {
        const leaf = matchConcreteRoute(item.to);
        expect(leaf.route.element, `Sidebar link "${item.to}" has no element attached`).toBeDefined();
      }
    });

    it('every active sidebar link in EmployeeLayout resolves to a registered concrete route', () => {
      const navItems = getEmployeeNavItems().filter((item) => item.visible !== false);
      expect(navItems.length).toBeGreaterThan(0);

      for (const item of navItems) {
        const leaf = matchConcreteRoute(item.to);
        expect(leaf.route.element, `Sidebar link "${item.to}" has no element attached`).toBeDefined();
      }
    });

    it('fails if a path has no matching route and resolves to catch-all * (negative test)', () => {
      const matches = matchRoutes(routes, '/admin/non-existent-subpath-xyz');
      expect(matches).not.toBeNull();
      const leafMatch = matches![matches!.length - 1];
      expect(leafMatch.route.path).toBe('*');
    });
  });

  describe('2. Specific Required Work Log and Settings Routes', () => {
    it('resolves Daily Log, History, Export, Leave Policies, Settings and Audit Log links under Admin', () => {
      matchConcreteRoute('/admin/work-log');
      matchConcreteRoute('/admin/work-log/history');
      matchConcreteRoute('/admin/work-log/export');
      matchConcreteRoute('/admin/leave');
      matchConcreteRoute('/admin/leave-approvals');
      matchConcreteRoute('/admin/leave-policies');
      matchConcreteRoute('/admin/leave-calendar');
      matchConcreteRoute('/admin/leave-report');
      matchConcreteRoute('/admin/overtime');
      matchConcreteRoute('/admin/overtime-approvals');
      matchConcreteRoute('/admin/overtime-report');
      matchConcreteRoute('/admin/settings');
      matchConcreteRoute('/admin/audit-log');
      matchConcreteRoute('/admin/notifications');
    });

    it('resolves Daily Log, History, Export, Leave, and Notifications links under Employee (leave-approvals removed)', () => {
      matchConcreteRoute('/employee/work-log');
      matchConcreteRoute('/employee/work-log/history');
      matchConcreteRoute('/employee/work-log/export');
      matchConcreteRoute('/employee/leave');
      const empLeaveAppMatches = matchRoutes(routes, '/employee/leave-approvals');
      expect(empLeaveAppMatches![empLeaveAppMatches!.length - 1]!.route.path).toBe('*');
      matchConcreteRoute('/employee/leave-calendar');
      matchConcreteRoute('/employee/overtime');
      matchConcreteRoute('/employee/overtime-approvals');
      matchConcreteRoute('/employee/leave-report');
      matchConcreteRoute('/employee/overtime-report');
      matchConcreteRoute('/employee/notifications');
    });

    it('resolves top-level /notifications, /leave, /leave-approvals, /overtime, /overtime-approvals, and report redirects', () => {
      matchConcreteRoute('/notifications');
      matchConcreteRoute('/leave');
      matchConcreteRoute('/leave-approvals');
      matchConcreteRoute('/leave-calendar');
      matchConcreteRoute('/leave-report');
      matchConcreteRoute('/overtime');
      matchConcreteRoute('/overtime-approvals');
      matchConcreteRoute('/overtime-report');
    });

    it('shows leave-approvals ONLY in AdminLayout for system_admin and shows reports for PM in EmployeeLayout only', () => {
      const viewerNav = getEmployeeNavItems('viewer');
      expect(viewerNav.find((i) => i.to === '/employee/leave')?.visible).toBe(false);
      expect(viewerNav.some((i) => i.to === '/employee/leave-approvals')).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/leave-calendar')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/overtime')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/overtime-approvals')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/leave-report')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/overtime-report')?.visible).toBe(false);

      const empNav = getEmployeeNavItems('employee');
      expect(empNav.find((i) => i.to === '/employee/leave')?.visible).toBe(true);
      expect(empNav.some((i) => i.to === '/employee/leave-approvals')).toBe(false);
      expect(empNav.find((i) => i.to === '/employee/leave-calendar')?.visible).toBe(true);
      expect(empNav.find((i) => i.to === '/employee/overtime')?.visible).toBe(true);
      expect(empNav.find((i) => i.to === '/employee/overtime-approvals')?.visible).toBe(true);
      expect(empNav.find((i) => i.to === '/employee/leave-report')?.visible).toBe(false);
      expect(empNav.find((i) => i.to === '/employee/overtime-report')?.visible).toBe(false);

      const pmNav = getEmployeeNavItems('project_manager');
      expect(pmNav.find((i) => i.to === '/employee/leave')?.visible).toBe(true);
      expect(pmNav.some((i) => i.to === '/employee/leave-approvals')).toBe(false);
      expect(pmNav.find((i) => i.to === '/employee/leave-calendar')?.visible).toBe(true);
      expect(pmNav.find((i) => i.to === '/employee/overtime')?.visible).toBe(true);
      expect(pmNav.find((i) => i.to === '/employee/overtime-approvals')?.visible).toBe(true);
      expect(pmNav.find((i) => i.to === '/employee/leave-report')?.visible).toBe(true);
      expect(pmNav.find((i) => i.to === '/employee/overtime-report')?.visible).toBe(true);

      const hrNav = getAdminNavItems(false);
      expect(hrNav.find((i) => i.to === '/admin/leave')?.visible).toBe(true);
      expect(hrNav.find((i) => i.to === '/admin/leave-approvals')?.visible).toBe(false);

      const adminNav = getAdminNavItems(true);
      expect(adminNav.find((i) => i.to === '/admin/leave')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/leave-approvals')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/leave-calendar')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/leave-report')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/overtime')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/overtime-approvals')?.visible).toBe(true);
      expect(adminNav.find((i) => i.to === '/admin/overtime-report')?.visible).toBe(true);
    });
  });

  describe('3. Projects Routes & Row Detail Navigation', () => {
    it('resolves project list and project detail page under /admin', () => {
      const listMatch = matchConcreteRoute('/admin/projects');
      expect(listMatch.route.path).toBe('projects');

      const detailMatch = matchConcreteRoute('/admin/projects/11111111-1111-4111-8111-111111111111');
      expect(detailMatch.route.path).toBe('projects/:id');
    });

    it('resolves project list and project detail page under /employee', () => {
      const listMatch = matchConcreteRoute('/employee/projects');
      expect(listMatch.route.path).toBe('projects');

      const detailMatch = matchConcreteRoute('/employee/projects/22222222-2222-4222-8222-222222222222');
      expect(detailMatch.route.path).toBe('projects/:id');
    });

    it('resolves top-level /projects and /projects/:id redirects', () => {
      const topProjects = matchConcreteRoute('/projects');
      expect(topProjects.route.path).toBe('projects');

      const topProjectDetail = matchConcreteRoute('/projects/33333333-3333-4333-8333-333333333333');
      expect(topProjectDetail.route.path).toBe('projects/:id');
    });
  });

  describe('4. Role Protection & Redirect Resolution (Amendment 3)', () => {
    it('routes system_admin to /admin/projects, hr_admin to /admin, and employee/pm/viewer to /employee/projects', () => {
      expect(getProjectsRedirectPath('system_admin')).toBe('/admin/projects');
      expect(getProjectsRedirectPath('system_admin', 'proj-123')).toBe('/admin/projects/proj-123');

      expect(getProjectsRedirectPath('hr_admin')).toBe('/admin');
      expect(getProjectsRedirectPath('hr_admin', 'proj-123')).toBe('/admin');
      expect(getProjectsRedirectPath('project_manager')).toBe('/employee/projects');
      expect(getProjectsRedirectPath('employee')).toBe('/employee/projects');
      expect(getProjectsRedirectPath('viewer')).toBe('/employee/projects');

      expect(getProjectsRedirectPath('employee', 'proj-456')).toBe('/employee/projects/proj-456');
    });

    it('Step 17: verifies for ALL 5 roles every visible nav item resolves to a route that role is allowed to open', () => {
      function isRoleAllowedOnPath(role: string, pathname: string): boolean {
        const matches = matchRoutes(routes, pathname);
        if (!matches || matches.length === 0) return false;
        const leaf = matches[matches.length - 1]!;
        if (leaf.route.path === '*') return false;

        for (const m of matches) {
          const allowedRoles = (m.route.element as any)?.props?.allowedRoles as
            | string[]
            | undefined;
          if (allowedRoles && !allowedRoles.includes(role)) {
            return false;
          }
        }
        return true;
      }

      // Admin roles
      for (const role of ['system_admin', 'hr_admin'] as const) {
        const navItems = getAdminNavItems(role === 'system_admin').filter(
          (i) => i.visible !== false
        );
        expect(navItems.length).toBeGreaterThan(0);
        for (const item of navItems) {
          expect(
            isRoleAllowedOnPath(role, item.to),
            `Role ${role} sees nav item "${item.to}" but is NOT allowed to open its route`
          ).toBe(true);
        }
      }

      // Non-admin roles
      for (const role of ['project_manager', 'employee', 'viewer'] as const) {
        const navItems = getEmployeeNavItems(role).filter((i) => i.visible !== false);
        expect(navItems.length).toBeGreaterThan(0);
        for (const item of navItems) {
          expect(
            isRoleAllowedOnPath(role, item.to),
            `Role ${role} sees nav item "${item.to}" but is NOT allowed to open its route`
          ).toBe(true);
        }
      }

      // Negative checks: hr_admin does not see & cannot open projects, work-roles, settings, audit-log, leave-approvals, or /employee/projects
      const hrNav = getAdminNavItems(false);
      expect(hrNav.find((i) => i.to === '/admin/projects')?.visible).toBe(false);
      expect(hrNav.find((i) => i.to === '/admin/work-roles')?.visible).toBe(false);
      expect(hrNav.find((i) => i.to === '/admin/settings')?.visible).toBe(false);
      expect(hrNav.find((i) => i.to === '/admin/audit-log')?.visible).toBe(false);
      expect(hrNav.find((i) => i.to === '/admin/leave-approvals')?.visible).toBe(false);
      expect(isRoleAllowedOnPath('hr_admin', '/admin/projects')).toBe(false);
      expect(isRoleAllowedOnPath('hr_admin', '/admin/work-roles')).toBe(false);
      expect(isRoleAllowedOnPath('hr_admin', '/admin/leave-approvals')).toBe(false);
      expect(isRoleAllowedOnPath('hr_admin', '/employee/projects')).toBe(false);
      expect(isRoleAllowedOnPath('project_manager', '/admin/leave-approvals')).toBe(false);
      expect(isRoleAllowedOnPath('project_manager', '/employee/leave-approvals')).toBe(false);
      expect(isRoleAllowedOnPath('employee', '/admin/leave-approvals')).toBe(false);
      expect(isRoleAllowedOnPath('employee', '/employee/leave-approvals')).toBe(false);

      // Viewer does not see & cannot open work-log, leave, or overtime routes
      const viewerNav = getEmployeeNavItems('viewer');
      expect(viewerNav.find((i) => i.to === '/employee/work-log')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/work-log/history')?.visible).toBe(false);
      expect(viewerNav.find((i) => i.to === '/employee/work-log/export')?.visible).toBe(false);
      expect(isRoleAllowedOnPath('viewer', '/employee/work-log')).toBe(false);
      expect(isRoleAllowedOnPath('viewer', '/employee/leave')).toBe(false);
      expect(isRoleAllowedOnPath('viewer', '/employee/leave-report')).toBe(false);
      expect(isRoleAllowedOnPath('viewer', '/employee/overtime-report')).toBe(false);
      expect(isRoleAllowedOnPath('employee', '/employee/leave-report')).toBe(false);
      expect(isRoleAllowedOnPath('employee', '/employee/overtime-report')).toBe(false);
      expect(isRoleAllowedOnPath('project_manager', '/employee/leave-report')).toBe(true);
      expect(isRoleAllowedOnPath('project_manager', '/employee/overtime-report')).toBe(true);
      expect(isRoleAllowedOnPath('project_manager', '/admin/leave-report')).toBe(false);
      expect(isRoleAllowedOnPath('project_manager', '/admin/overtime-report')).toBe(false);
    });

    it('strictly restricts /admin branch to system_admin and hr_admin, excluding non-admins', () => {
      const rootRoute = routes.find((r) => r.path === '/');
      expect(rootRoute).toBeDefined();

      const adminRoute = rootRoute?.children?.find((r) => r.path === 'admin');
      expect(adminRoute).toBeDefined();

      const element = adminRoute?.element as any;
      const allowedRoles = element.props.allowedRoles;

      // Only system_admin and hr_admin are permitted
      expect(allowedRoles).toEqual(['system_admin', 'hr_admin']);

      // Non-admins visiting /admin/* are not in allowedRoles and therefore get UnauthorizedPage (not-allowed)
      expect(allowedRoles.includes('employee')).toBe(false);
      expect(allowedRoles.includes('project_manager')).toBe(false);
      expect(allowedRoles.includes('viewer')).toBe(false);
    });

    it('strictly restricts /admin/audit-log route to system_admin only', () => {
      const rootRoute = routes.find((r) => r.path === '/');
      const adminRoute = rootRoute?.children?.find((r) => r.path === 'admin');
      const adminLayout = adminRoute?.children?.find((r) => !r.path); // AdminLayout wrapper
      const auditLogRoute = adminLayout?.children?.find((r) => r.path === 'audit-log');
      expect(auditLogRoute).toBeDefined();

      const element = auditLogRoute?.element as any;
      const allowedRoles = element.props.allowedRoles;

      // Only system_admin is permitted
      expect(allowedRoles).toEqual(['system_admin']);

      // hr_admin, project_manager, employee, viewer are excluded
      expect(allowedRoles.includes('hr_admin')).toBe(false);
      expect(allowedRoles.includes('project_manager')).toBe(false);
      expect(allowedRoles.includes('employee')).toBe(false);
      expect(allowedRoles.includes('viewer')).toBe(false);
    });

    it('hides audit-log sidebar item from non-system_admin users in AdminLayout', () => {
      const adminNavItems = getAdminNavItems(true);
      const auditItemAdmin = adminNavItems.find((item) => item.to === '/admin/audit-log');
      expect(auditItemAdmin).toBeDefined();
      expect(auditItemAdmin?.visible).toBe(true);

      const hrNavItems = getAdminNavItems(false);
      const auditItemHr = hrNavItems.find((item) => item.to === '/admin/audit-log');
      expect(auditItemHr).toBeDefined();
      expect(auditItemHr?.visible).toBe(false);
    });

    it('enforces allowedRoles on /employee route branch', () => {
      const rootRoute = routes.find((r) => r.path === '/');
      const employeeRoute = rootRoute?.children?.find((r) => r.path === 'employee');
      expect(employeeRoute).toBeDefined();

      const element = employeeRoute?.element as any;
      expect(element.props.allowedRoles).toEqual(['employee', 'project_manager', 'viewer']);
    });

    it('restricts /admin/leave-policies to system_admin and hr_admin only (Amendment F)', () => {
      const rootRoute = routes.find((r) => r.path === '/');
      const adminRoute = rootRoute?.children?.find((r) => r.path === 'admin');
      const adminElement = adminRoute?.element as any;
      const adminAllowedRoles: string[] = adminElement.props.allowedRoles;

      expect(adminAllowedRoles).toEqual(['system_admin', 'hr_admin']);
      expect(adminAllowedRoles).not.toContain('project_manager');
      expect(adminAllowedRoles).not.toContain('employee');
      expect(adminAllowedRoles).not.toContain('viewer');

      // Concrete route exists under /admin
      const adminMatch = matchConcreteRoute('/admin/leave-policies');
      expect(adminMatch.route.path).toBe('leave-policies');

      // Visible in AdminLayout for both system_admin and hr_admin
      expect(getAdminNavItems(true).find((i) => i.to === '/admin/leave-policies')?.visible).toBe(true);
      expect(getAdminNavItems(false).find((i) => i.to === '/admin/leave-policies')?.visible).toBe(true);

      // Not registered under /employee (resolves to catch-all '*')
      const empMatches = matchRoutes(routes, '/employee/leave-policies');
      expect(empMatches![empMatches!.length - 1]!.route.path).toBe('*');
    });
  });

  describe('5. Task Detail Routes and List/Board Link Resolution (Step 12b-2a)', () => {
    const sampleProjectId = '11111111-1111-4111-8111-111111111111';
    const sampleTaskId = '22222222-2222-4222-8222-222222222222';

    it('resolves task detail route under /admin', () => {
      const match = matchConcreteRoute(`/admin/projects/${sampleProjectId}/tasks/${sampleTaskId}`);
      expect(match.route.path).toBe('projects/:id/tasks/:taskId');
    });

    it('resolves task detail route under /employee', () => {
      const match = matchConcreteRoute(`/employee/projects/${sampleProjectId}/tasks/${sampleTaskId}`);
      expect(match.route.path).toBe('projects/:id/tasks/:taskId');
    });

    it('resolves top-level redirect /projects/:id/tasks/:taskId', () => {
      const match = matchConcreteRoute(`/projects/${sampleProjectId}/tasks/${sampleTaskId}`);
      expect(match.route.path).toBe('projects/:id/tasks/:taskId');
    });

    it('ensures getTaskDetailPath outputs routes that resolve to concrete registered routes', () => {
      // 1. Admin link (used by admin List and Board)
      const adminPath = getTaskDetailPath(sampleProjectId, sampleTaskId, 'system_admin');
      const adminMatch = matchConcreteRoute(adminPath);
      expect(adminMatch.route.path).toBe('projects/:id/tasks/:taskId');

      // 2. Employee link (used by member / PM List and Board)
      const employeePath = getTaskDetailPath(sampleProjectId, sampleTaskId, 'employee');
      const employeeMatch = matchConcreteRoute(employeePath);
      expect(employeeMatch.route.path).toBe('projects/:id/tasks/:taskId');

      // 3. Top-level link (redirect)
      const redirectPath = getTaskDetailPath(sampleProjectId, sampleTaskId);
      const redirectMatch = matchConcreteRoute(redirectPath);
      expect(redirectMatch.route.path).toBe('projects/:id/tasks/:taskId');
    });
  });

  describe('6. Dashboard Redirect Route (F-8)', () => {
    it('nests /dashboard under ProtectedRoute and shares RootRedirect instead of rendering a layout-less dashboard', () => {
      const dashMatches = matchRoutes(routes, '/dashboard');
      const rootMatches = matchRoutes(routes, '/');
      expect(dashMatches).not.toBeNull();
      expect(rootMatches).not.toBeNull();

      const guardMatch = dashMatches![0]!;
      expect((guardMatch.route.element as any)?.type).toBe(ProtectedRoute);
      expect((guardMatch.route.element as any)?.props?.requirePasswordChanged).toBe(true);

      const dashLeaf = dashMatches![dashMatches!.length - 1]!;
      const rootLeaf = rootMatches![rootMatches!.length - 1]!;
      expect(dashLeaf.route.path).toBe('dashboard');
      expect((dashLeaf.route.element as any)?.type).toBe((rootLeaf.route.element as any)?.type);
    });

    it('maps /dashboard target to /admin for admin/HR and /employee for PM/employee/viewer', () => {
      expect(getDashboardRedirectPath('system_admin')).toBe('/admin');
      expect(getDashboardRedirectPath('hr_admin')).toBe('/admin');
      expect(getDashboardRedirectPath('project_manager')).toBe('/employee');
      expect(getDashboardRedirectPath('employee')).toBe('/employee');
      expect(getDashboardRedirectPath('viewer')).toBe('/employee');
    });
  });
});
