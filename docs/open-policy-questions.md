# Open Policy Questions — IMAC Nepal Internal Operations System

This document tracks unresolved policy, organizational, and operational decisions that require confirmation from IMAC leadership. Default implementations have been provided in Phase 0 using neutral system settings or configuration flags.

---

## 1. Authentication & Session Security (Phase 0)

1. **Admin Initial Password Change**
   - **Question**: Should seeded initial administrative accounts (`boss`, `akrit`) be forced to change their passwords upon first login?
   - **Current Implementation**: Configurable via `ADMIN_REQUIRE_PASSWORD_CHANGE` environment variable (default: `false` in development, recommended `true` in production).

2. **Session Inactivity Timeout**
   - **Question**: What is the designated idle inactivity timeout for user sessions before automatic logout?
   - **Current Implementation**: 30 minutes (stored in `SystemSetting`: `session.inactivityTimeoutMinutes = "30"`).

3. **Account Lockout Policy**
   - **Question**: What are the acceptable failed login attempt limits and temporary lockout durations?
   - **Current Implementation**: 5 consecutive failed attempts trigger a 15-minute lockout (stored in `SystemSetting`: `auth.lockoutThreshold = "5"`, `auth.lockoutDurationMinutes = "15"`).

4. **Minimum Password Complexity & Length**
   - **Question**: What is the minimum password character length and complexity rule for IMAC personnel?
   - **Current Implementation**: 10 characters minimum (stored in `SystemSetting`: `auth.minPasswordLength = "10"`).

5. **Session Cookie Persistence**
   - **Question**: Should session cookies persist across browser restarts (remember me) or clear immediately on browser exit?
   - **Current Implementation**: Session cookies without persistent `maxAge`, destroyed when the browser session closes or on inactivity expiration.

6. **Audit Log Access Scoping**
   - **Question**: Which roles are permitted to inspect append-only audit trail records?
   - **Current Implementation**: Restricted exclusively to `system_admin` in `src/lib/permissions.ts`.

7. **Single Concurrent Session vs. Multi-Session Policy**
   - **Question**: When a user successfully logs in, should prior active sessions from other devices or browsers be automatically terminated, or may staff maintain concurrent active sessions across office workstations?
   - **Current Implementation**: Multi-session allowed; login issues a new session cookie but does not delete prior session records from PostgreSQL.

8. **Admin Self-Password Reset Guard**
   - **Question**: Should system administrators be blocked from using the administrative temporary password reset endpoint on their own account (`POST /api/admin/users/:id/reset-password`), requiring them instead to change passwords via the standard authenticated `/change-password` endpoint?
   - **Current Implementation**: Blocked (HTTP 400 `invalid_action`); administrators must use `/api/auth/change-password` to change their own password, preserving audit clarity and requiring the current password.

9. **Cross-Admin Password Reset & Sudo Mode**
   - **Question**: Can one system administrator (`boss` or `akrit`) unilaterally reset the password of another system administrator, or should administrative actions targeting other administrators require credential re-verification (sudo mode) or mutual confirmation?
   - **Current Implementation**: Allowed and fully audited; any `system_admin` can reset another user's (including another admin's) password without re-entering credentials. A policy question remains whether sudo-mode re-authentication should be required for cross-admin actions in future phases.

10. **Administrative Password Reset Throttling**
    - **Question**: What is the maximum permitted rate of temporary password generations per administrator per hour?
    - **Current Implementation**: Rate limited at 10 requests per 15 minutes per IP (`resetPasswordLimiter`).

---

## 2. Infrastructure & Local Network Deployment

1. **Local Network Hostname & DNS**
   - **Question**: What dedicated local network hostname or static IP address will host the internal operations system?
   - **Current Implementation**: `imac.local` configured in Caddy reverse proxy (`deploy/Caddyfile`) with local trusted certificates.

2. **Backup Retention & Off-site Rotation**
   - **Question**: What is the required retention window for automated database dumps and uploaded media?
   - **Current Implementation**: 30 days retention (`KEEP_DAYS=30` in `deploy/backup.sh`), with files stored in `/backups`.

---

## 3. Operations & Work Log Policies (Subsequent Phases)

1. **Work Log Approval Workflow**
   - **Question**: Do daily employee work logs require explicit managerial or HR approval before hours are recognized as official?
   - **Current Implementation**: Configurable via `SystemSetting`: `worklog.requiresApproval = "false"` (default: neutral/unapproved mode where submitted logs are official). When enabled (`"true"`), submitted logs require approval, transitioning to `approved` or `rejected` with `approvedAt`, `approvedByUserId`, and optional `rejectionReason`.

