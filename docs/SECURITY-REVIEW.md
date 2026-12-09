# IMAC System — Security Review (Read-Only)

- **Branch reviewed:** `step-22-security-review` (created from `step-11-attachments`, commit `6411626`)
- **Review mode:** Read-only static code, configuration, and `npm audit` review. No application code, tests, migrations, or configuration files were modified, and no scripts were executed against any database.
- **Scope:** Areas 1–9 across `apps/api`, `apps/web`, `packages/shared`, and `deploy/`.
- **Verification boundary:** Controls marked `UNVERIFIED` below (live PostgreSQL locking/races, live Caddy TLS & proxy forwarding, Docker runtime isolation, and browser-rendered CSP/cookie behavior) cannot be proven by source inspection or Vitest mock suites alone.

---

## Executive Summary & Risk Overview

The codebase demonstrates strong security engineering across recent feature steps: session-cookie auth (`httpOnly`, `sameSite=strict`), Argon2id hashing, double-submit CSRF (`csrf-csrf`), fail-closed parent/membership scoping, transaction-rechecked approvers, atomic `updateMany` approval guards, strict snapshot/notification allow-lists, CSV/Excel formula neutralization, and magic-byte + central-directory-only OOXML attachment inspection.

However, this review identified **13 concrete findings** across **1 High**, **7 Medium**, and **5 Low** severities:

| ID | Severity | Area | Short Summary | Location |
|---|---|---|---|---|
| **DEP-01** | **High** | 7 (Deployment / App) | Missing `trust proxy` causes shared IP rate-limit bucket behind Caddy | `apps/api/src/app.ts:44, 71-137` |
| **AUD-01** | **Medium** | 3 (Audit Log) | `GET /api/audit-logs` lacks `requirePasswordChanged` | `apps/api/src/routes/auditLogs.ts:286-288` |
| **NTF-01** | **Medium** | 4 (Notifications) | 4 notification REST routes lack `requirePasswordChanged` | `apps/api/src/routes/notifications.ts:79-81, 103-105, 130-132, 239-241` |
| **AUTHZ-01** | **Medium** | 5 (Authorization) | `employees` and `work-roles` routes lack `requirePasswordChanged` | `apps/api/src/routes/employees.ts:9`, `workRoles.ts:9` |
| **AUTHZ-03** | **Medium** | 5 / 7 (CSRF) | Shared `csrfMiddleware` checks `req.path === '/csrf'` on all mounts | `apps/api/src/app.ts:154-161, 171-190` |
| **IO-01** | **Medium** | 6 (Input / Settings) | `PATCH /api/admin/settings/:key` leaves non-overtime/attachment keys unvalidated | `apps/api/src/routes/admin/settings.ts:17-56` |
| **ATT-01** | **Medium** | 1 (Attachments) | Attachment upload/delete checks leave status without row lock in `$transaction` | `apps/api/src/routes/attachments.ts:480-508, 695-714` |
| **DEP-02** | **Medium** | 7 / 8 (Containers) | Production Docker image copies `devDependencies` and runs as `root` | `deploy/Dockerfile:13, 28-53` |
| **LVE-01** | **Low** | 2 (Overtime) | `approvedLeave` check runs outside `db.$transaction` / `FOR UPDATE` | `apps/api/src/routes/overtime.ts:303-327` |
| **ATT-02** | **Low** | 1 (Attachments) | Post-commit `rename` can fail after DB row commits; process-local upload cap | `apps/api/src/routes/attachments.ts:553`, `services/attachments.ts:122-140` |
| **AUTHZ-02** | **Low** | 5 (Authorization) | `employees` and `workRoles` rely on `requireAuth` without `can()` | `apps/api/src/routes/employees.ts:9`, `workRoles.ts:9` |
| **IO-02** | **Low** | 6 (Query Input) | `/tasks/overdue` and `/tasks/blocked` coerce invalid `limit` instead of 400 | `apps/api/src/routes/tasks.ts:385-386, 453-454` |
| **DEP-03** | **Low** | 7 (Deployment) | Hardcoded `backup.sh` names, default false password change in Compose, sliding sessions | `deploy/backup.sh:14-19`, `docker-compose.yml:40`, `services/session.ts:36-41` |

---

## Area 1 — Attachments (`routes/attachments.ts`, `services/attachments.ts`)

