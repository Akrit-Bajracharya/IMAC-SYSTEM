import type { AuthUser } from '@imac/shared';

export type Action =
  | 'user:create'
  | 'user:read'
  | 'user:update'
  | 'user:deactivate'
  | 'user:reactivate'
  | 'user:resetPassword'
  | 'user:changeRole'
  | 'settings:read'
  | 'settings:update'
  | 'auditlog:read'
  | 'auditlog:readProject'
  | 'workrole:create'
  | 'workrole:read'
  | 'workrole:update'
  | 'workrole:deactivate'
  | 'workrole:assign'
  | 'workrole:remove'
  | 'workrole:readEmployee'
  | 'worklog:readOwn'
  | 'worklog:writeOwn'
  | 'worklog:adminOverride'
  | 'worklog:exportOwn'
  | 'worklog:exportAll'
  | 'project:create'
  | 'project:read'
  | 'project:update'
  | 'project:manageMembers'
  | 'project:changeStatus'
  | 'task:read'
  | 'task:write'
  | 'comment:write'
  | 'milestone:manage'
  | 'timeLog:read'
  | 'timeLog:write'
  | 'message:read'
  | 'message:create'
  | 'message:pin'
  | 'notification:read'
  | 'notification:update'
  | 'dashboard:read'
  | 'leaveType:read'
  | 'leaveType:manage'
  | 'holiday:read'
  | 'holiday:manage'
  | 'leaveBalance:readOwn'
  | 'leaveBalance:readAll'
  | 'leaveBalance:adjust'
  | 'leaveType:readActive'
  | 'leaveRequest:readOwn'
  | 'leaveRequest:create'
  | 'leaveRequest:cancelOwn'
  | 'leaveRequest:readApprovals'
  | 'leaveRequest:decide'
  | 'overtime:readOwn'
  | 'overtime:create'
  | 'overtime:cancelOwn'
  | 'overtime:readApprovals'
  | 'overtime:decide'
  | 'leaveCalendar:read'
  | 'leaveReport:read'
  | 'leaveReport:readTeam'
  | 'overtimeReport:read'
  | 'overtimeReport:readTeam'
  | 'attachment:read'
  | 'attachment:upload'
  | 'attachment:delete'
  | 'attachment:adminReport';

export function can(user: AuthUser, action: Action): boolean {
  const role = user.systemRole;

  switch (action) {
    case 'worklog:readOwn':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee', 'viewer'].includes(role);

    case 'worklog:writeOwn':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    case 'worklog:adminOverride':
      return role === 'system_admin';

    case 'worklog:exportOwn':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    case 'worklog:exportAll':
      return role === 'system_admin';

    case 'project:create':
      return role === 'system_admin' || role === 'project_manager';

    case 'project:read':
    case 'task:read':
    case 'timeLog:read':
    case 'message:read':
    case 'notification:read':
    case 'notification:update':
    case 'dashboard:read':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee', 'viewer'].includes(role);

    // Architectural Note:
    // 'employee', 'hr_admin', and 'project_manager' hold 'project:update', 'project:manageMembers',
    // 'project:changeStatus', 'task:write', 'comment:write', 'milestone:manage', and 'timeLog:write'
    // at the system role level only so that route guards can pass them to the route handlers,
    // where the actual project-level membership and role checks (isManager, canEditTask, comment
    // author checks, time log member write rights) are enforced.
    // 'viewer' is denied here at the system level. The handler is the real gate for mutating actions.
    case 'project:update':
    case 'project:manageMembers':
    case 'project:changeStatus':
    case 'task:write':
    case 'comment:write':
    case 'milestone:manage':
    case 'timeLog:write':
    case 'message:create':
    case 'message:pin':
      return ['system_admin', 'project_manager', 'employee', 'hr_admin'].includes(role);

    case 'user:create':
    case 'user:deactivate':
    case 'user:reactivate':
    case 'user:resetPassword':
    case 'user:changeRole':
    case 'settings:read':
    case 'settings:update':
    case 'auditlog:read':
    case 'workrole:create':
    case 'workrole:read':
    case 'workrole:update':
    case 'workrole:deactivate':
    case 'workrole:assign':
    case 'workrole:remove':
    case 'workrole:readEmployee':
      return role === 'system_admin';

    case 'auditlog:readProject':
      return role === 'system_admin' || role === 'project_manager';

    case 'user:read':
    case 'user:update':
    case 'leaveType:read':
    case 'leaveType:manage':
    case 'holiday:manage':
    case 'leaveBalance:readAll':
    case 'leaveBalance:adjust':
      return role === 'system_admin' || role === 'hr_admin';

    case 'holiday:read':
    case 'leaveBalance:readOwn':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee', 'viewer'].includes(role);

    // Step 14: Leave requests (non-viewer) & approvals (system_admin only; self-approval denied in tx)
    case 'leaveType:readActive':
    case 'leaveRequest:readOwn':
    case 'leaveRequest:create':
    case 'leaveRequest:cancelOwn':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    case 'leaveRequest:readApprovals':
    case 'leaveRequest:decide':
      return role === 'system_admin';

    // Step 15: Overtime requests & approvals (viewer excluded; handler enforces manager/admin + non-self on decide)
    case 'overtime:readOwn':
    case 'overtime:create':
    case 'overtime:cancelOwn':
    case 'overtime:readApprovals':
    case 'overtime:decide':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    // Step 16: Team calendar (non-viewer) and HR/Admin reports (system_admin + hr_admin only)
    case 'leaveCalendar:read':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    case 'leaveReport:read':
    case 'overtimeReport:read':
      return role === 'system_admin' || role === 'hr_admin';

    // Step 26: Team/scoped leave and overtime reports (admin/hr see all; project_manager scoped to direct reports)
    case 'leaveReport:readTeam':
    case 'overtimeReport:readTeam':
      return role === 'system_admin' || role === 'hr_admin' || role === 'project_manager';

    // Step 11: File attachments (handler enforces parent project/task/leave scoping)
    case 'attachment:read':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee', 'viewer'].includes(role);

    case 'attachment:upload':
    case 'attachment:delete':
      return ['system_admin', 'hr_admin', 'project_manager', 'employee'].includes(role);

    case 'attachment:adminReport':
      return role === 'system_admin';

    default:
      return false;
  }
}