2. **Work Log Discrepancies & Hour Mismatch**
   - **Question**: What happens when the total hours entered in a day's work log differ from the employee's expected standard shift hours (e.g. 8 hours)?
   - **Current Implementation**: Configurable via `SystemSetting`: `worklog.mismatchHandling = "warn"` (choices: `"allow"`, `"warn"`, or `"block"`).
     - `"allow"`: Permits any total hours without restriction.
     - `"warn"` (default): Notifies and warns the employee of the discrepancy while still allowing submission.
     - `"block"`: Strictly rejects submission until total hours match the configured shift length.

3. **Work Log Modification Window Length**
   - **Question**: How long after initial submission is an employee permitted to edit or correct a daily work log?
   - **Current Implementation**: Configurable via `SystemSetting`: `worklog.editWindowHours = "24"` (default: 24 hours). Edits past this window are blocked for regular employees; edits to submitted logs within the window trigger audit log entries.

4. **Work Log Visibility & Cross-Employee Access**
   - **Question**: Who is authorized to inspect other employees' daily work logs and summaries?
   - **Current Implementation**:
     - Regular employees (`employee`, `viewer`) can only view their own work logs (`/api/work-logs/my-logs`).
     - Project managers will have access scoped to members of their assigned projects.
     - System administrators (`system_admin`) and HR administrators (`hr_admin`) have organization-wide access to view and export all staff work logs.
     - Access to other employees' work logs is denied by default to prevent IDOR vulnerabilities.

5. **Standard Working Hours & Days**
   - **Question**: What are standard shift hours and work days per week for regular staff profiles?
   - **Current Implementation**: 8 hours per shift, 5 days per week (`employee.defaultShiftHours = "8"`, `employee.defaultWorkingDays = "5"`).

6. **Overtime Approval**
   - **Question**: Does overtime require advance or post-hoc managerial approval?
   - **Current Implementation**: `overtime.requiresApproval = "true"`.

7. **Leave Availability Synchronization**
   - **Question**: Should approved leaves automatically adjust employee availability status across active assignments?
   - **Current Implementation**: `leave.autoSetAvailability = "true"`.

8. **Work Role Customization & Assignment Authority**
   - **Question**: Who may create work roles and customize an employee's assigned work roles (system admin only, or also HR or project managers)? (Master Brief Part C, item 6)
   - **Current Implementation**: Restricted exclusively to `system_admin` in `apps/api/src/lib/permissions.ts`. All admin work role creation, editing, deactivation, and assignment endpoints enforce `requireRole('system_admin')` / `can(user, 'workrole:*')`.

9. **Employee Profile Contract Parameter Editing Authority**
   - **Question**: Should HR administrators be permitted to alter contract parameters like standard shift hours and working days per week, or should those parameters be restricted exclusively to system administrators?
   - **Current Implementation**: In `apps/api/src/lib/permissions.ts`, `user:update` is granted to both `system_admin` and `hr_admin`, allowing HR administrators to update department, job title, start date, standard shift hours, and working days on employee profiles. System role changes (`user:changeRole`) remain strictly restricted to `system_admin`.


10. **Work Log Date Boundaries & Time Zone Evaluation**
    - **Question**: What are the permissible past and future limits for logging daily work, and in which time zone should current-date evaluations take place?
    - **Current Implementation**: Evaluated against the `Asia/Kathmandu` time zone (UTC+05:45). Configured with `MAX_FUTURE_DAYS = 1` (allowing at most +1 day ahead to accommodate local timezone transitions without premature logging) and `MAX_PAST_DAYS = 90` (permitting retro-active daily logging up to 90 calendar days in the past). Submissions outside this window are rejected with HTTP 400 `validation_error`.

11. **HR Administrator Work Log Export Scope & Team Filter Representation**
    - **Question**: Should HR administrators (`hr_admin`) be authorized to perform organization-wide work log Excel exports across all departments, or should export access be restricted to their own personal logs? Additionally, how should team-level export filtering be resolved prior to the creation of a distinct Team entity?
    - **Current Implementation**: Configured by default to NO (`worklog:exportAll` is restricted exclusively to `system_admin`). HR administrators, project managers, and regular employees possess `worklog:exportOwn` only, scoping exports strictly to their own personal log entries. Any attempt by a non-system_admin to pass an employee filter pointing to another staff profile is rejected with HTTP 403 Forbidden. In the absence of a dedicated Team model in Phase 1, the `team` export filter maps directly to `EmployeeProfile.department`.


---

## 4. Projects Subsystem (Phase 2 / Step 10)