### What Was Checked (Clean Controls)
- **Magic-byte checks & dangerous prefix rejection:** `validateAttachmentFilename` (`apps/api/src/services/attachments.ts:166-244`) strips control/bidi chars, enforces allow-listed extensions (`.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.docx`, `.xlsx`, `.pptx`), blocks executables/HTML/SVG/archives (`BLOCKED_EXTENSIONS` at `:34-42`), and rejects double extensions (`:219-237`). `detectAndVerifyFileSignature` (`:411-534`) calls `hasDangerousPrefix` (`:363-409`, blocking `MZ`, `#!`, ELF, Mach-O, `<svg`, `<!doctype html`, `<html`, `<script`, `<?xml`) and verifies exact binary headers for PDF (`%PDF-`), PNG, JPEG, and WebP (`RIFF....WEBP`).
- **ZIP central-directory handling (OOXML):** `inspectZipCentralDirectory` (`apps/api/src/services/attachments.ts:248-361`) verifies `PK\x03\x04` (`:254-257`), locates EOCD `PK\x05\x06` (`:265-282`), rejects multi-disk and ZIP64/empty archives (`:291-303`), caps entries at `MAX_ZIP_ENTRIES = 200` (`:31, :305-310`), rejects encrypted archives via `gpFlags & 0x0001` (`:333-336`), walks central-directory headers without decompressing any entry (`:320-358`), rejects `/`, `\`, and `..` entry paths (`:348-354`), and requires `[Content_Types].xml` plus `word/` (`.docx`), `xl/` (`.xlsx`), or `ppt/` (`.pptx`) (`:492-531`).
- **Size, count, and concurrency caps:** Query target is parsed before Multer runs (`routes/attachments.ts:371-377`), parent access is verified before Multer (`:381-387`), per-entity cap is pre-checked (`:390-398`) and re-checked inside `$transaction` (`:500-508`), global concurrency cap of 5 is enforced via `tryAcquireUploadSlot` (`services/attachments.ts:128-140`, returning `429` at `routes/attachments.ts:401-407`), and `runMulterSingleUpload` uses `multer.memoryStorage()` with `files: 1`, `fields: 5`, `parts: 6`, `fileSize: maxBytes` (`:266-279`).
- **Path traversal on `storedName`:** `storedName` is server-generated as `${crypto.randomUUID()}${filenameCheck.ext}` (`routes/attachments.ts:474`), and `resolveSafeUploadPath` (`services/attachments.ts:538-556`) validates `path.basename(storedName) === storedName`, matches `SAFE_STORED_NAME_REGEX`, and checks `resolvedTarget.startsWith(resolvedBase + path.sep)`.
- **Access checks on every list/upload/download/delete:** `resolveAttachmentParentAccess` (`routes/attachments.ts:53-245`) validates UUID (`:60`) and resolves project/task/leave access on `GET /` (`:327`), `POST /` (`:381`), `GET /:id/download` (`:596`), and `DELETE /:id` (`:681`). Task deletion (`apps/api/src/routes/tasks.ts:785-811`) cleans up task + subtask attachments; `DELETE /api/projects/:id` does not exist; leave attachments stay read-only after approval/rejection/cancellation (`routes/attachments.ts:212-231, 492-498, 697-707`).
- **Download headers & streaming:** `GET /:id/download` verifies `resolveSafeUploadPath` (`:611`), stats the file for clean `404` on `ENOENT` (`:617-626`), sets `Content-Type: application/octet-stream`, `Content-Disposition: attachment; ...` via `buildContentDispositionHeaders`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `Content-Security-Policy: default-src 'none'; sandbox` (`:628-635`), and streams via `fs.createReadStream` (`:637-657`).
- **Response leakage & orphan report:** `formatAttachmentRow` (`services/attachments.ts:704-732`) omits both `sha256` and `storedName`. Only `GET /api/attachments/admin/orphans` (`requirePermission('attachment:adminReport')`, `system_admin` only; `routes/attachments.ts:297-314`, `services/attachments.ts:642-689`) returns `storedName` in its read-only diagnostic report.

### Findings

#### `ATT-01` — Medium: TOCTOU race on leave status and `maxPerEntity` during upload/delete
- **Severity:** Medium
- **File & Line:** `apps/api/src/routes/attachments.ts:480-508` (`POST /`) and `apps/api/src/routes/attachments.ts:695-714` (`DELETE /:id`)
- **What is wrong:** Inside `db.$transaction`, `POST /` reads `tx.leaveRequest.findUnique` (`:482-485`) and `tx.attachment.count` (`:500-502`), and `DELETE /:id` reads `tx.leaveRequest.findUnique` (`:697-700`), without acquiring a row lock (`SELECT ... FOR UPDATE`) on the parent `LeaveRequest` (or parent `Project` / `Task`).
- **How it could be abused:** Under PostgreSQL `READ COMMITTED`, concurrent `POST /api/leave/requests/:id/approve` (or `reject`/`cancel`) and `POST /api/attachments` / `DELETE /api/attachments/:id` run in separate transactions without serializing on the `LeaveRequest` row, allowing a document to be attached or deleted after the leave request was conceptually decided. Similarly, two concurrent uploads for the same entity can both observe `countInTx < maxPerEntity` and commit above `maxPerEntity`.
- **Smallest fix:** Acquire `await tx.$queryRaw\`SELECT id FROM "LeaveRequest" WHERE id = ${entityId} FOR UPDATE\`` (and similarly lock the `Task` or `Project` row for `maxPerEntity` enforcement) at the start of the upload/delete transactions. *(PostgreSQL concurrent locking behavior is `UNVERIFIED` by mock tests.)*

#### `ATT-02` — Low: Post-commit temp-file rename failure leaves mismatched DB/disk state; process-local concurrency counter
- **Severity:** Low
- **File & Line:** `apps/api/src/routes/attachments.ts:553-562` and `apps/api/src/services/attachments.ts:122-140`
- **What is wrong:**
  1. `finalizeTempUploadFile(tempFilePath, storedName)` (`routes/attachments.ts:553`) runs *after* `db.$transaction` commits. If `rename()` throws or the process dies between commit and rename, a DB `Attachment` row exists with no final file on disk (and `catch` at `:560-562` unlinks `tempFilePath`, leaving a DB orphan until inspected via `/admin/orphans`).
  2. `activeUploadCount` (`services/attachments.ts:122`) is stored in process memory only.
- **How it could be abused:** Under repeated I/O faults, orphan rows accumulate (`GET /:id/download` safely returns 404). If deployments ever scale horizontally beyond 1 API instance without shared coordination, the global concurrent upload cap becomes `5 * N` instances (and `memoryStorage()` buffers up to `5 * maxFileSizeMb` per worker).
- **Smallest fix:** Keep the single-instance assumption documented (already matched by `deploy/docker-compose.yml:21-48`), log structured alerts on post-commit `finalizeTempUploadFile` failure, and run `/api/attachments/admin/orphans` checks periodically.

---

## Area 2 — Leave and Overtime Approvals (`routes/leave.ts`, `routes/overtime.ts`, `services/*`, `routes/dashboard.ts`)

### What Was Checked (Clean Controls)
- **Self-approval blocked & approver eligibility re-verified in transaction:** Both `POST /api/leave/requests/:id/approve` (`apps/api/src/routes/leave.ts:677-701`), `reject` (`:877-901`), `POST /api/overtime/requests/:id/approve` (`apps/api/src/routes/overtime.ts:549-573`), and `reject` (`:702-726`) re-load the acting `User` inside `db.$transaction` and evaluate `isUserEligibleLeaveApprover` (`actorIsActive`, `actorSystemRole`, `managerUserId`, and `actorUserId !== requesterUserId`). Self-approval returns `403 self_approval_not_allowed` for all roles, including `system_admin` and `hr_admin`.
- **Double-decision race protection:** All four decision routes execute `updateMany({ where: { id, status: 'pending' }, ... })` (`leave.ts:709-725, 904-919`; `overtime.ts:581-597, 729-744`) and return `409 conflict` when `upd.count === 0`. Submit routes acquire `SELECT id FROM "EmployeeProfile" WHERE id = ${profile.id} FOR UPDATE` (`leave.ts:447`, `overtime.ts:327`) before overlap/weekly-cap checks. Leave balance updates use atomic `{ increment }` / `{ decrement }` with post-increment negative balance rollback (`leave.ts:748-764, 1102`).
- **Reason & `decisionNote` isolation:** Submit stores `reason` only on the request table and explicitly omits it from `AuditLog` snapshots (`leave.ts:500-506`, `overtime.ts:377-384`). Approval/rejection/cancel audit snapshots, `Notification` payloads (`NOTIFICATION_PAYLOAD_ALLOW_LIST`), and `GET /api/dashboard/summary` (`routes/dashboard.ts:78-575`) contain zero `reason` or `decisionNote` text.
- **Cancel rules & viewer exclusion:** Cancelling checks requester ownership and `status` via atomic `updateMany({ where: { id, status: existing.status } })` (`leave.ts:1074-1085`, `overtime.ts:890-901`), blocks cancelling approved leave that has already started (`startDateStr <= ktmTodayStr` at `leave.ts:1066-1072`) and approved overtime for today or the past (`workDateStr <= ktmTodayStr` at `overtime.ts:882-888`). `viewer` is excluded from all leave-request and overtime actions in `apps/api/src/lib/permissions.ts:152-167`.

### Findings

