# Playwright Tier 2 QA Results (`imac_qa`)

- **Executed At (Asia/Kathmandu)**: `2026-12-17, 13:08:26`
- **Web URL -> API Proxy**: `http://localhost:5173` -> `http://127.0.0.1:3001`
- **Database Proof**: `current_database() = imac_qa`, verified live via `qa_noprofile_admin` (`a93ce12f-4edf-4731-a3da-815d7b161cfa`)
- **Total Logins Used**: 7 (1 DB-proof login + 6 UI logins once per role, 0 failed logins)
- **QA FIXTURES**: project=`60baa919-dc72-4590-a2ba-a4c747b3db41`, task=`1992abef-980f-4e93-8a0d-0325f1121808`
- **Database State Note**: Tier 2 leaves `QA FIXTURES` leave, overtime, project, and time-log records in `imac_qa`.
- **Totals**: **PASS**: 20 | **FAIL**: 0 | **BLOCKED**: 1 | **Total**: 21 | **Retried Checks**: 0

## Results Table

| Check ID | Area | Role | Status | Retries | Summary | Actual / Details | Screenshot |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `PW2-LV-01` | Leave | `demo_hr, demo_pm` | **PASS** | 0 | HR and PM have no Leave Approvals nav/control, denied UI on typed URL, and 403 on approve API | demo_hr: navLinks=0, /admin/leave-approvals->h1(403), approveBtns=0, GET approvals=403, POST approve=403 \| demo_pm: navLinks=0, /employee/leave-approvals->h1(404), approveBtns=0, GET approvals=403, POST approve=403 | — |
| `PW2-WL-01` | Work Log | `demo_viewer` | **PASS** | 0 | Viewer has no work log nav items, sees 403 on all 3 routes, and gets 403 on POST /api/work-logs | navLinks=0 \| /employee/work-log,/history,/export -> h1(403) \| POST /api/work-logs -> 403 | — |
| `PW2-WL-02` | Work Log | `demo_hr` | **PASS** | 0 | HR is refused on /employee/work-log (403); POST /api/work-logs recorded as INFO | /employee/work-log -> h1(403) \| INFO: POST /api/work-logs (demo_hr) -> HTTP 400 | — |
| `PW2-LV-02` | Leave | `demo_dev` | **PASS** | 0 | demo_dev submits multi-day leave request and sees Pending in My Leave | leaveRequestId=692e9113-d77e-4bc6-9a86-dcc7197d3fe0, year=2026, type=DEMO_ANNUAL, balanceMode=realBalance(remaining=13), range=2026-12-21..2026-12-22, days=2, status=pending, myLeavePage=1 | — |
| `PW2-LV-03` | Leave | `demo_admin, demo_dev` | **PASS** | 0 | System admin approves leave request; status becomes Approved and balance updates by exact days | leaveRequestId=692e9113-d77e-4bc6-9a86-dcc7197d3fe0, leaveType=DEMO_ANNUAL, year=2026, preBalanceRowExisted=true, balanceMode=realBalance, days=2, used=5->7, remaining=13->11, approvalsPage=1, myLeavePage=1 | — |
| `PW2-LV-04` | Leave | `demo_dev, demo_hr, demo_pm` | **PASS** | 0 | HR and PM direct approve API calls on pending leave request are refused with 403 | leaveRequestId=bcadbf49-b041-41b1-8150-0e4eb863256b (2026-12-23) \| HR POST approve=403 \| PM POST approve=403 \| status=pending | — |
| `PW2-LV-05` | Leave | `demo_dev` | **PASS** | 0 | demo_dev cancels pending leave request via UI and API confirms status=cancelled | leaveRequestId=bcadbf49-b041-41b1-8150-0e4eb863256b, date=2026-12-23, status=cancelled, myLeavePage=1 | — |
| `PW2-OT-01` | Overtime | `demo_dev` | **PASS** | 0 | demo_dev submits overtime request and sees Pending status | overtimeRequestId=2ac33743-60af-4940-a9b7-5171c201a872, workDate=2026-12-07, hours=2, status=pending, myOvertimePage=1 | — |
| `PW2-OT-02` | Overtime | `demo_dev` | **PASS** | 0 | Self-approval refused in UI (no Approve button) and API (403 self_approval_not_allowed) | overtimeRequestId=2ac33743-60af-4940-a9b7-5171c201a872, ownApproveButtons=0, POST approve -> 403 (self_approval_not_allowed) | — |
| `PW2-OT-03` | Overtime | `demo_pm` | **PASS** | 0 | demo_pm (verified managerUserId) approves demo_dev overtime request via UI | overtimeRequestId=2ac33743-60af-4940-a9b7-5171c201a872, managerUserId=4dc56e98-20a2-42a7-b7d8-bd86cce5fee9, workDate=2026-12-07, status=approved, approvalsPage=1 | — |
| `PW2-OT-04` | Overtime | `demo_dev` | **PASS** | 0 | Duplicate overtime date displays exact error alert and returns 409 | workDate=2026-12-07, status=409, UI="An active pending or approved overtime request already exists for this date." | — |
| `PW2-OT-05` | Overtime | `demo_dev` | **BLOCKED** | 0 | Daily and weekly overtime caps produce expected validation/errors | Setup OT on 2026-12-09 (4h) failed: HTTP 500 {"error":"internal_error","message":"An internal error occurred"} (observedWeeklyTotal=4.5h) | — |
| `PW2-PRJ-01` | Projects & Tasks | `demo_pm` | **PASS** | 0 | PM creates project, adds members, creates/assigns/updates task, and posts comment | projectId=fd100225-b3a1-4081-9d63-3ffb70dbe5b8, taskId=ef6b1b28-d3e5-4384-bfbf-d3af07b9d2a7, assignee=1d95a662-3c63-4181-bb7f-10e3f68ce7b5, status=in_progress, commentId=dee4e5c1-8ec6-433d-805a-8a19b4c3e595 | — |
| `PW2-PRJ-02` | Projects & Tasks | `demo_viewer` | **PASS** | 0 | Viewer reads project/task/comment with all mutating UI controls hidden and API returning 403 | projectId=fd100225-b3a1-4081-9d63-3ffb70dbe5b8, taskId=ef6b1b28-d3e5-4384-bfbf-d3af07b9d2a7, mutatingControls=0, API(createTask/status/comment)=403/403/403 | — |
| `PW2-PRJ-03` | Projects & Tasks | `demo_designer` | **PASS** | 0 | Non-member demo_designer cannot open project in UI or API | projectId=fd100225-b3a1-4081-9d63-3ffb70dbe5b8, UI=Project Not Found, GET /api/projects/fd100225-b3a1-4081-9d63-3ffb70dbe5b8 -> 404 | — |
| `PW2-WL-03` | Work Log | `demo_dev` | **PASS** | 0 | demo_dev fills and submits daily work log; API confirms status=submitted and totalHours=8 | workLogId=40e896f4-b579-4f4f-aa82-28ee3e54c31a, date=2026-12-16, role=[DEMO] Full Stack Engineering, hours=8, status=submitted | — |
| `PW2-WL-04` | Work Log | `demo_dev` | **PASS** | 0 | History and Export work log pages load and export endpoint returns 200 xlsx | history(by-month)=200, export=200 (after 2026-12-16) | — |
| `PW2-NTF-01` | Notifications | `demo_dev, demo_pm` | **PASS** | 0 | task.assigned notification created and bell badge matches API unreadCount | notificationId=f6a7e21a-4185-47de-88e8-42f8a4f0c8e2, type=task.assigned, entityId=7674d3a1-d0fb-4011-bb5b-40ba11c38efa, badge=25, apiUnreadCount=25 \| NOTE: delta matched baseline+1 (24->25) | — |
| `PW2-NTF-02` | Notifications | `demo_dev` | **PASS** | 0 | Marking notification as read updates bell badge and matches API unreadCount | notificationId=f6a7e21a-4185-47de-88e8-42f8a4f0c8e2, unreadCount=25->24 | — |
| `PW2-TL-01` | Time Logs | `demo_designer` | **PASS** | 0 | demo_designer logs 1.5h on task via UI and API persists time log | timeLogId=03f1cb97-74cc-42b7-899d-77aa821df22b, projectId=7b70e564-cc74-4573-acba-00ca65361aca, taskId=3729e0bb-c358-4b84-9301-a55d733d9096, workDate=2026-12-17, hours=1.5 | — |
| `PW2-TL-02` | Time Logs | `demo_pm, demo_admin` | **PASS** | 0 | Non-authors see zero edit/delete controls in UI and receive 403 on PATCH/DELETE | timeLogId=03f1cb97-74cc-42b7-899d-77aa821df22b \| demo_pm: UI edit=0/del=0, API PATCH=403/DELETE=403 \| demo_admin: UI edit=0/del=0, API PATCH=403/DELETE=403 | — |

## Detailed Failures & Blocked Checks

### `PW2-OT-05` (demo_dev) — BLOCKED
- **Summary**: Daily and weekly overtime caps produce expected validation/errors
- **Retries Used**: 0
- **Actual Observed**:
```text
Setup OT on 2026-12-09 (4h) failed: HTTP 500 {"error":"internal_error","message":"An internal error occurred"} (observedWeeklyTotal=4.5h)
```