12. **Project Creation Authority**
    - **Question**: Who may create new projects in the system?
    - **Current Implementation**: `system_admin` and `project_manager` roles possess project creation authority (`project:create`). Regular staff (`employee`, `viewer`) and HR administrators (`hr_admin`) are restricted from creating projects by default, maintaining clear operational separation between project governance and personnel administration.

13. **Project Visibility & Organization-Wide Scoping**
    - **Question**: Who is authorized to view all projects across the organization, and what is the visibility scope for HR administrators?
    - **Current Implementation**: Organization-wide visibility (`project:readAll`) is granted exclusively to `system_admin`. HR administrators (`hr_admin`) by default do NOT see all projects (`hr_admin` default NO); they, along with regular employees, only see projects where they are explicitly assigned as a `ProjectMember` (`manager`, `member`, or `viewer`).

14. **Time Log Derivation vs. Daily Work Log Dual Entry**
    - **Question**: Should task time logs (`TimeLog`) derive automatically from daily work log entries (`WorkLogEntry`), or should they exist as an independent project-tracking data stream?
    - **Current Implementation**: Data layers remain decoupled in Step 10a; `WorkLogEntry.projectId` and `WorkLogEntry.taskId` remain plain nullable strings without foreign keys to `Project` or `Task`. A policy decision is required on whether logging hours against a project task should automatically populate an employee's daily work log draft, or whether task time logs are reconciled against work logs via background jobs or managerial audit.

15. **Task "Blocked" Status Invariants & Requirements**
    - **Question**: What does transitioning a task to "blocked" require (e.g. mandatory blocking reason, unresolved task dependency link, manager alert)?
    - **Current Implementation**: In Step 10a, `TaskStatus` includes `blocked` as a core enum value. Future policy must determine whether setting a task to `blocked` requires a mandatory reason text field, an associated `Comment`, or an active uncompleted `TaskDependency`, and whether automated notification alerts must be dispatched to project managers upon entering a blocked state.


16. **Reopening Projects in "Complete" Status**
    - **Question**: Can a project that has transitioned to `complete` status be reopened to active statuses (`on_track`, `at_risk`, `off_track`, `on_hold`), or is `complete` an immutable terminal state?
    - **Current Implementation**: In Step 10b, `POST /api/projects/:id/status` permits transitions between any distinct `ProjectStatus` enum values provided a non-empty reason is supplied. Reopening a `complete` project to `on_track` or `on_hold` is permitted. A future policy question remains whether reopening completed projects should require system administrator authorization or mutual sign-off.

17. **Project Member Self-Removal and Last-Manager Guard**
    - **Question**: Can a project member or manager voluntarily remove themselves from a project (`DELETE /api/projects/:id/members/:userId` where `userId === session.userId`), or does removal require action by another manager or administrator?
    - **Current Implementation**: Self-removal is permitted for both regular members and managers, subject to the strict last-manager invariant: if an active manager attempts self-removal and they are the only remaining active manager on the project, the request is rejected with HTTP 409 `last_manager_required`. Self-removal is allowed only if at least one other active manager remains on the project.

18. **Manager Removal with Active Assigned Tasks**
    - **Question**: Can a manager or member be removed from a project while actively holding uncompleted assigned tasks, or must assigned tasks be reassigned first?
    - **Current Implementation**: In Step 10b, member removal (`DELETE /api/projects/:id/members/:userId`) deletes the `ProjectMember` record but does not block on or cascade to `Task.assigneeUserId` (which remains nullable). In Step 10c, policy must establish whether task reassignment is a prerequisite for member removal or whether tasks are automatically transitioned to unassigned (`assigneeUserId = null`).

19. **Direct Project Member Role Modification vs. Remove/Re-add Workaround**
    - **Question**: Should the system provide a dedicated endpoint to update a member's role (e.g. promoting a `member` to `manager` or demoting a `manager` to `viewer`), or should role modification follow the current workflow of removing the member and re-adding them with the updated role?
    - **Current Implementation**: In Step 10b, no direct `PATCH /api/projects/:id/members/:userId` endpoint exists. Changing a member's project role is achieved via the workaround of deleting the existing membership and re-adding the user with the new `projectRole`. A future phase may introduce direct role updates with manager retention validation.

20. **System Role "Viewer" Assignment Restrictions**
    - **Question**: Can a user whose system role is `viewer` be assigned as a project `manager` or `member`, or must their project role be restricted strictly to `viewer`?
    - **Current Implementation**: Users with `systemRole === 'viewer'` cannot be assigned as `projectRole: 'manager'` or `member`. Any attempt to assign a viewer to a writer role is rejected with HTTP 400 `viewer_cannot_be_member_writer`. Viewers can only be added to projects with `projectRole: 'viewer'`, preserving the core invariant that system-level read-only users cannot write project data.