#### `LVE-01` — Low: Overtime submit checks `approvedLeave` outside `db.$transaction` / `FOR UPDATE`
- **Severity:** Low
- **File & Line:** `apps/api/src/routes/overtime.ts:303-327`
- **What is wrong:** `POST /api/overtime/requests` queries `db.leaveRequest.findFirst` (`:303-311`) *before* starting `db.$transaction` (`:325`) and taking the `EmployeeProfile` `FOR UPDATE` lock (`:327`).
- **How it could be abused:** If a leave request for that date is approved concurrently in another transaction right after line `311` (and before commit), both an approved leave request and an overtime request can exist for the same employee on the same date. (Note: leave approval after overtime approval is already a documented limitation; moving the check inside `$transaction` closes the submission-time TOCTOU window.)
- **Smallest fix:** Move the `tx.leaveRequest.findFirst` check inside `db.$transaction` immediately after line `327` (`FOR UPDATE`).

---

## Area 3 — Audit Log Scoping (`routes/auditLogs.ts`)

### What Was Checked (Clean Controls)
- **Role & permission gate:** `auditLogsRouter.get('/')` denies by default unless `can(req.user!, 'auditlog:read') || can(req.user!, 'auditlog:readProject')` (`apps/api/src/routes/auditLogs.ts:291-296`), excluding `hr_admin`, `employee`, and `viewer` (`lib/permissions.ts:126, 136-137`).
- **Entity/action separation & SQL safety:** `ADMIN_ONLY_ENTITY_TYPES` (`auditLogs.ts:23-37`) separates admin-only records (`User`, `SystemSetting`, `Session`, `LeaveRequest`, `OvertimeRequest`, `Attachment`, etc.) from `PROJECT_MAPPABLE_ENTITY_TYPES` (`:13-21`). Queries for `project_manager` restrict `actorUserId`, `entityType`, `projectId`, and joined project ownership to active project-manager memberships (`:459-610`). Raw SQL queries use tagged `Prisma.sql` / `Prisma.join` parameterized bindings (`:512-610`).
- **Snapshot allow-listing & query validation:** `beforeSnapshot` and `afterSnapshot` are filtered through `sanitizeSnapshot` against `SYSTEM_ADMIN_ALLOW_LIST` (`:119-190`) or `PROJECT_MANAGER_ALLOW_LIST` (`:192-214`) at `:683-684`. All query parameters are validated as non-empty plain strings (`:303-315`), dates validated as calendar `YYYY-MM-DD`, and `limit`/`offset` strictly bounded (`:425-454`).

### Findings

#### `AUD-01` — Medium: `GET /api/audit-logs` omits `requirePasswordChanged`
- **Severity:** Medium
- **File & Line:** `apps/api/src/routes/auditLogs.ts:286-289`
- **What is wrong:** `auditLogsRouter.get('/')` mounts `requireAuth` (`:288`) without `requirePasswordChanged`.
- **How it could be abused:** A `system_admin` or `project_manager` whose account still has `mustChangePassword: true` (e.g., first login with initial seed credentials or after an admin password reset using a temporary password) can query full or project-scoped audit logs directly via the API before completing the forced password change.
- **Smallest fix:** Add `requirePasswordChanged` to the route middleware (`auditLogsRouter.get('/', requireAuth, requirePasswordChanged, ...)`).

---

## Area 4 — Notifications & SSE (`routes/notifications.ts`, `services/notifications.ts`, `services/notificationStream.ts`)

### What Was Checked (Clean Controls)
- **Payload sanitization:** `NOTIFICATION_PAYLOAD_ALLOW_LIST` (`apps/api/src/services/notifications.ts:9-33`) permits only specific IDs, short titles, statuses, dates, hours, and `compensation`. `sanitizeNotificationPayload` (`:42-73`) drops unknown keys, drops nested objects/arrays/non-finite values, and caps strings at 200 chars; reason text, comments, messages, and passwords are never included.
- **SSE isolation & stream limits:** `registerNotificationStream` (`apps/api/src/services/notificationStream.ts:72-168`) isolates streams in a `Map<userId, Set<StreamEntry>>` (`:31`), caps per-user streams at `MAX_STREAMS_PER_USER = 5` (evicting the oldest stream at `:88-93`), caps global streams at `MAX_TOTAL_STREAMS = 500` (returning `503` JSON before SSE headers in `routes/notifications.ts:35-56`), runs a 60-second read-only session check that closes the stream on expiry, deactivation, or `mustChangePassword` without refreshing `expiresAt` (`notificationStream.ts:129-152`), and `publishToUser` (`:174-183`) emits strictly `{ unreadCount, notificationId? }` — never titles or payload fields.

### Findings

#### `NTF-01` — Medium: Four notification REST endpoints omit `requirePasswordChanged`
- **Severity:** Medium
- **File & Line:** `apps/api/src/routes/notifications.ts:79-81` (`GET /unread-count`), `:103-105` (`POST /read-all`), `:130-132` (`GET /`), and `:239-241` (`POST /:id/read`)
- **What is wrong:** Only `GET /api/notifications/stream` (`routes/notifications.ts:24-25`) applies `requirePasswordChanged`; the four REST routes apply `requireAuth` only.
- **How it could be abused:** A user forced to change their temporary/reset password (`mustChangePassword: true`) can still fetch notification records (`GET /`, including `payload` titles/project names/leave dates) and clear unread state (`POST /read-all`, `POST /:id/read`) before changing their password.
- **Smallest fix:** Apply `notificationsRouter.use(requireAuth); notificationsRouter.use(requirePasswordChanged);` at router level (`routes/notifications.ts:18-20`).

*(Runtime SSE proxy buffering, connection eviction under load, and live session expiration cleanup are `UNVERIFIED` without a live server/Caddy/PostgreSQL test.)*

---

## Area 5 — Authorization Sweep (All Route Files)

### Complete Route & Guard Table

