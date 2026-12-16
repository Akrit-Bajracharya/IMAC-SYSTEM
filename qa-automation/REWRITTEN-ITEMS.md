# Rewritten Backlog Items (Current Code Citations)

Every `REWRITTEN` item below updates stale paths, personas, or permission expectations in `docs/HAND-TEST-BACKLOG.md` to match the current codebase rules.

---

## 1. Permission & Role-Rule Rewrites

### `TEST-11-03` — Leave `requiresDocumentAfterDays` Upload & Privacy Scoping
- **Citations**:
  - `apps/api/src/lib/permissions.ts:161-163` (`leaveRequest:readApprovals` and `leaveRequest:decide` return `role === 'system_admin'`)
  - `apps/api/src/routes/leave.ts:560` (`GET /api/leave/requests/approvals` -> `requirePermission('leaveRequest:readApprovals')`)
  - `apps/api/src/routes/leave.ts:625` & `825` (`POST /api/leave/requests/:id/approve` & `/reject` -> `requirePermission('leaveRequest:decide')`)
  - `apps/web/src/router/index.tsx:279-280` (`/admin/leave-approvals` under `allowedRoles={['system_admin']}`)
  - `apps/api/src/routes/attachments.ts:183-194` (standing rule: whether `demo_pm`/`demo_hr` may read a leave attachment via `/api/attachments` is recorded as `INFO`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1715-1725`):
  > Role to Log In As: `demo_dev` (requester), `demo_pm` (manager), `demo_hr` (`hr_admin`), `demo_designer` (unrelated employee)
  > 3. Log in as `demo_pm` (Leave Approvals) and `demo_hr`, confirm the supporting document is visible and downloadable (read-only).
  > 4. Approve or reject the request as `demo_pm`, then verify `demo_dev` can still download the document but can no longer upload or delete it.
- **REWRITTEN**:
  > Role to Log In As: `demo_dev` (requester), `demo_admin` (`system_admin`, sole leave approver), `demo_hr` (`hr_admin`), `demo_pm` (`project_manager`), `demo_designer` (unrelated employee)
  > 3. Log in as `demo_admin` and open `/admin/leave-approvals`; verify the supporting document is visible and downloadable (read-only). Verify `demo_pm` and `demo_hr` get `403` on `GET /api/leave/requests/approvals` and have no Leave Approvals screen. Record `demo_pm` and `demo_hr` direct attachment read status as `INFO` per standing rule.
  > 4. Approve or reject the request as `demo_admin`; verify `demo_pm` and `demo_hr` get `403` on `POST /api/leave/requests/:id/approve`; verify `demo_dev` can still download the document but receives `409 leave_attachments_locked` on upload/delete.
  > 5. Verify `demo_designer` cannot download the leave document (`403 forbidden`).

### `TEST-16-01` — Dashboard Leave & Overtime Summary Cards Across All 5 Roles
- **Citations**:
  - `apps/api/src/lib/permissions.ts:161-163` (`leaveRequest:readApprovals` and `leaveRequest:decide` = `system_admin` only)
  - `apps/api/src/routes/dashboard.ts:188, 316, 524` (`leaveRequestsAwaitingMyDecision` is live only for `system_admin`, hardcoded `0` for `hr_admin` and `project_manager`)
  - `apps/web/src/lib/dashboardHelpers.ts:205-253, 323-335, 420-430` (`leaveRequestsAwaitingMyDecision` card rendered only for `system_admin`)
  - `apps/web/src/router/index.tsx:244-246, 372-374` (`/admin` and `/employee`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1598-1599`):
  > 2. Log in as `demo_pm` and open `/employee`; inspect the personal leave/overtime cards plus "Leave Awaiting My Decision" and "Overtime Awaiting My Decision".
  > 3. Log in as `demo_hr` and `demo_admin` and open `/admin`; inspect "Staff on Leave Today", "Leave Awaiting My Decision", and "Overtime Awaiting My Decision".
- **REWRITTEN**:
  > 2. Log in as `demo_pm` and open `/employee`; inspect personal leave/overtime cards plus `"Overtime Awaiting My Decision"` (verify **no** `"Leave Awaiting My Decision"` card appears).
  > 3. Log in as `demo_hr` and open `/admin`; inspect `"Staff on Leave Today"` and `"Overtime Awaiting My Decision"` (verify **no** `"Leave Awaiting My Decision"` card appears).
  > 4. Log in as `demo_admin` and open `/admin`; inspect `"Staff on Leave Today"`, `"Leave Awaiting My Decision"`, and `"Overtime Awaiting My Decision"`.