21. **User Deactivation Impact on Project Manager Coverage**
    - **Question**: When a system administrator deactivates a user account (`PATCH /api/admin/users/:id/deactivate`), could deactivating that user leave a project without any active managers?
    - **Current Implementation**: In Step 10b, the last-manager check on member deletion counts only managers whose associated user has `isActive === true`. However, administrative user deactivation in the user administration subsystem does not currently check whether the deactivated user is the sole manager of active projects. As a result, deactivating a user can leave a project without an active manager (in which case a `system_admin` must assign a new active manager). Future policy should determine whether user deactivation should warn administrators if the target user is the sole manager of any active projects.

22. **Task Creation, Modification, and Status Modification Permissions for Project Members**
    - **Question**: Can regular project members (`projectRole === 'member'`) create tasks, modify task details, and update statuses, or is task modification restricted exclusively to project managers?
    - **Current Implementation**: Implemented via a swappable policy function `canEditTask(projectRole, isSystemAdmin, action, isAssignee, isCreator)`. By default:
      - Project managers and system administrators have full authority to create, edit, change status, and manage dependencies for all tasks.
      - Regular members can create new tasks.
      - For existing tasks, regular members can edit task details (title, description, priority, dueDate, assignee, milestone), change status, and manage dependencies if they are the task's current assignee or creator. Members cannot modify tasks assigned to or created by other members.
      - Viewers cannot create, edit, change status, or manage dependencies.

23. **Preserving Departed Assignees on Project Tasks**
    - **Question**: When an assigned user leaves or is removed from a project, what should happen to their assigned tasks? Should the system auto-unassign the tasks, or retain the historical assignee reference with an indicator?
    - **Current Implementation**: The system retains `assigneeUserId` on the task so historical assignments and accountability are not lost. The task response serializes an augmented boolean flag `assigneeIsProjectMember: false` to alert project managers that the assignee is no longer on the project team. Furthermore, when updating other task fields (e.g. `title` or `description`), an unchanged assignee who has left the project is not rejected, preventing workflow deadlocks.

24. **Completing Tasks with Open Blocker Dependencies or Open Subtasks**
    - **Question**: Can a task be moved to `done` status if it has unresolved blocker dependencies (`TaskDependency.dependsOnTaskId` in non-`done` status) or incomplete subtasks? Should this be a hard block or a soft warning?
    - **Current Implementation**: A neutral soft-warning default is adopted. Transitioning a task to `done` succeeds, but the API response includes a `warnings` array containing `'open_dependency'` (if any prerequisite task on which this task depends is not `done`) and/or `'open_subtasks'` (if any child subtask is not `done`). This enables managers and teams to close parent milestones or parent issues flexibly when agreed out-of-band while maintaining audit transparency.

25. **Absence of Task Deletion Endpoint**
    - **Question**: Should tasks be deletable, or should project auditability mandate that tasks are canceled or marked obsolete via status/archival rather than hard-deleted?
    - **Current Implementation**: In Step 10c, no `DELETE /api/projects/:id/tasks/:taskId` endpoint is provided. Historical records, time logs, and audit logs rely on immutable task entities. Note that tasks do not possess a `canceled` status in the data model (valid statuses are strictly `todo`, `in_progress`, `blocked`, and `done`). Abandoned or halted tasks may be held in `blocked` or closed via `done` with explanatory comments. A future policy decision will evaluate whether hard deletion or soft deletion (`archivedAt`) should be supported for project managers or system administrators.

26. **Task Assignee Membership and Role Restrictions**
    - **Question**: Who is eligible to be assigned to a project task? Can viewers be assigned to tasks?
    - **Current Implementation**: Only active project members with `projectRole: 'manager'` or `projectRole: 'member'` may be assigned to a task (`assigneeUserId`). Viewers (`projectRole: 'viewer'`) and users who are not members of the project cannot be assigned tasks (rejected with HTTP 400 `assignee_not_a_member_or_is_viewer`).

27. **Reopening Completed ("Done") Tasks**
    - **Question**: Can a task that has reached `done` status be reopened to active statuses (`todo`, `in_progress`, `blocked`, `in_review`), and who is authorized to do so?
    - **Current Implementation**: Reopening a `done` task is permitted by default. It follows the standard `canEditTask(..., 'changeStatus')` rules: project managers, system administrators, and the task's assignee or creator may reopen the task to any valid `TaskStatus`.