| Router File (`apps/api/src/routes/...`) | Mount Path (`app.ts`) | Endpoints | Auth & Password Guards | Permission / Scope Enforcement |
|---|---|---|---|---|
| `auth.ts` | `/api/auth` | `GET /csrf`, `POST /login`, `POST /logout`, `GET /me`, `POST /change-password` | Public (`/csrf`, `/login`); `requireAuth` (`/logout`, `/me`, `/change-password`) | Intentionally accessible pre-password-change (`change-password` is the unlock flow) |
| `admin/users.ts` | `/api/admin/users` | 8 routes (`POST /`, `GET /`, `GET /:id`, `PATCH /:id/deactivate`, `PATCH /:id/reactivate`, `POST /:id/reset-password`, `PATCH /:id/role`, `PATCH /:id/profile`) | `requireAuth`, `requirePasswordChanged` (`:19-20`) | `requirePermission('user:*')` (`system_admin` only except `user:read`, `user:update` for `hr_admin` too; `:159, 176, 391`) |
| `admin/settings.ts` | `/api/admin/settings` | `GET /`, `PATCH /:key` | `requireAuth`, `requirePasswordChanged` (`:14-15`) | `requirePermission('settings:read' \| 'settings:update')` (`system_admin` only) |
| `admin/workRoles.ts` | `/api/admin/work-roles` | 10 routes (CRUD + `/employees/:employeeId/...` aliases) | `requireAuth`, `requirePasswordChanged` (`:12-13`) | `requirePermission('workrole:*')` (`system_admin` only) |
| `admin/workLogs.ts` | `/api/admin/work-logs` | `PATCH /:id/override` | `requireAuth`, `requirePasswordChanged` (`:24-25`) | `requirePermission('worklog:adminOverride')` (`system_admin` only) |
| `admin/leave.ts` | `/api/admin/leave` | 10 routes (types, holidays, balances allocate/adjust) | `requireAuth`, `requirePasswordChanged` (`:42-43`) | `requirePermission(...)` (`system_admin` and `hr_admin`) |
| `admin/reports.ts` | `/api/admin/leave`, `/api/admin/overtime` | `GET /report` (x2) | `requireAuth`, `requirePasswordChanged` (`:26-31`) | `requirePermission('leaveReport:read' \| 'overtimeReport:read')` (`system_admin` and `hr_admin`) |
| `workRoles.ts` | `/api/work-roles` | `GET /my-roles`, `GET /me` | `requireAuth` ONLY (**no `requirePasswordChanged`**) | **No `can()` call**; filters strictly to caller `req.user!.id` (`:17`) |
| `employees.ts` | `/api/employees`, `/api/directory` | `GET /`, `GET /me`, `GET /:id` | `requireAuth` ONLY (**no `requirePasswordChanged`**) | **No `can()` call**; scopes privileged profile fields to `isSelf \|\| system_admin \|\| hr_admin` (`:22, 174-176`) |
| `workLogs.ts` | `/api/work-logs` | 8 routes (`/by-date`, `/by-week`, `/by-month`, `/export`, `/:id`, `POST /`, `PATCH /:id`, `POST /:id/submit`) | `requireAuth`, `requirePasswordChanged` (`:41-42`) | `requirePermission('worklog:*')`; `/export` blocks non-admin `?employee=` mismatch with `403` (`:249-254`) |
| `projects.ts` | `/api/projects` | 9 project routes (`POST /`, `GET /`, `GET /:id`, `PATCH /:id`, `POST/DELETE /:id/members`, `POST /:id/status`, `GET /:id/summary`, `GET /:id/workload`) | `requireAuth`, `requirePasswordChanged` (`:37-38`) | `can('project:*')` + `resolveProjectAccess` (non-members get 404; project `viewer` denied writes) |
| `tasks.ts` | `/api/projects/:id/tasks` | 14 task/dependency/comment routes | `requireAuth`, `requirePasswordChanged` (`:46-47`) | `can('task:*' \| 'comment:write')` + `resolveProjectAccess` + `canEditTask` / author checks |
| `milestones.ts` | `/api/projects/:id/milestones` | 5 routes (`GET /`, `POST /`, `PATCH /:milestoneId`, `POST .../complete`, `POST .../reopen`) | `requireAuth`, `requirePasswordChanged` (`:19-20`) | `can('task:read' \| 'milestone:manage')` + `resolveProjectAccess` |
| `timeLogs.ts` | `/api/projects/:id/time-logs` | 4 routes (`POST /`, `GET /`, `PATCH /:timeLogId`, `DELETE /:timeLogId`) | `requireAuth`, `requirePasswordChanged` (`:20-21`) | `can('timeLog:*')` + `resolveProjectAccess`; `GET` restricts `?userId=` filter to managers/admin (`403` otherwise); `DELETE` admin-only |
| `messages.ts` | `/api/projects/:id/messages` | 5 routes (`POST /`, `GET /`, `POST .../pin`, `POST .../unpin`, `POST .../convert-to-task`) | `requireAuth`, `requirePasswordChanged` (`:27-28`) | `can('message:*' \| 'task:write')` + `resolveProjectAccess` |
| `leave.ts` | `/api/leave` | 9 routes (`/balances/my`, `/holidays`, `/types`, `/requests/my`, `POST /requests`, `/requests/approvals`, `/:id/approve`, `/:id/reject`, `/:id/cancel`) | `requireAuth`, `requirePasswordChanged` (`:47-48`) | `requirePermission(...)`; `viewer` excluded from requests/approvals; manager/admin + non-self enforced in tx |
| `leaveCalendar.ts` | `/api/leave` | `GET /calendar` | `requireAuth`, `requirePasswordChanged` (`:19-20`) | `requirePermission('leaveCalendar:read')` (`viewer` excluded) |
| `overtime.ts` | `/api/overtime` | 7 routes (`/policy`, `/requests/my`, `POST /requests`, `/requests/approvals`, `/:id/approve`, `/:id/reject`, `/:id/cancel`) | `requireAuth`, `requirePasswordChanged` (`:46-47`) | `requirePermission(...)`; `viewer` excluded; manager/admin + non-self enforced in tx |
| `attachments.ts` | `/api/attachments` | 5 routes (`GET /admin/orphans`, `GET /`, `POST /`, `GET /:id/download`, `DELETE /:id`) | `requireAuth`, `requirePasswordChanged` (`:39-40`) | `requirePermission('attachment:*')` + `resolveAttachmentParentAccess` on every read/upload/download/delete |
| `auditLogs.ts` | `/api/audit-logs` | `GET /` | `requireAuth` ONLY (**no `requirePasswordChanged`**) | `can('auditlog:read') \|\| can('auditlog:readProject')`; PM scoped to managed projects |
| `notifications.ts` | `/api/notifications` | 5 routes (`/stream`, `/unread-count`, `/read-all`, `GET /`, `POST /:id/read`) | `/stream`: `requireAuth` + `requirePasswordChanged`; **other 4 routes: `requireAuth` ONLY** | `can('notification:read' \| 'notification:update')`; queries/updates strictly scoped by `req.user!.id` |
| `dashboard.ts` | `/api/dashboard` | `GET /summary` | `requireAuth`, `requirePasswordChanged` (`:80-81`) | `requirePermission('dashboard:read')`; branches by `req.user!.systemRole`, rejects query params (`:84`) |

- **`routeInventory.test.ts` coverage gap:** `apps/api/src/__tests__/routeInventory.test.ts` asserts unauthenticated (`401`) and project/permission guards for `/api/projects/*` (37 routes), `/api/audit-logs`, `/api/notifications/*` (5), `/api/dashboard/summary`, `/api/admin/leave/*` & `/api/leave/*` (19), `/api/overtime/*` (7), `/api/leave/calendar`, `/api/admin/leave/report`, `/api/admin/overtime/report`, and `/api/attachments/*` (5). Routes for `/api/auth/*`, `/api/admin/users/*`, `/api/admin/settings/*`, `/api/admin/work-roles/*`, `/api/admin/work-logs/*`, `/api/work-roles/*`, `/api/work-logs/*`, and `/api/employees/*` (`/api/directory/*`) are **not** included in `routeInventory.test.ts` (though tested in feature-specific test suites).