### `TEST-16-03` — Leave & Overtime Reports and Safe CSV Download
- **Citations**:
  - `apps/api/src/lib/permissions.ts:177-184` (`leaveReport:read` / `overtimeReport:read` = `system_admin || hr_admin` only; `leaveReport:readTeam` / `overtimeReport:readTeam` = `system_admin || hr_admin || project_manager`)
  - `apps/api/src/routes/admin/reports.ts:32-65` (`/api/admin/leave/report*` and `/api/admin/overtime/report*` guarded by `leaveReport:read` / `overtimeReport:read`)
  - `apps/api/src/routes/reports.ts:171-201` (`/api/leave/report*` and `/api/overtime/report*` guarded by `leaveReport:readTeam` / `overtimeReport:readTeam`, scoped to `managerUserId` for `project_manager`)
  - `apps/web/src/router/index.tsx:321-327, 425-436` (`/admin/leave-report`, `/admin/overtime-report` for `system_admin`/`hr_admin`; `/employee/leave-report`, `/employee/overtime-report` for `project_manager`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1624-1634`):
  > 4. Attempt to navigate to `/admin/leave-report` or `/admin/overtime-report` as `demo_pm` or `demo_dev`.
  > Expected Result: Non-admin roles receive the Access Denied / Unauthorized screen and `403 forbidden` on the report endpoints.
- **REWRITTEN**:
  > 4. Verify `demo_pm`, `demo_dev`, and `demo_viewer` receive Unauthorized / `403` on `/admin/leave-report`, `/admin/overtime-report`, `/api/admin/leave/report*`, and `/api/admin/overtime/report*`.
  > 5. Log in as `demo_pm`, open `/employee/leave-report` and `/employee/overtime-report`, and verify `demo_pm` sees and exports **only** direct reports (`EmployeeProfile.managerUserId = demo_pm.id`) via `/api/leave/report*` and `/api/overtime/report*`; verify `demo_dev` and `demo_viewer` receive Unauthorized / `403` on `/employee/*-report`, `/api/leave/report*`, and `/api/overtime/report*`.

### `TEST-09A-09` — Daily Work Log Project & Task Pickers, Role Eligibility & Legacy Text
- **Citations**:
  - `apps/web/src/router/index.tsx:289-290` (`/admin/work-log` for `system_admin`, `hr_admin`)
  - `apps/web/src/router/index.tsx:392-396` (`/employee/work-log` under `allowedRoles={['employee', 'project_manager']}`, excluding `viewer` and `hr_admin`)
  - `apps/api/src/lib/permissions.ts:79-80` (`worklog:writeOwn` allows `['system_admin', 'hr_admin', 'project_manager', 'employee']`, denies `viewer`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:98-120`):
  > Sub-items 1–3 navigate to `/employee/work-logs`; Sub-item 4 sends `demo_hr` to `/employee/work-logs`; Sub-item 5 sends `demo_viewer` to Daily Work Log and expects read-only badges / hidden pickers.
- **REWRITTEN**:
  > Sub-items 1–3 navigate to `/employee/work-log`; Sub-item 4 sends `demo_hr` to `/admin/work-log`; Sub-item 5 verifies `demo_viewer` has no Daily Work Log sidebar item, sees `UnauthorizedPage` at `/employee/work-log`, and gets `403` on `POST /api/work-logs`.

---

## 2. Route & Persona Rewrites

### `TEST-09A-06` — Settings 403 Access Refusal for Non-Admins
- **Citations**: `apps/web/src/router/index.tsx:333-340` (`/admin/settings` under `allowedRoles={['system_admin']}`), `apps/api/src/lib/permissions.ts:126-127, 136` (`settings:read` / `settings:update` = `system_admin` only)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:72`): `Attempt to manually navigate to /admin/work-logs/settings in the browser URL bar.`
- **REWRITTEN**: `Attempt to manually navigate to /admin/settings in the browser URL bar (note /admin/work-logs/settings resolves to NotFoundPage * at router/index.tsx:353).`

### `TEST-09A-07` & `TEST-17-02` — No-Profile Admin Tests
- **Citations**: `apps/web/src/router/index.tsx:244-246, 289-290` (`/admin` and `/admin/work-log`), `apps/api/scripts/demoDataDefs.ts:42-119` (all 6 `demo_*` users have profiles; `qa_noprofile_admin` is provisioned in `imac_qa` without an `EmployeeProfile`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:78-80, 1654`): `system_admin (logged in as an account without an EmployeeProfile, such as boss or akrit) ... Navigate to /admin/work-logs`
- **REWRITTEN**: `system_admin without an EmployeeProfile (qa_noprofile_admin in imac_qa) ... Navigate to /admin/work-log (TEST-09A-07) or /admin (TEST-17-02).`

### Plural Work-Log & Dashboard Route Paths
- **Citations**: `apps/web/src/router/index.tsx:244-246` (`/admin`), `289-299` (`/admin/work-log`, `/admin/work-log/history`, `/admin/work-log/export`), `372-374` (`/employee`), `395-405` (`/employee/work-log`, `/employee/work-log/history`, `/employee/work-log/export`)
- **OLD -> REWRITTEN**:
  - `/employee/work-logs` -> `/employee/work-log` (`TEST-09A-01`, `TEST-09A-11`, `TEST-09A-12`, `TEST-12A-07`)
  - `/employee/work-logs/history` -> `/employee/work-log/history` (`TEST-09A-04`, `TEST-DEMO-06`)
  - `/employee/work-logs/export` / `/admin/work-logs/export` -> `/employee/work-log/export` / `/admin/work-log/export` (`TEST-09A-05`)
  - `/admin/dashboard` / `/employee/dashboard` -> `/admin` / `/employee` (`TEST-12A-09`, `TEST-09A-FIX-04`)

### Stale Persona Names
- **Citations**: `apps/api/scripts/demoDataDefs.ts:42-119` (`DEMO_USERS` has `demo_admin`, `demo_hr`, `demo_pm`, `demo_dev`, `demo_designer`, `demo_viewer`; no `boss`, `akrit`, or `demo_dev2`)
- **OLD -> REWRITTEN**:
  - `demo_dev2` -> `demo_designer` (`TEST-17C-02`, `TEST-17C-05`)
  - `boss` / `akrit` -> `demo_admin` (`TEST-09A-14`, `TEST-09A-15`, `TEST-12C-02`, `TEST-12C-13`, `TEST-09A-FIX-01`, `TEST-09A-FIX-04`, `TEST-19A-01..05`, `TEST-19A-FIX-01`, `LIVE-19A-03`, `TEST-19B-01..04`, `TEST-17A-01`, `TEST-17A-03`, `TEST-17B-01`, `TEST-17C-05`, `TEST-18A-04`)

---

## 3. Requirement-Based Audit Log Rewrites (`TEST-DB-01` & `TEST-DB-02`)

### `TEST-DB-01` — Project Lifecycle Append-Only Audit Entries
- **Citations**:
  - `apps/api/src/routes/projects.ts:92-105` (`POST /api/projects` -> `auditLog.create`)
  - `apps/api/src/routes/projects.ts:384-404` (`PATCH /api/projects/:id` -> `auditLog.create`)
  - `apps/api/src/routes/projects.ts:532-544` (`POST /api/projects/:id/members` -> `auditLog.create`)
  - `apps/api/src/routes/projects.ts:685-697` (`DELETE /api/projects/:id/members/:userId` -> `auditLog.create`)
  - `apps/api/src/routes/projects.ts:815-828` (`POST /api/projects/:id/status` -> `auditLog.create`)
  - `apps/api/src/routes/auditLogs.ts:13-21, 44-50` (`PROJECT_MAPPABLE_ENTITY_TYPES`, `PROJECT_ACTIONS`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:667-677`):
  > - `project.created`: records `name`, `startDate`, `targetDate`.
  > - `project.updated`: records changed attributes.
  > - `project.status_changed`: records `status`, `previousStatus`, and non-empty `reason`.
  > - `project.member_added`: records `userId`, `projectRole`.
  > - `project.member_removed`: records `userId`.
  > - **What Must NOT Happen**: No passwords, session secrets, or unhashed sensitive data in snapshots.
- **REWRITTEN**:
  > - Every project lifecycle mutation (project create, update, status change, member add, and member remove) writes one append-only `AuditLog` row with a sensible action name, `entityType: 'project'` and `entityId` matching the project, before/after snapshots that show what changed, and **none** of `description`, `body`, `message`, `note`, `password`, or `token`. (Exact non-schema field/action names are not asserted.)

### `TEST-DB-02` — Task Lifecycle Append-Only Audit Entries and Privacy
- **Citations**:
  - `apps/api/src/routes/tasks.ts:297-311` (`POST /api/projects/:id/tasks`)
  - `apps/api/src/routes/tasks.ts:670-687` (`PATCH /api/projects/:id/tasks/:taskId`)
  - `apps/api/src/routes/tasks.ts:800-814` (`DELETE /api/projects/:id/tasks/:taskId`)
  - `apps/api/src/routes/tasks.ts:1092-1101` & `1186-1195` (`task_dependency.added` / `removed`)
  - `apps/api/src/routes/tasks.ts:1357-1366`, `1457-1466`, `1538-1549` (`comment.created` / `edited` / `deleted`)
  - `apps/api/src/routes/auditLogs.ts:13-21, 54-63` (`PROJECT_MAPPABLE_ENTITY_TYPES`, `PROJECT_ACTIONS`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:679-689`):
  > - `task.created`: records `title`, `status`, `assigneeUserId`.
  > - `task.updated`: records changed fields.
  > - `task.deleted`: records `subtaskCount` and `commentCount` in `beforeSnapshot`, but **strictly omits task `description`** to protect user privacy.
  > - `task_dependency.added` & `task_dependency.removed`: records `dependsOnTaskId`.
  > - `comment.created`, `comment.edited`, `comment.deleted`: records `taskId`, but **strictly omits comment `body`** from audit snapshots.
- **REWRITTEN**:
  > - Every task/comment lifecycle mutation (task create, update, assign, dependency add and remove, comment create, edit, and delete, and task delete) writes one append-only `AuditLog` row with a sensible action name, correct entity (`task` / `comment`) and `entityId`, before/after snapshots that show what changed, and **none** of `description`, `body`, `message`, `note`, `password`, or `token`. (Exact non-schema field/action names are not asserted; additionally `TEST-DB-02` records the `DELETE` HTTP response and verifies `AuditLog` contains `action = 'task.deleted'` for the deleted root task ID.)

---

## 4. Batch 2 Rewrites (Notifications API & Step 27 Leave-Document Check)

### `TEST-17A-01` — Own Notifications List and Unread Count
- **Citations**:
  - `apps/api/scripts/demoDataDefs.ts` (seeds zero `Notification` rows in `imac_demo`; `demo_admin` is `system_admin`, not `boss`)
  - `apps/api/src/lib/permissions.ts:98-101` (`notification:read` allowed for all 5 roles)
  - `apps/api/src/routes/notifications.ts:79-99, 130-235` (`GET /api/notifications/unread-count`, `GET /api/notifications` scoped to `userId`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1202-1210`):
  > Role to Log In As: `employee` (`demo_dev`), `project_manager` (`demo_pm`), `system_admin` (`boss`).
  > Assumes pre-existing notifications and checks `?unreadOnly=true` and `?offset=0&limit=5`.
- **REWRITTEN**:
  > Use `demo_admin` instead of `boss`. Require non-empty app-generated notifications (mark `BLOCKED` if empty). On `?unreadOnly=true`, assert every returned item has `readAt === null` and the fixture-marked-read notification ID is omitted (without asserting `items.length < total`).

### `TEST-17A-03` — Refusal of Mutating Methods and Direct Creation
- **Citations**: `apps/api/src/app.ts:192, 196-198` (`/api/notifications` mounted behind `csrfMiddleware`; unmatched methods fall through to 404 `'Route not found'`)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1242-1244`):
  > Log in as `boss` and send 6 mutating requests.
- **REWRITTEN**:
  > Log in as `demo_admin` and include a valid `x-csrf-token` header on all mutating requests so 404 `{ error: 'not_found', message: 'Route not found' }` comes from the router/404 handler rather than CSRF 403.

### `TEST-17C-01`, `17C-02`, `17C-04`, `17C-05` — API Notification Assertions
- **Citations**:
  - `apps/api/src/routes/tasks.ts:329-349, 677-712, 952-975` (`task.assigned`, `task.status_changed`)
  - `apps/api/src/routes/messages.ts:388-413` (`message.converted_to_task` without message body)
  - `apps/api/src/routes/projects.ts:544-563` (`project.member_added`)
  - `apps/api/src/services/notifications.ts:108-166` (`filterActiveProjectRecipients`, `createNotification` self-suppression)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1344-1396`):
  > Checks header bell badge counts/dropdowns in the browser, `demo_dev2`, and `boss`.
- **REWRITTEN**:
  > Replace `demo_dev2` -> `demo_designer` and `boss` -> `demo_admin`. Verify notifications via `GET /api/notifications` using specific `type` + `entityId` + recipient assertions (and payload allow-list checks) rather than UI bell dropdowns; treat `unreadCount` deltas as secondary diagnostic notes in case background `work_log.reminder` notifications arrive between steps.

### `LEAVE-DOCUMENT-CHECK` (updates standing `INFO` rule for Step 27 F-1)
- **Citations**:
  - `apps/api/src/lib/permissions.ts:187-188` (`attachment:read`)
  - `apps/api/src/routes/attachments.ts:157-193, 308-352, 572-599` (`leave_request` read access: `isRequester || isAdmin` only; `isUserEligibleLeaveApprover` removed by Step 27 F-1)
- **OLD** (`docs/HAND-TEST-BACKLOG.md:1715-1725` / Pilot standing rule):
  > Allowed `demo_pm` (`managerUserId`) to read direct reports' `leave_request` attachments (or recorded as `INFO`).
- **REWRITTEN**:
  > Real PASS/FAIL check on both `GET /api/attachments/:id/download` and `GET /api/attachments?entityType=leave_request&entityId=...` for a `demo_dev` leave document: `demo_dev` = `200`, `demo_admin` = `200`, `demo_hr` = `200`, `demo_pm` = `403`, `demo_designer` = `403`, `demo_viewer` = `403`.