28. **Dual Time Entry (Work Logs vs. Project Time Logs) and Reconciliation**
    - **Question**: Staff now have two distinct mechanisms for logging time: organizational daily work logs (`WorkLog` under `/api/work-logs`) and project/task time logs (`TimeLog` under `/api/projects/:id/time-logs`). Should these two subsystems remain independent, or should daily work log totals be strictly reconciled against the sum of project time logs for the same day?
    - **Current Implementation**: In Step 10d, the two subsystems operate independently. Both enforce a separate daily 24-hour total cap per user per calendar day (UTC date string in `Asia/Kathmandu`), and project time logs enforce an additional constraint that logged entries cannot be dated more than 90 days in the past or more than 1 day in the future. Step 10e will explore linking work logs to project tasks. Reconciliation policies (e.g. flagging variances between attendance/work logs and project billable hours) remain an open leadership decision.

29. **Time-Log Modification and Deletion Time Window**
    - **Question**: What is the allowable time window for employees to edit or delete their logged time entries on project tasks? Should retroactive edits be blocked after a certain duration (e.g. 24 hours, 7 days, or end of payroll period)?
    - **Current Implementation**: In Step 10d, members may edit or delete their own time logs (`PATCH` or `DELETE /api/projects/:id/time-logs/:timeLogId`) provided the log belongs to the project in the URL and the daily 24-hour cap is not exceeded. There is currently no retroactive cutoff window (other than the general -90 days to +1 day creation constraint). A future administrative setting (e.g. `timelog.editWindowHours`) could lock entries once approved by a project manager or after payroll processing.

30. **Logging Time on Completed or On-Hold Projects**
    - **Question**: Should team members be permitted to log hours against projects that are currently in `complete` or `on_hold` status, or should logging time be strictly restricted to `in_progress` and `planning` projects?
    - **Current Implementation**: By default, logging time on `complete` or `on_hold` projects is allowed. Project members can log wrap-up hours, post-launch documentation, or retrospective time on completed projects without requiring managers to reopen project status. If leadership prefers to lock time logging on non-active projects, a configurable setting or status check can enforce this policy.

31. **Task Completion with Open Dependencies (Hard Block vs Warning)**
    - **Question**: When a task has prerequisite dependencies that are not yet in `done` status, should marking the task as `done` be hard-blocked or merely issue a non-blocking warning?
    - **Current Implementation (Step 10f)**: Role-differentiated enforcement is applied:
      - Plain project members are hard-blocked and receive HTTP 409 `open_dependency`, re-checked inside the status-change transaction.
      - Project managers and `system_admin` retain operational discretion to mark tasks completed even with open prerequisites; their request succeeds (HTTP 200) with a soft warning: `warnings: ['open_dependency']`.

32. **Project Manager Self-Removal Constraint**
    - **Question**: Can a project manager remove themselves from a project?
    - **Current Implementation**: Self-removal is permitted only if at least one other active manager (`isActive = true` and `projectRole = 'manager'`) remains on the project. If the caller is the last active manager, the request is rejected with 400 `cannot_remove_last_manager`.

33. **User Deactivation Impact on Project Management Continuity**
    - **Question**: When an administrator deactivates a user account (`User.isActive = false`), what happens if that user was the sole manager of one or more projects?
    - **Current Implementation**: User deactivation disables login, but project manager membership rows remain. Consequently, a project can be left without an active manager. System administrators retain universal manager privileges over all projects to remediate such situations, but leadership may consider adding an automated alert or manager reassignment requirement during user deactivation.

34. **Manager or System Admin Modification/Deletion of Another Person's Project Time Log**
    - **Question**: May a project manager or system_admin edit or delete another person's time log (`PATCH` or `DELETE /api/projects/:id/time-logs/:timeLogId`)?
    - **Current Implementation**: Author only for everyone, including `system_admin` and project managers (current default: NO / author only). Non-authors receive HTTP 403 `forbidden` (`error: 'forbidden'`, message: 'You can only edit your own time logs' / 'You can only delete your own time logs'). Project viewers receive HTTP 403 `forbidden`. A future policy decision may evaluate whether managers require administrative correction rights over employee logged project hours.

35. **Universal Manager-Level Access for System Administrators Across All Projects**
    - **Question**: Should system administrators possess manager-level permissions across all projects automatically, even if they have not been added as a project member?
    - **Current Implementation**: In `apps/api/src/services/projectAccess.ts`, `resolveProjectAccess` grants `system_admin` manager-level access on every project without requiring a `ProjectMember` membership row (`isSystemAdmin: true, isManager: true, isMember: true, projectRole: 'manager'`). All non-members with other roles (`hr_admin`, `project_manager`, `employee`, `viewer`) receive HTTP 404 Not Found to prevent project existence enumeration.