### Findings

#### `AUTHZ-01` — Medium: `employees.ts` and `workRoles.ts` lack `requirePasswordChanged`
- **Severity:** Medium
- **File & Line:** `apps/api/src/routes/employees.ts:9` (also mounted at `/api/directory` at `app.ts:186`) and `apps/api/src/routes/workRoles.ts:9`
- **What is wrong:** Both routers call `.use(requireAuth)` without `.use(requirePasswordChanged)`. (Combined with **AUD-01** and **NTF-01**, 3 routers + 4 notification endpoints bypass forced password change.)
- **How it could be abused:** An account with `mustChangePassword: true` (especially an unrotated `system_admin` or `hr_admin` account whose extended fields include `employeeCode`, `startDate`, `managerUserId`, `standardShiftHours`, and `workingDaysPerWeek`) can enumerate the full employee directory (`GET /api/employees`, `GET /api/employees/:id`) and own work roles before setting a new password.
- **Smallest fix:** Add `employeesRouter.use(requirePasswordChanged);` and `workRolesRouter.use(requirePasswordChanged);` immediately after `.use(requireAuth)`.

#### `AUTHZ-02` — Low: `employees.ts` and `workRoles.ts` omit `can()` / `requirePermission()`
- **Severity:** Low
- **File & Line:** `apps/api/src/routes/employees.ts:9, 18-230` and `apps/api/src/routes/workRoles.ts:9, 15-41`
- **What is wrong:** These two routers authorize via `requireAuth` (and inline `systemRole` checks in `employees.ts:22, 176`) without going through `can()` / `requirePermission()` in `apps/api/src/lib/permissions.ts`.
- **How it could be abused:** No immediate privilege escalation exists today because all 5 roles are intentionally permitted to view the directory and own work roles, and `employees.ts` filters sensitive profile fields. However, central RBAC audits or future role restrictions in `permissions.ts` would miss these endpoints.
- **Smallest fix:** Define `directory:read` and `workrole:readOwn` in `apps/api/src/lib/permissions.ts` and guard both routers with `requirePermission(...)`.

#### `AUTHZ-03` — Medium: Shared `csrfMiddleware` exempts `req.path === '/csrf'` across every mounted router
- **Severity:** Medium
- **File & Line:** `apps/api/src/app.ts:154-161, 171-190` and `apps/api/src/routes/admin/settings.ts:28`
- **What is wrong:** `csrfMiddleware` (`app.ts:157`) checks `req.path === '/csrf'`. Because `req.path` inside mounted middleware strips the mount prefix, mounting `csrfMiddleware` on `/api/admin/settings` (`:173`), `/api/projects` (`:187`), `/api/attachments` (`:184`), etc. exempts `POST`/`PATCH`/`DELETE` requests whenever the sub-path is literally `/csrf` — notably `PATCH /api/admin/settings/csrf` hits `adminSettingsRouter.patch('/:key', ...)` with `key = 'csrf'` and **skips `doubleCsrfProtection`**.
- **How it could be abused:** Defense-in-depth `SameSite=Strict` on the session cookie (`routes/auth.ts:125`) currently prevents cross-site browsers from sending `IMAC_SESSION` on top-level/subresource POST/PATCH requests; however, if `SameSite` is ever relaxed to `Lax` or CSRF is relied upon independently, an attacker page could forge `PATCH /api/admin/settings/csrf` against a logged-in admin without a CSRF token (writing `key = 'csrf'` into `SystemSetting`).
- **Smallest fix:** Exempt CSRF solely on `GET /api/auth/csrf` (or check `req.baseUrl === '/api/auth' && req.path === '/csrf'` in `csrfMiddleware`), rather than matching `req.path === '/csrf'` across all routers.

---

## Area 6 — Input, Output, CSV & Excel (`reportHelpers.ts`, `workLogExport.ts`, `settings.ts`, query handling)

### What Was Checked (Clean Controls)
- **XSS sinks:** `git grep -n -E "dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write" apps packages` returned **0 matches**. React JSX renders text safely by default.
- **CSV & Excel formula neutralization:**
  - `escapeCsvCell` (`apps/web/src/lib/reportHelpers.ts:62-75`) strips nulls, converts numbers safely, prefixes leading `/^[\t\r ]*[=+\-@]/` values with `'`, and RFC-4180 quotes values containing `,`, `"`, `\n`, or `\r` across all Leave/Overtime CSV builders (`buildCsvString` `:81-88`).
  - `sanitizeExcelCellText` (`apps/api/src/services/workLogExport.ts:26-35`) prefixes `/^[\t\r\n]/` and `/^\s*[=+\-@]/` with `'` on all user-controlled text fields (`actorName`, `user.displayName`, `profile.employeeCode`, `profile.department`, `workRole.name`, `day.status`, `entry.description`, `entry.projectId`, `entry.taskId`; `:140, 194-196, 237, 278, 339-349`).
- **Falsy numeric & strict query checks:** Checked `projects.ts:912` (`if (t.estimatedHours)` sums `0` harmlessly), `auditLogs.ts:303-315`, `notifications.ts:142-190`, `overtime.ts:130-158`, `leave.ts:150-290`, `admin/reports.ts:45-120`, and `leaveCalendar.ts:43-118` — all use explicit `=== undefined` / strict regex / Zod validation.

### Findings

#### `IO-01` — Medium: `PATCH /api/admin/settings/:key` allows arbitrary keys and unvalidated security setting values
- **Severity:** Medium
- **File & Line:** `apps/api/src/routes/admin/settings.ts:17-56`, `apps/api/src/services/settings.ts:8-12`, and `apps/api/src/services/session.ts:11-12, 36-41`
- **What is wrong:** `updateSettingSchema` only checks `{ value: z.string() }` (`admin/settings.ts:17-19`). Route validation inspects `overtime.*` (`:32-39`) and `attachments.*` (`:40-48`), but **every other key** — including `auth.*`, `session.inactivityTimeoutMinutes`, `worklog.*`, `employee.*`, `leave.*`, or completely arbitrary setting names — is accepted without key allow-listing or value validation. Furthermore, `getSettingNumber` (`services/settings.ts:8-12`) uses `parseInt(val, 10)` with no lower/upper bounds.
- **How it could be abused:** If a `system_admin` (or compromised admin session) sets `session.inactivityTimeoutMinutes` to `"-5"` or `"0"`, `createSession` (`services/session.ts:11-12`) creates sessions with `expiresAt <= now`, immediately locking **all users (including admins)** out of logging in (`session.expiresAt < now` in `getSession` at `:30-33`). Setting `auth.minPasswordLength = "0"` disables password length enforcement (`auth.ts:179-186`); setting `auth.lockoutThreshold = "1"` enables trivial 1-attempt account lockouts. Arbitrary keys can also pollute `SystemSetting`.
- **Smallest fix:** Enforce a strict allow-list of known setting keys in `admin/settings.ts` and validate `auth.*`, `session.*`, `worklog.*`, `employee.*`, and `leave.*` with explicit min/max/enum checks (and clamp `getSettingNumber` bounds in `services/settings.ts`).

