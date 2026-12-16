# Pilot QA Results (`imac_qa`)

- **Executed At (Asia/Kathmandu)**: `2026-12-16, 09:52:39`
- **Running API**: `http://127.0.0.1:3001`
- **Database Proof**: `current_database() = imac_qa`, verified live via `qa_noprofile_admin` (`ace969f1-146b-439c-a2d1-3e167449a91b`)
- **Total Logins Used**: 6 (once per role, 0 failed logins)
- **Totals**: **PASS**: 16 | **FAIL**: 1 | **BLOCKED**: 0 | **Total**: 17

## Results Table

| Test ID | Suite | Status | Summary | Actual / Details |
| :--- | :--- | :---: | :--- | :--- |
| `TEST-DEMO-08` | Phase 0 (CLI) | **PASS** | demoStatus/demoRemove/demoSeed exit 1 cleanly without ALLOW_DEMO_DATA and without ESM SyntaxError | All 3 scripts exited 1 with ALLOW_DEMO_DATA refusal. |
| `TEST-DEMO-07` | Phase 0 (CLI) | **PASS** | demoStatus/demoRemove refuse synthetic non-demo DATABASE_URL without leaking URL/credentials | Both scripts exited non-zero with imac_demo refusal and zero credential/URL leakage. |
| `TEST-19A-01` | Phase 1 (Read-Only) | **PASS** | Audit Log API RBAC 401/403/200 across all roles |  |
| `TEST-19A-02` | Phase 1 (Read-Only) | **PASS** | Audit Log API PM project scoping & 404 isolation |  |
| `TEST-19A-03` | Phase 1 (Read-Only) | **PASS** | Audit Log API query validation & dynamic Asia/Kathmandu date bounds |  |
| `TEST-19A-04` | Phase 1 (Read-Only) | **PASS** | Audit Log API privacy & snapshot allow-list sanitization (null-actor verified via SEEDED FIXTURE) | Verified on adminItems=100, pmItems=12; null-actor checked via SEEDED FIXTURE (aaf3a1b4-f9bf-4f19-ad45-f0690003e688). |
| `TEST-19A-05` | Phase 1 (Read-Only) | **PASS** | Audit Log API read-only invariant (404/405 on mutations, no read audit entry) |  |
| `TEST-19A-FIX-01` | Phase 1 (Read-Only) | **PASS** | Audit Log API rejects duplicate array & nested object query params with 400 |  |
| `TEST-19A-FIX-02` | Phase 1 (Read-Only) | **PASS** | Audit Log API PM isolation from WorkLogDay / work_log.* rows |  |
| `TEST-19A-FIX-03` | Phase 1 (Read-Only) | **PASS** | Audit Log API fail-closed 403 for employee, hr_admin, and viewer |  |
| `LIVE-19A-01` | Phase 1 (Read-Only) | **PASS** | Live Postgres PM ANY($1) audit log array binding |  |
| `LIVE-19A-02` | Phase 1 (Read-Only) | **PASS** | Live Postgres PM projectId filter, unmanaged 404 & duplicate param 400 |  |
| `LIVE-19A-04` | Phase 1 (Read-Only) | **PASS** | Live Postgres non-manager/non-admin 403 rejection on GET /api/audit-logs |  |
| `LIVE-19A-03` | Phase 1 (Mutating) | **PASS** | Live Postgres project-linked work_log.edited_after_submit never leaks to PM |  |
| `LIVE-19A-05` | Phase 1 (Mutating) | **PASS** | Live Postgres task & message audit snapshot omits sensitive description/body |  |
| `TEST-DB-01` | Phase 1 (Mutating) | **FAIL** | Project lifecycle append-only AuditLog entries and snapshot privacy | Forbidden snapshot key(s) present: [beforeSnapshot.description, afterSnapshot.description] ; Secret project description value appeared in AuditLog snapshot \| Code issue: project.updated logs raw description in beforeSnapshot/afterSnapshot (apps/api/src/routes/projects.ts). \| Actual rows: [{"id":"3845b465-e6dc-4a8d-be01-ff2ab2899ecf","action":"project.created","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":null,"afterSnapshot":{"id":"d0c92462-dd85-44cb-a293-4eff974cea48","name":"QA DB-01 Project 2026-12-16","status":"on_track"}},{"id":"c15cc4b1-aade-4b1c-8525-e1454006d9aa","action":"project.updated","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"name":"QA DB-01 Project 2026-12-16","startDate":"2026-12-16T00:00:00.000Z","targetDate":"2026-12-30T00:00:00.000Z","description":"QA DB-01 private project description"},"afterSnapshot":{"name":"QA DB-01 Project Updated 2026-12-16","startDate":"2026-12-16T00:00:00.000Z","targetDate":"2026-12-30T00:00:00.000Z","description":"QA DB-01 private project description"}},{"id":"c7f4bae7-f49f-44a7-9b28-e5851ffdd17f","action":"project.status_changed","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"status":"on_track"},"afterSnapshot":{"reason":"QA status change audit check","status":"at_risk"}},{"id":"f4e565e8-65d4-4569-9ca7-a07663faefa3","action":"project_member.added","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":null,"afterSnapshot":{"projectRole":"member","targetUserId":"1d95a662-3c63-4181-bb7f-10e3f68ce7b5"}},{"id":"d5002aa9-57dd-41f0-aff3-fdc8667c69b2","action":"project_member.removed","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"projectRole":"member","targetUserId":"1d95a662-3c63-4181-bb7f-10e3f68ce7b5"},"afterSnapshot":null}] |
| `TEST-DB-02` | Phase 1 (Mutating) | **PASS** | Task lifecycle append-only AuditLog entries and privacy | DELETE /api/projects/d0c92462-dd85-44cb-a293-4eff974cea48/tasks/6ce1df10-5ca5-4389-a112-3899b91d0350 -> HTTP 200 body={"ok":true,"deletedTaskId":"6ce1df10-5ca5-4389-a112-3899b91d0350"}; AuditLog(action='task.deleted', entityId='6ce1df10-5ca5-4389-a112-3899b91d0350')={"id":"6290af11-bccb-4e5d-8860-bf465329ae49","action":"task.deleted","entityType":"Task","entityId":"6ce1df10-5ca5-4389-a112-3899b91d0350","actorUserId":"4dc56e98-20a2-42a7-b7d8-bd86cce5fee9","beforeSnapshot":{"title":"QA DB-02 Root Task Updated","projectId":"d0c92462-dd85-44cb-a293-4eff974cea48","commentCount":0,"subtaskCount":0},"afterSnapshot":null,"createdAt":"2026-12-16T04:07:39.114Z"} |

## Detailed Failures & Blocked Tests

### `TEST-DB-01` — FAIL
- **Summary**: Project lifecycle append-only AuditLog entries and snapshot privacy
- **Actual Observed**:
```text
Forbidden snapshot key(s) present: [beforeSnapshot.description, afterSnapshot.description] ; Secret project description value appeared in AuditLog snapshot | Code issue: project.updated logs raw description in beforeSnapshot/afterSnapshot (apps/api/src/routes/projects.ts). | Actual rows: [{"id":"3845b465-e6dc-4a8d-be01-ff2ab2899ecf","action":"project.created","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":null,"afterSnapshot":{"id":"d0c92462-dd85-44cb-a293-4eff974cea48","name":"QA DB-01 Project 2026-12-16","status":"on_track"}},{"id":"c15cc4b1-aade-4b1c-8525-e1454006d9aa","action":"project.updated","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"name":"QA DB-01 Project 2026-12-16","startDate":"2026-12-16T00:00:00.000Z","targetDate":"2026-12-30T00:00:00.000Z","description":"QA DB-01 private project description"},"afterSnapshot":{"name":"QA DB-01 Project Updated 2026-12-16","startDate":"2026-12-16T00:00:00.000Z","targetDate":"2026-12-30T00:00:00.000Z","description":"QA DB-01 private project description"}},{"id":"c7f4bae7-f49f-44a7-9b28-e5851ffdd17f","action":"project.status_changed","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"status":"on_track"},"afterSnapshot":{"reason":"QA status change audit check","status":"at_risk"}},{"id":"f4e565e8-65d4-4569-9ca7-a07663faefa3","action":"project_member.added","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":null,"afterSnapshot":{"projectRole":"member","targetUserId":"1d95a662-3c63-4181-bb7f-10e3f68ce7b5"}},{"id":"d5002aa9-57dd-41f0-aff3-fdc8667c69b2","action":"project_member.removed","entityType":"project","entityId":"d0c92462-dd85-44cb-a293-4eff974cea48","beforeSnapshot":{"projectRole":"member","targetUserId":"1d95a662-3c63-4181-bb7f-10e3f68ce7b5"},"afterSnapshot":null}]
```


## Known Seed / Environment Findings

- Known demo-seed bug (not fixed per QA rules): apps/api/scripts/demoDataDefs.ts:1425 getDemoAttachments() references non-existent project "[DEMO] Mobile Water-Quality Monitoring App" instead of one of the 4 seeded DEMO_PROJECTS.
- SEEDED FIXTURE (not app-produced): inserted AuditLog row id="aaf3a1b4-f9bf-4f19-ad45-f0690003e688" with actorUserId=null, entityType="project", entityId="a65d614b-de07-45a9-9993-848e86506870", action="project.updated", afterSnapshot={name:"QA fixture managed 2026-12-16T04:07:31.166Z"} for TEST-19A-04.
- Disposable fixture projects created in imac_qa: managed="QA fixture managed 2026-12-16T04:07:31.166Z" (a65d614b-de07-45a9-9993-848e86506870), unmanaged="QA fixture unmanaged 2026-12-16T04:07:31.166Z" (a607685d-b566-470a-95a1-f64cd6aa1868).