36. **Plain Project Member Visibility of Peer Workload Metrics (Open Tasks & Estimated Hours)**
    - **Question**: Should regular project members (`projectRole: 'member'`) be allowed to view other team members' open-task counts and estimated hours in the workload view, or should peer workload metrics be visible exclusively to project managers and system administrators?
    - **Current Implementation**: In `GET /api/projects/:id/workload`, logged hours are privacy-scoped (managers and `system_admin` see all logged hours; plain members see only their own `loggedHours`, with `null` returned for all other members). However, `openTasksCount` and `estimatedHours` are returned for all project members regardless of caller role. A future leadership policy may determine whether open-task counts and estimated backlog hours of peers should also be masked for regular members.

37. **Message Conversion Task Title and Audit Log Exposure**
    - **Question**: When a project message is converted to a task, the first line of the message (up to 200 characters) becomes the task title and is stored in the audit log (`project_message.converted_to_task` and `task.created` entries). For a one-line message this means the entire message text is stored in the audit log; for a multi-line message only its first line is. Creating a message writes no audit entry; pinning and unpinning write audit entries that contain no message text; a conversion writes two entries. Is this acceptable to leadership, or should audit entries store only the task id and not the title?
    - **Current Implementation**: In `apps/api/src/routes/messages.ts`, converting a message extracts the first line of the message (trimmed, up to 200 characters) as the task `title`. Both `project_message.converted_to_task` and `task.created` audit log events record this title in `afterSnapshot.title` (`project_message.converted_to_task` also records `afterSnapshot.taskId`; `task.created` also records `afterSnapshot.status`, `projectId`, and `fromMessageId`), meaning one-line messages are stored in full in the audit trail. Creating a message writes no audit entry; pinning and unpinning write audit entries that contain no message text (`afterSnapshot.isPinned`).

38. **Audit Log Access Scoping: Project Managers and HR Administrators**
    - **Question**: Should project managers have access to audit log entries for their managed projects, and should HR administrators have scoped audit log access for user and employee profile events?
    - **Current Implementation (Step 19a)**:
      - `system_admin`: Universal access to all audit log entries across all entity types and actions.
      - `project_manager`: Scoped strictly to audit entries belonging to projects where they are an active member with `projectRole = 'manager'`. Project managers can only view project-mappable entities (`project`, `task`, `milestone`, `comment`, `ProjectMessage`, `time_log`) and cannot see any user, session, login, settings, work logs, or non-project entries. If a project manager queries a non-managed project, HTTP 404 is returned (same as non-members). If they filter by an unmappable entityType or action, an empty list is returned without disclosing data. Furthermore, free-text `reason` and administrative user fields (`employeeCode`, `department`, `jobTitle`, `systemRole`, `lockedUntil`, `failedLoginCount`) are stripped from snapshots.
      - `hr_admin`, `employee`, `viewer`: Denied with HTTP 403 Forbidden.
      - Unmappable project actions: `time_log.removed` entries physically delete the record and do not capture `projectId` in their snapshot, so they cannot be mapped reliably to a project and remain visible only to `system_admin`.
      - Future Policy Decision: Leadership may consider whether HR administrators should receive scoped audit log visibility over employee profile and work role assignments.

39. **Time Log Audit Log Scoping: Deletion and Taskless Updates**
    - **Question**: Why is `time_log.removed` admin-only, and why are `time_log.updated` entries for taskless time logs only visible to project managers while the time log still exists?
    - **Current Implementation (Step 19a-fix)**:
      - `time_log.removed` is admin-only: In `apps/api/src/routes/timeLogs.ts`, the deletion snapshot records only `{ taskId, workDate, hours }` and lacks `projectId`. Because the `TimeLog` row is physically deleted in the transaction, it cannot be joined on `TimeLog.id`. Since `taskId` is optional in the IMAC schema, it cannot be joined via `Task` either. Thus, `time_log.removed` cannot be reliably mapped to a project and is strictly admin-only.
      - `time_log.updated` entries for taskless time logs: In `apps/api/src/routes/timeLogs.ts`, the update snapshot records `{ taskId, workDate, hours }` and does not record `projectId`. When `taskId` is null (a time log logged directly against a project without a task), mapping relies on a live SQL subquery join on `TimeLog.id` (`SELECT tl.id FROM "TimeLog" tl WHERE tl."projectId" = ANY(...)`). Consequently, `time_log.updated` entries for time logs with no task are only visible to managers while the time log still exists. If that time log is later deleted, past `time_log.updated` entries for it become unmappable to the project and are no longer visible to the manager (visible to `system_admin` only).
      - Future Policy Decision: Leadership may consider modifying `timeLogs.ts` to record `projectId` directly in all time log snapshots (`created`, `updated`, `removed`) so historical audit entries remain permanently visible to project managers regardless of row deletion.

