# Pilot QA Results (`imac_qa`)

- **Executed At (Asia/Kathmandu)**: `2026-12-16, 10:45:38`
- **Running API**: `http://127.0.0.1:3001`
- **Database Proof**: `current_database() = imac_qa`, verified live via `qa_noprofile_admin` (`ace969f1-146b-439c-a2d1-3e167449a91b`)
- **Total Logins Used**: 6 (once per role, 0 failed logins)
- **Totals**: **PASS**: 17 | **FAIL**: 0 | **BLOCKED**: 0 | **Total**: 17

## Results Table

| Test ID | Suite | Status | Summary | Actual / Details |
| :--- | :--- | :---: | :--- | :--- |
| `TEST-DEMO-08` | Phase 0 (CLI) | **PASS** | demoStatus/demoRemove/demoSeed exit 1 cleanly without ALLOW_DEMO_DATA and without ESM SyntaxError | All 3 scripts exited 1 with ALLOW_DEMO_DATA refusal. |
| `TEST-DEMO-07` | Phase 0 (CLI) | **PASS** | demoStatus/demoRemove refuse synthetic non-demo DATABASE_URL without leaking URL/credentials | Both scripts exited non-zero with imac_demo refusal and zero credential/URL leakage. |
| `TEST-19A-01` | Phase 1 (Read-Only) | **PASS** | Audit Log API RBAC 401/403/200 across all roles |  |
| `TEST-19A-02` | Phase 1 (Read-Only) | **PASS** | Audit Log API PM project scoping & 404 isolation |  |
| `TEST-19A-03` | Phase 1 (Read-Only) | **PASS** | Audit Log API query validation & dynamic Asia/Kathmandu date bounds |  |
| `TEST-19A-04` | Phase 1 (Read-Only) | **PASS** | Audit Log API privacy & snapshot allow-list sanitization (null-actor verified via SEEDED FIXTURE) | Verified on adminItems=100, pmItems=24; null-actor checked via SEEDED FIXTURE (b0cbaa08-ef0f-4037-a27b-f7684508d2ca). |
| `TEST-19A-05` | Phase 1 (Read-Only) | **PASS** | Audit Log API read-only invariant (404/405 on mutations, no read audit entry) |  |
| `TEST-19A-FIX-01` | Phase 1 (Read-Only) | **PASS** | Audit Log API rejects duplicate array & nested object query params with 400 |  |
| `TEST-19A-FIX-02` | Phase 1 (Read-Only) | **PASS** | Audit Log API PM isolation from WorkLogDay / work_log.* rows |  |
| `TEST-19A-FIX-03` | Phase 1 (Read-Only) | **PASS** | Audit Log API fail-closed 403 for employee, hr_admin, and viewer |  |
| `LIVE-19A-01` | Phase 1 (Read-Only) | **PASS** | Live Postgres PM ANY($1) audit log array binding |  |
| `LIVE-19A-02` | Phase 1 (Read-Only) | **PASS** | Live Postgres PM projectId filter, unmanaged 404 & duplicate param 400 |  |
| `LIVE-19A-04` | Phase 1 (Read-Only) | **PASS** | Live Postgres non-manager/non-admin 403 rejection on GET /api/audit-logs |  |
| `LIVE-19A-03` | Phase 1 (Mutating) | **PASS** | Live Postgres project-linked work_log.edited_after_submit never leaks to PM |  |
| `LIVE-19A-05` | Phase 1 (Mutating) | **PASS** | Live Postgres task & message audit snapshot omits sensitive description/body |  |
| `TEST-DB-01` | Phase 1 (Mutating) | **PASS** | Project lifecycle append-only AuditLog entries and snapshot privacy |  |
| `TEST-DB-02` | Phase 1 (Mutating) | **PASS** | Task lifecycle append-only AuditLog entries and privacy | DELETE /api/projects/87758b48-bed3-443b-9ec9-d12619ff6693/tasks/7881080e-f856-4c63-98cc-bbeb2763388b -> HTTP 200 body={"ok":true,"deletedTaskId":"7881080e-f856-4c63-98cc-bbeb2763388b"}; AuditLog(action='task.deleted', entityId='7881080e-f856-4c63-98cc-bbeb2763388b')={"id":"7d51d26c-f0e6-4753-99b1-22774428368d","action":"task.deleted","entityType":"task","entityId":"7881080e-f856-4c63-98cc-bbeb2763388b","actorUserId":"4dc56e98-20a2-42a7-b7d8-bd86cce5fee9","beforeSnapshot":{"title":"QA DB-02 Root Task Updated","projectId":"87758b48-bed3-443b-9ec9-d12619ff6693","commentCount":0,"subtaskCount":0},"afterSnapshot":null,"createdAt":"2026-12-16T05:00:38.005Z"} |

## Known Seed / Environment Findings

- Known demo-seed bug (not fixed per QA rules): apps/api/scripts/demoDataDefs.ts:1425 getDemoAttachments() references non-existent project "[DEMO] Mobile Water-Quality Monitoring App" instead of one of the 4 seeded DEMO_PROJECTS.
- SEEDED FIXTURE (not app-produced): inserted AuditLog row id="b0cbaa08-ef0f-4037-a27b-f7684508d2ca" with actorUserId=null, entityType="project", entityId="16c3e375-4ec3-46fe-a759-23e9dcf2e0ba", action="project.updated", afterSnapshot={name:"QA fixture managed 2026-12-16T05:00:30.504Z"} for TEST-19A-04.
- Disposable fixture projects created in imac_qa: managed="QA fixture managed 2026-12-16T05:00:30.504Z" (16c3e375-4ec3-46fe-a759-23e9dcf2e0ba), unmanaged="QA fixture unmanaged 2026-12-16T05:00:30.504Z" (738addc6-22b9-4618-8171-0271bf9c671b).