#### `IO-02` — Low: Unvalidated `limit` parameter in `/tasks/overdue` and `/tasks/blocked`
- **Severity:** Low
- **File & Line:** `apps/api/src/routes/tasks.ts:385-386` and `apps/api/src/routes/tasks.ts:453-454`
- **What is wrong:** `limitParam` uses `req.query['limit'] ? parseInt(req.query['limit'] as string, 10) : 50` and silently falls back to `50` on `NaN`, out-of-range numbers, or array query parameters (e.g., `?limit=abc` or `?limit[]=10`), instead of returning `400 validation_error`.
- **How it could be abused:** Minor input-validation inconsistency (no DoS since fallback is `50` and max is clamped to `100`, though inconsistent with `listTasksQuerySchema` and Step 19a-fix query string standards).
- **Smallest fix:** Validate `limit` and `cursor` with a strict Zod query schema matching `listTasksQuerySchema`.

---

## Area 7 — Auth, Sessions, Rate Limits, Headers, and Deployment

### What Was Checked (Clean Controls)
- **Passwords & lockout:** Passwords hashed with `argon2id` (`services/password.ts`, `prisma/seed.ts:8-13`), login rate-limited and protected by failed-attempt account lockout (`routes/auth.ts:75-102`).
- **Session storage & cookies:** Session IDs use 64-char `nanoid(64)` stored server-side in PostgreSQL (`services/session.ts:10-16`). Auth cookie sets `httpOnly: true`, `sameSite: 'strict'`, `path: '/'`, and `secure: NODE_ENV === 'production' || SESSION_COOKIE_SECURE === 'true'` (`routes/auth.ts:122-131`). CSRF cookie sets `sameSite: 'strict'`, `secure: config.isProduction` (`lib/csrf.ts:7-11`).
- **Headers, CORS & body limits:** `app.use(helmet())` (`app.ts:47`), single-origin `cors({ origin: config.corsOrigin, credentials: true })` (`:50-55`), and `express.json({ limit: '10kb' })` (`:58`).
- **Network & storage separation (`deploy/`):** PostgreSQL has no published host port (`deploy/docker-compose.yml:4-19`), `UPLOAD_DIR` is `/app/uploads` backed by a named Docker volume (`:33, 46, 68`) never mounted into Caddy (`:55-60`, which serves only `/srv/web` static build + proxies `/api/*`), and Caddy sets `X-Frame-Options DENY`, `X-Content-Type-Options nosniff`, `Referrer-Policy`, and `Permissions-Policy` (`deploy/Caddyfile:20-25`). `seed.ts` fails closed via `requireEnv` (`prisma/seed.ts:16-22`) rather than hardcoding credentials.

### Findings

#### `DEP-01` — High: Express does not configure `trust proxy` behind Caddy reverse proxy
- **Severity:** High
- **File & Line:** `apps/api/src/app.ts:44, 71-137` (`loginLimiter`, `changePasswordLimiter`, `resetPasswordLimiter`, `exportLimiter`, `uploadLimiter`), `deploy/docker-compose.yml:50-65`, and `deploy/Caddyfile:8-10`
- **What is wrong:** `createApp()` never calls `app.set('trust proxy', ...)` (`trust proxy` appears nowhere in `apps/`). In production (`deploy/docker-compose.yml`), all browser requests arrive at `app:3001` via the `caddy` container over the `imac_net` bridge network (`deploy/Caddyfile:8-10`). Consequently, Express resolves `req.ip` to Caddy's internal bridge IP for **every** client.
- **How it could be abused:**
  1. **System-wide rate-limit DoS:** Because all `express-rate-limit` limiters (`loginLimiter` 20/15m, `changePasswordLimiter` 10/15m, `resetPasswordLimiter` 10/15m, `exportLimiter` 15/15m, `uploadLimiter` 30/15m) key on `req.ip` by default, a single user or attacker submitting 20 failed logins (`POST /api/auth/login`) or 30 attachment uploads (`POST /api/attachments`) exhausts the quota for **all legitimate employees across the entire company** for 15 minutes.
  2. **Lost audit/session IP attribution:** Every `AuditLog.ipAddress` and `Session.ipAddress` stores Caddy's container bridge IP rather than client IPs.
- **Smallest fix:** Set `app.set('trust proxy', 1)` in `apps/api/src/app.ts` (before rate limiters/routes) when running behind the single Caddy proxy hop (`deploy/Caddyfile` automatically sends `X-Forwarded-For` from the client connection, though header integrity must be verified in live deployment). *(Live Caddy `X-Forwarded-For` behavior is `UNVERIFIED`.)*

#### `DEP-02` — Medium: Production Docker container runs as `root` and ships `devDependencies` (see also Area 8)
- **Severity:** Medium
- **File & Line:** `deploy/Dockerfile:13, 28-53` and `deploy/docker-compose.yml:21-48`
- **What is wrong:** `deploy/Dockerfile` runs `npm ci` (line `13`, installing both prod and dev dependencies) in the `builder` stage, then copies the full `/app/node_modules` (`:38`) and `/app/apps/api/node_modules` (`:43`) into the `runner` stage without pruning `devDependencies`. Additionally, no `USER` directive is set in `runner`, so Node and `/app/uploads` run as `root` (and `deploy/docker-compose.yml` does not set `SESSION_COOKIE_SECURE` explicitly, relying on `NODE_ENV=production` at `:28`).
- **How it could be abused:** Any vulnerability in the Node runtime or API process executes with container `root` privileges and full access to `/app/uploads` and mounted config; shipping `devDependencies` unnecessarily widens the container attack surface and pulls dev-only vulnerable packages (`vitest`, `tinypool`, `cross-spawn`, `vite`) into production images.
- **Smallest fix:** Run `npm prune --omit=dev` (or install `--omit=dev` in `runner`) before copying `node_modules` into `runner`, create/chown `/app/uploads` to a non-root user, and add `USER node` in `deploy/Dockerfile`. *(Docker image build/runtime is `UNVERIFIED`.)*