---

## 4. QA Session Backlog & Audit Log API Test Verification

### Automated Playwright Tests to Write
1. **Manager Access & Parameter Array Binding (`LIVE-19A-01`)**:
   - Log in as `demo_pm`, navigate to or fetch `/api/audit-logs`, and assert HTTP 200 with `{ items, total, limit, offset }` and no 500 error (proves PostgreSQL ANY array parameter binding).
2. **Project Filter & Query Validation (`LIVE-19A-02`)**:
   - Query `?projectId=<MANAGED_PROJECT_ID>` as `demo_pm` and assert HTTP 200 with scoped JSON.
   - Query `?projectId=<UNMANAGED_PROJECT_ID>` as `demo_pm` and assert HTTP 404 `not_found`.
   - Query `?from=2026-01-01&from=2026-01-02` (duplicate array parameter) and assert HTTP 400 `validation_error`.
3. **Work Log Leak Boundary (`LIVE-19A-03`)**:
   - As `demo_dev`, edit a submitted work log entry linked to a managed project, creating a `work_log.edited_after_submit` audit row.
   - As `demo_pm`, call `/api/audit-logs` and assert the work log edit is **NOT** present.
   - As `system_admin` (`boss`), call `/api/audit-logs?action=work_log.edited_after_submit` and assert the entry is visible.
4. **RBAC Denials (`LIVE-19A-04`)**:
   - As `demo_dev` and `demo_hr`, call `/api/audit-logs` and assert HTTP 403 `forbidden`.
5. **Snapshot Privacy & Free Text Redaction (`LIVE-19A-05`)**:
   - As `demo_pm`, create a task with a description and a project message with body text.
   - Call `/api/audit-logs` and assert snapshots contain no `description`, `body`, `message`, or `note` keys.

### EntityType Casing Check
- Verify that `project`, `milestone`, and `comment` entityTypes are consistently written in lowercase across all route files (`entityType: 'project'`, `entityType: 'milestone'`, `entityType: 'comment'`), matching the manager filter SQL (`LOWER(a."entityType") = 'project'`, `LOWER(a."entityType") = 'milestone'`, `LOWER(a."entityType") = 'comment'`).
- Verify that `task` and `Task` casing variations are normalized via `LOWER(a."entityType") = 'task'`.
- Verify that `ProjectMessage` is matched as exact PascalCase (`a."entityType" = 'ProjectMessage'`).




---

## 5. Notifications Subsystem Policies (Step 17a)

40. **Notification Retention and Auto-Pruning Policy**
    - **Question**: How long should read and unread notifications be retained in PostgreSQL before being permanently pruned or archived?
    - **Current Implementation (Step 17a)**: No automated deletion or expiration TTL is implemented; notifications accumulate indefinitely in the `Notification` table until explicitly removed.
    - **Policy Alternatives**:
      - Default auto-prune read notifications after 30 or 60 days via a background maintenance cron job.
      - Retain unread notifications for a longer window (e.g. 90 or 180 days) before auto-expiring.
      - Retain notifications indefinitely and let users manually clear read notifications.

41. **User Notification Preference Controls & Type Muting**
    - **Question**: Should users be permitted to mute or opt out of specific notification categories (e.g. comment creation, milestone status changes, message posting)?
    - **Current Implementation (Step 17a)**: All generated notification types are delivered to the recipient's in-app notification queue without per-user muting preferences.
    - **Policy Alternatives**:
      - Introduce a user notification settings preference table allowing granular opt-out per notification category.
      - Enforce mandatory notifications for direct task assignments and status transitions while allowing optional muting for general comments or milestone updates.

42. **Administrative Notification Scoping for HR Admins**
    - **Question**: Should `hr_admin` receive system-level or administrative notifications (e.g., employee account deactivation, work role assignment, work log compliance alerts), or are admin notifications exclusive to `system_admin`?
    - **Current Implementation (Step 17a)**: Notifications are scoped to individual users (`userId`). Administrative notifications have not yet been wired to any role triggers.
    - **Policy Alternatives**:
      - Deliver employee profile and work role lifecycle notifications to both `system_admin` and `hr_admin`.
      - Route only compliance and shift mismatch alerts to `hr_admin`, keeping core security/auth alerts exclusive to `system_admin`.

