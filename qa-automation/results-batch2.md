# Batch 2 QA Results (`imac_qa`)

- **Executed At (Asia/Kathmandu)**: `2026-12-16, 12:47:11`
- **Running API**: `http://127.0.0.1:3001`
- **Database Proof**: `current_database() = imac_qa`, verified live via `qa_noprofile_admin` (`ace969f1-146b-439c-a2d1-3e167449a91b`)
- **Total Logins Used**: 7 (once per role, 0 failed logins)
- **Totals**: **PASS**: 9 | **FAIL**: 0 | **BLOCKED**: 0 | **Total**: 9

## Results Table

| Test ID | Suite | Status | Summary | Actual / Details |
| :--- | :--- | :---: | :--- | :--- |
| `TEST-17A-01` | Batch 2 (Read-Only) | **PASS** | Own notifications list, unread count, unreadOnly, and pagination | Verified scoped lists & matching unreadCounts for demo_dev, demo_pm, demo_admin; ?unreadOnly=true returned only readAt=null items and excluded "d8a38de2-9bdd-4564-8b1f-d461410fd784"; ?offset=0&limit=5 returned 5 items. |
| `TEST-17A-03` | Batch 2 (Read-Only) | **PASS** | Refuse POST/PUT/PATCH/DELETE on /api/notifications with 404 Route not found | All 6 probes returned 404 Route not found (POST /api/notifications->404, PUT /api/notifications->404, PATCH /api/notifications->404, DELETE /api/notifications->404, PUT /api/notifications/d8a38de2-9bdd-4564-8b1f-d461410fd784->404, DELETE /api/notifications/d8a38de2-9bdd-4564-8b1f-d461410fd784->404) |
| `LEAVE-DOCUMENT-CHECK` | Batch 2 (Read-Only) | **PASS** | Leave supporting document download & list access matrix (F-1) | demo_dev (requester): download=200, list=200; demo_admin (system_admin): download=200, list=200; demo_hr (hr_admin): download=200, list=200; demo_pm (direct manager PM): download=403, list=403; demo_designer (unrelated employee): download=403, list=403; demo_viewer (viewer): download=403, list=403 |
| `TEST-17A-02` | Batch 2 (Mutating) | **PASS** | Mark single notification & read-all idempotency, isolation, zero AuditLog writes | Single read on "50d9b890-1c49-44d3-b247-679696f4d7d0" idempotent (200 x2), cross-user & malformed UUID returned 404 Notification not found, demo_pm read-all marked 3 captured notification(s) read (updated=3), AuditLog unchanged (419). |
| `TEST-17C-01` | Batch 2 (Mutating) | **PASS** | Task creation assignment notification (assignee only, no self/unassigned notify) | demo_dev received 1 task.assigned notification (without description); demo_pm received 0 for assigned, self-assigned, and unassigned tasks. |
| `TEST-17C-02` | Batch 2 (Mutating) | **PASS** | Task reassignment notifies only new assignee; unchanged & null emit nothing | Title-only PATCH emitted 0; reassign notified only demo_designer (1) and not demo_dev or demo_pm; assigneeUserId:null emitted 0. |
| `TEST-17C-03` | Batch 2 (Mutating) | **PASS** | Task status change notifies active creator/assignee (deduped, actor & removed member excluded) | Verified active creator notification + actor exclusion, creator==assignee deduplication (count=1), and removed-member exclusion. |
| `TEST-17C-04` | Batch 2 (Mutating) | **PASS** | Message converted to task notifies active author with taskTitle only (no body; non-member excluded) | Active author demo_dev received 1 message.converted_to_task without line-2 body; actor demo_pm and removed author demo_designer received 0. |
| `TEST-17C-05` | Batch 2 (Mutating) | **PASS** | Project member added notifies added user only (self-addition suppressed) | demo_designer received 1 project.member_added notification; demo_pm (actor) and demo_admin (self-add) received 0. |

## Known Seed / Environment Findings

- LEAVE-DOCUMENT-CHECK fixture: reused existing demo_dev leave_request="f4066d1e-db76-45d2-8fce-d0ae70d8b73e" (status=pending, attachment="2c8c8d76-febc-4116-8cfb-3ac6ee1ec44d").
- QA FIXTURES: created disposable Batch 2 setup project "QA batch2 setup 2026-12-16T07:02:06.596Z" (ffbe556f-ac5f-47c2-8df6-dfd24514c691); marked notification "d8a38de2-9bdd-4564-8b1f-d461410fd784" read for TEST-17A-01.