#### `DEP-03` — Low: Deployment hardening gaps (`backup.sh`, Compose default flag, sliding sessions, TLS headers)
- **Severity:** Low
- **File & Line:** `deploy/backup.sh:14-19`, `deploy/docker-compose.yml:40`, `deploy/Caddyfile:1-26`, and `apps/api/src/services/session.ts:35-41`
- **What is wrong:**
  1. `deploy/docker-compose.yml:40` defaults `ADMIN_REQUIRE_PASSWORD_CHANGE: ${ADMIN_REQUIRE_PASSWORD_CHANGE:-false}` (safer `.env.production.example:12` sets `true`, but omitting `.env` seeds persistent default admins with `mustChangePassword = false`).
  2. `deploy/backup.sh:14, 18` hardcodes `imac-system-postgres-1` and `imac-system_uploads` and writes unencrypted `.sql.gz` and `.tar.gz` archives to `BACKUP_DIR` without `umask 077` or encryption.
  3. `getSession` (`apps/api/src/services/session.ts:35-41`) extends `expiresAt` indefinitely on every request without an absolute maximum session age.
  4. `deploy/Caddyfile:20-25` does not emit `Strict-Transport-Security` (note `local_certs` at `:2` uses an internal Caddy CA for `imac.local`, appropriate only for trusted LAN clients, not public internet).
- **How it could be abused:** Stolen sessions remain valid indefinitely if replayed within `inactivityTimeoutMinutes`; unencrypted backups or forgotten `ADMIN_REQUIRE_PASSWORD_CHANGE` increases credential/data exposure on host compromise.
- **Smallest fix:** Default `ADMIN_REQUIRE_PASSWORD_CHANGE` to `true` in `docker-compose.yml:40`, add `umask 077` (and optional encryption) to `backup.sh`, and add an absolute `createdAt` lifetime cap check in `getSession`. *(Live Caddy TLS and backup cron execution are `UNVERIFIED`.)*

---

## Area 8 — Dependencies (`npm audit`)

Commands executed on `step-22-security-review` (no installs or edits performed):
- `npm audit --omit=dev --json` (runtime dependencies): **15 total** (**0 critical**, **7 high**, **8 moderate**, **0 low**).
- `npm audit --json` (all workspaces incl. devDependencies): **26 total** (**4 critical**, **8 high**, **14 moderate**, **0 low**).

> **Important Docker finding (see `DEP-02`):** Because `deploy/Dockerfile:13, 38, 43` copies unpruned `node_modules` from `npm ci`, dev-only advisories listed below are currently packaged inside the Docker image even though they are unused at API runtime.

### Runtime (`--omit=dev`) Critical & High Advisories
| Package | Severity | Range | Direct / Transitive | Advisory & Summary | Reachability in IMAC | Fix |
|---|---|---|---|---|---|---|
| `body-parser` | **High** | `<1.20.9` | Transitive (`express`) | `GHSA-27r3-jxmh-p828`: DoS via trailing bytes after compressed request body | Reachable on API HTTP endpoints behind Caddy when compressed bodies are sent (though JSON limit is `10kb`) | Non-breaking update (`fixAvailable: true`) |
| `zod` | **High** | `<4.6.6` | Direct (`api`, `web`, `shared`) | `GHSA-mrhx-c7xc-m3w5`: memory exhaustion validating oversized constrained collections | API exposure mitigated by `express.json({ limit: '10kb' })` (`app.ts:58`) and Multer field caps | Major upgrade (`zod@4.6.7`, evaluate carefully) |
| `react-router` / `react-router-dom` | **High** | `7.0.0 - 7.18.4` | Direct (`apps/web`) | `GHSA-2rq8-3rm6-2w8f` (SSR DoS) & `GHSA-qhgm-jj2j-75wj` (Prototype Pollution in vendored turbo-stream deserializer) | **Not reachable in current architecture**: `apps/web` is a static client-side SPA served by Caddy (`Caddyfile:13-17`), not SSR/turbo-stream | Non-breaking update (`fixAvailable: true`) |
| `follow-redirects` | **High** | `1.16.0 - 1.16.1` | Transitive (`axios` in `web`) | `GHSA-mrwp-f3q8-3g9p`: `sensitiveHeaders` discarded / credentials leaked on cross-realm redirects | **Low/minimal in browser SPA**: browser `axios` uses XHR/Fetch, not Node `follow-redirects` HTTP client | Non-breaking update (`fixAvailable: true`) |
| `exceljs` / `unzipper` | **High** | `unzipper <=0.12.3`, `exceljs >=0.3.1` | Direct (`api`) / Transitive | `GHSA-2756-j7rr-9464`: Zip Slip arbitrary file write in `unzipper` | **Not reachable in current code**: `exceljs` is only called to **generate** `.xlsx` exports (`workLogExport.ts`), never to read/extract untrusted ZIPs; attachment ZIP checks use `inspectZipCentralDirectory` | Audit suggests `exceljs@1.7.0` downgrade; verify `unzipper` exclusion or monitor upstream |