---

## 6. Live Notification Delivery (SSE) Policies (Step 18a)

43. **Maximum Concurrent SSE Streams Per User and Globally**
    - **Question**: Are the current in-memory caps of 5 concurrent SSE streams per user (evicting the oldest) and 500 concurrent streams globally (refusing the 501st with HTTP 503) appropriate for IMAC's office concurrency?
    - **Current Implementation (Step 18a)**: Hardcoded in `apps/api/src/services/notificationStream.ts` (`MAX_STREAMS_PER_USER = 5`, `MAX_TOTAL_STREAMS = 500`).
    - **Policy Alternatives**:
      - Make limits configurable via `SystemSetting` or environment variables if staff routinely open more than 5 browser tabs or company headcount exceeds 500 concurrent tabs.

44. **Single-Server In-Memory SSE Registry Limitation**
    - **Question**: Should live notification delivery be migrated to a shared pub/sub broker (e.g. PostgreSQL `LISTEN/NOTIFY` or Redis) before horizontal scaling?
    - **Current Implementation (Step 18a)**: Uses an in-memory `Map<userId, Set<StreamEntry>>` inside a single Node.js API process. If multiple API instances are deployed behind a load balancer, a notification triggered on instance A will not push over an SSE stream connected to instance B (clients on instance B would rely on the 60s fallback or tab-focus refetch).

---

## 7. Daily Work Log Reminder Job Policies (Step 18b)

45. **Reminder Time & Enabled Default**
    - **Question**: Should `worklog.reminder.enabled` default to `false` or `true` in production, and is `17:00` (`Asia/Kathmandu`) the preferred reminder time?
    - **Current Implementation (Step 18b)**: Reads `worklog.reminder.enabled` (default `'false'`) and `worklog.reminder.time` (default `'17:00'`) from `SystemSetting` on every tick; rows are not seeded in `prisma/seed.ts`.

46. **Working Days Assumption (Mon–Fri vs Nepal Sun–Fri Workweek)**
    - **Question**: `EmployeeProfile` currently stores only `workingDaysPerWeek` (default `5`) with no explicit weekday list. Should `workingDaysPerWeek = 5` represent Monday–Friday or Nepal's Sunday–Friday workweek?
    - **Current Implementation (Step 18b)**: Mapped in `WORKING_DAYS_BY_COUNT` (`5` = Monday to Friday `[1, 2, 3, 4, 5]`). This is a documented assumption; the Nepal Sunday–Friday workweek is **not** applied.

47. **Manager Summary Notifications**
    - **Question**: Should project managers or HR admins receive a daily summary of staff who missed submitting their work log?
    - **Current Implementation (Step 18b)**: Reminders are sent only to individual eligible employees; no manager summary notifications are generated.

48. **Public Holidays & Approved Leave Exclusion**
    - **Question**: How should public holidays and approved leave be excluded from daily work log reminders?
    - **Current Implementation (Step 18b)**: No holiday calendar or leave management exists yet; `isOnApprovedLeave(userId, date)` is a `TODO` hook returning `false`.

49. **Single-Server Missed Tick Limitation**
    - **Question**: Should a missed reminder (e.g., if the API server was down past `17:00` until after midnight Kathmandu time) be sent retroactively the next day?
    - **Current Implementation (Step 18b)**: Single-server 5-minute interval; a tick missed while the API is down is **not** retried after the Kathmandu calendar day ends.

---

## 8. Dashboard Summary API Policies (Step 20a)

50. **Dashboard Week Start Assumption (`hoursLoggedThisWeek`)**
    - **Question**: Should `hoursLoggedThisWeek` on `project_manager` dashboard summaries start on Monday (ISO week) or Sunday (Nepal Sunday–Friday workweek)?
    - **Current Implementation (Step 20a)**: Uses Monday 00:00 in `Asia/Kathmandu` as the week start (`weekStartUtc` to exclusive `nextWeekStartUtc`). This aligns with the `WORKING_DAYS_BY_COUNT` Mon–Fri assumption in `workLogReminder.ts`.

51. **Step 21/22 Performance Note: Missing `AuditLog` `(action, createdAt)` Index**
    - **Observation (Step 20a)**: `AuditLog` currently has no indexes on `action` or `createdAt`. `GET /api/dashboard/summary` for `system_admin` bounds `failedLoginsLast24h` by `createdAt >= now - 24h`, which will perform a sequential scan on `AuditLog` until a composite index on `(action, createdAt)` is added in a future schema/indexing pass (Step 21/22).