### Dev-Only Critical & High Advisories
| Package | Severity | Range | Advisory & Summary | Reachability |
|---|---|---|---|---|
| `vitest` & `@vitest/coverage-v8` | **Critical** | `vitest <=4.1.10`, `coverage-v8 <=3.2.7` | `GHSA-5xrq-8626-4rwp` (Vitest UI arbitrary file read/exec) + moderate `@vitest/mocker` path traversal | Dev test runner only (not invoked in production, though present in unpruned Docker image `DEP-02`) |
| `tinypool` | **Critical** | `<=2.1.1` | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`: prototype pollution to RCE in worker/run options | Transitive under `vitest` (dev test runner only) |
| `cross-spawn` | **Critical** (+2 High) | `7.0.0 - 7.1.0` | `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`: Windows batch/command & argument injection | Dev CLI/test tooling on Windows hosts (not used at API runtime; prod is Alpine) |
| `vite` | **High** | `<=6.4.3` | `GHSA-587h-7wmj-h5pm`: `launch-editor` Windows existence check bypass (+ moderate dev-server advisories) | Dev server/bundler only (`apps/web`); static output served by Caddy in production |

---

## Area 9 — Missing Controls & Production Risks

1. **No malware / antivirus scanning on uploaded attachments (`UNVERIFIED` / absent):** Magic-byte checks and central-directory OOXML validation block spoofed extensions, HTML/SVG, executables, ZIP64/encrypted ZIPs, and archives >200 entries, and `application/octet-stream` + `nosniff` prevents browser execution. However, valid PDFs containing malicious JavaScript/exploits or Office files containing macros are accepted without AV scanning (e.g. ClamAV).
2. **No per-user or global attachment disk quota:** `attachments.maxPerEntity` limits files per entity, but authenticated project creators/users across many entities can fill the `/app/uploads` Docker volume without a tenant/global storage quota.
3. **Process-local rate limiting and upload slot tracking:** Both `express-rate-limit` (`app.ts:71-137`) and `activeUploadCount` (`services/attachments.ts:122`) are in-memory. Scaling beyond 1 `app` replica would require shared storage (e.g. Redis) to preserve rate-limit and upload concurrency guarantees.
4. **No automated orphan reconciliation or monitoring:** `/api/attachments/admin/orphans` is read-only by design; without operational scheduling/alerting, failed post-commit renames (`ATT-02`) or storage drift will go unnoticed.
5. **No absolute session lifetime cap:** Sliding expiry (`services/session.ts:35-41`) keeps active sessions alive indefinitely until inactivity, logout, deactivation, or password reset.
6. **No encrypted backups or alerting on repeated lockouts:** `deploy/backup.sh` writes plain compressed dumps/tarballs; repeated `auth.login.locked` or `uploadLimiter` `429` events are logged to Pino/AuditLog without external alerting hooks.

---

## Prioritized Fix List

1. **[High — DEP-01]** Set `app.set('trust proxy', 1)` in `apps/api/src/app.ts` so `express-rate-limit` and `AuditLog`/`Session` IP tracking use client IPs forwarded by Caddy rather than sharing one bucket per reverse-proxy container.
2. **[Medium — AUD-01, NTF-01, AUTHZ-01]** Enforce `requirePasswordChanged` on `routes/auditLogs.ts:288`, all routes in `routes/notifications.ts`, `routes/employees.ts:9`, and `routes/workRoles.ts:9`.
3. **[Medium — IO-01]** Add strict key allow-listing and typed value bounds validation for non-`overtime.*`/`attachments.*` keys in `PATCH /api/admin/settings/:key` (`routes/admin/settings.ts`), plus lower/upper bounds in `getSettingNumber` (`services/settings.ts`).
4. **[Medium — AUTHZ-03]** Restrict the `/csrf` exemption in `apps/api/src/app.ts:157` to `GET /api/auth/csrf` only (so sub-paths like `PATCH /api/admin/settings/csrf` cannot bypass `doubleCsrfProtection`).
5. **[Medium — ATT-01]** Lock parent `LeaveRequest` (and `Project`/`Task` for `maxPerEntity`) with `SELECT ... FOR UPDATE` inside `db.$transaction` in `POST /api/attachments` and `DELETE /api/attachments/:id`.
6. **[Medium — DEP-02]** Prune `devDependencies` before copying `node_modules` into the production `runner` stage and run as non-root `USER node` in `deploy/Dockerfile`.
7. **[Medium — Area 8]** Update `body-parser`, `follow-redirects`, and `react-router-dom` via `npm update` / `npm audit fix` (safe minor/patch bumps), and plan `zod` and `vitest`/`vite` major upgrades.
8. **[Low — LVE-01, AUTHZ-02, IO-02, ATT-02, DEP-03]** Move `approvedLeave` check inside `db.$transaction` in `overtime.ts`, add `can()` actions for `employees`/`workRoles`, validate `/tasks/overdue` & `/blocked` `limit` strictly, default `ADMIN_REQUIRE_PASSWORD_CHANGE` to `true` in `docker-compose.yml`, harden `backup.sh` (`umask 077`, dynamic container discovery), and add an absolute session lifetime ceiling.

---

## What Mock-Based Tests Cannot Prove (`UNVERIFIED` at Runtime)

The API test suite uses Vitest mocks for Prisma (`db.*`) and mocked/in-memory setups. Therefore, the following remain **`UNVERIFIED`** against live infrastructure:
1. **Real PostgreSQL locking & isolation:** `SELECT ... FOR UPDATE` serialization in leave submit (`leave.ts:447`), overtime submit (`overtime.ts:327`), `updateMany` concurrent decision races (`leave.ts:709`, `overtime.ts:581`), and `pg_advisory_xact_lock` in `timeLogs.ts` / `workLogs.ts` under real multi-connection PostgreSQL `READ COMMITTED` contention.
2. **Real PostgreSQL constraints & `$queryRaw` SQL:** Live schema execution of `auditLogs.ts` `$queryRaw` filters/joins, cascade behaviors, and `LeaveBalance.used` atomic `{ increment }` / `{ decrement }` precision.
3. **Live Caddy & Docker networking:** `X-Forwarded-For` header behavior, `SameSite=Strict` + `Secure` cookie delivery over HTTPS (`imac.local`), SSE keep-alive/buffering (`X-Accel-Buffering: no`) behind Caddy, and `/app/uploads` volume permissions under Docker.
4. **Real filesystem / crash recovery:** Multer multipart streaming errors, disk-full or crash recovery between DB commit and `finalizeTempUploadFile` rename (`routes/attachments.ts:553`), and `fs.createReadStream` disconnect behavior under slow clients.

---

## Verification Checklist (Areas 1–9)

1. **[x] Area 1 — Attachments:** Checked `routes/attachments.ts` and `services/attachments.ts` (magic bytes, central-directory-only OOXML parser, size/count/concurrency caps, UUID `storedName` traversal guard, per-request parent access checks, `application/octet-stream` + `attachment` + `nosniff`, temp-file rename + `/admin/orphans`, `sha256`/`storedName` omission). Recorded `ATT-01`, `ATT-02`.
2. **[x] Area 2 — Leave & Overtime Approvals:** Checked `routes/leave.ts`, `routes/overtime.ts`, `services/leave.ts`, `services/overtime.ts`, `routes/dashboard.ts` (self-approval denial, in-tx approver re-verification, atomic `updateMany` 409, reason exclusion, cancel rules, viewer exclusion). Recorded `LVE-01`.
3. **[x] Area 3 — Audit Log Scoping:** Checked `routes/auditLogs.ts` (role gates, entity/action separation, PM scoping, parameterized `$queryRaw`, snapshot allow-lists). Recorded `AUD-01`.
4. **[x] Area 4 — Notifications & SSE:** Checked `routes/notifications.ts`, `services/notifications.ts`, `services/notificationStream.ts` (stream isolation, per-user/global caps, read-only session recheck, payload allow-list, SSE minimal payload). Recorded `NTF-01`.
5. **[x] Area 5 — Authorization Sweep:** Inspected all 22 route files in `apps/api/src/routes/` and cross-checked against `routeInventory.test.ts`. Recorded `AUTHZ-01`, `AUTHZ-02`, `AUTHZ-03`.
6. **[x] Area 6 — Input, Output, CSV & Excel:** Grep-checked DOM XSS sinks (0 found), reviewed `reportHelpers.ts` CSV neutralization, `workLogExport.ts` Excel neutralization, `admin/settings.ts`, and query-param validation across routes. Recorded `IO-01`, `IO-02`.
7. **[x] Area 7 — Auth, Sessions, Rate Limits, Headers & Deployment:** Checked `app.ts`, `config.ts`, `auth.ts`, `session.ts`, `csrf.ts`, `middleware/auth.ts`, `prisma/seed.ts`, and `deploy/*`. Recorded `DEP-01`, `DEP-02`, `DEP-03`.
8. **[x] Area 8 — Dependencies:** Ran `npm audit --omit=dev --json` (15 total: 0 critical, 7 high, 8 moderate) and `npm audit --json` (26 total: 4 critical, 8 high, 14 moderate) and classified reachability for all critical/high advisories.
9. **[x] Area 9 — Missing Controls & Production Risks:** Documented AV scanning gap, missing disk quotas, process-local limits/concurrency, manual orphan remediation, infinite sliding sessions, and backup/alerting gaps.
