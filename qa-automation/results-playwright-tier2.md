# Playwright Tier 2 QA Results (`imac_qa`)

- **Executed At (Asia/Kathmandu)**: `2026-12-17, 10:07:44`
- **Web URL -> API Proxy**: `http://localhost:5173` -> `http://127.0.0.1:3001`
- **Database Proof**: `current_database() = imac_qa`, verified live via `qa_noprofile_admin` (`ace969f1-146b-439c-a2d1-3e167449a91b`)
- **Total Logins Used**: 7 (1 DB-proof login + 6 UI logins once per role, 0 failed logins)
- **QA FIXTURES**: project=`17432f6f-3c98-44a8-8a2c-fdde65b45e19`, task=`edc82c8f-45f3-4bca-a33d-21861457c25a`
- **Database State Note**: Tier 2 leaves `QA FIXTURES` leave, overtime, project, and time-log records in `imac_qa`.
- **Totals**: **PASS**: 12 | **FAIL**: 1 | **BLOCKED**: 8 | **Total**: 21 | **Retried Checks**: 0

## Results Table

| Check ID | Area | Role | Status | Retries | Summary | Actual / Details | Screenshot |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `PW2-LV-01` | Leave | `demo_hr, demo_pm` | **PASS** | 0 | HR and PM have no Leave Approvals nav/control, denied UI on typed URL, and 403 on approve API | demo_hr: navLinks=0, /admin/leave-approvals->h1(403), approveBtns=0, GET approvals=403, POST approve=403 \| demo_pm: navLinks=0, /employee/leave-approvals->h1(404), approveBtns=0, GET approvals=403, POST approve=403 | — |
| `PW2-WL-01` | Work Log | `demo_viewer` | **PASS** | 0 | Viewer has no work log nav items, sees 403 on all 3 routes, and gets 403 on POST /api/work-logs | navLinks=0 \| /employee/work-log,/history,/export -> h1(403) \| POST /api/work-logs -> 403 | — |
| `PW2-WL-02` | Work Log | `demo_hr` | **PASS** | 0 | HR is refused on /employee/work-log (403); POST /api/work-logs recorded as INFO | /employee/work-log -> h1(403) \| INFO: POST /api/work-logs (demo_hr) -> HTTP 400 | — |
| `PW2-LV-02` | Leave | `demo_dev` | **BLOCKED** | 0 | demo_dev submits leave request with date range and sees Pending in My Leave | Could not find 2 consecutive free working days + 1 separate free working day in 2026 | — |
| `PW2-LV-03` | Leave | `demo_admin, demo_dev` | **BLOCKED** | 0 | System admin approves leave request and status/balance update | Blocked because PW2-LV-02 did not create a pending leave request | — |
| `PW2-LV-04` | Leave | `demo_dev, demo_hr, demo_pm` | **BLOCKED** | 0 | HR and PM direct approve API call on live pending request is refused (403) | Could not find 2 consecutive free working days + 1 separate free working day in 2026 | — |
| `PW2-LV-05` | Leave | `demo_dev` | **BLOCKED** | 0 | Employee cancels pending leave request via UI | Blocked because PW2-LV-04 did not create a pending request to cancel | — |
| `PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime` | Tier 2 Overtime Workflows | `unknown` | **FAIL** | 0 | PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime | Error: [2mexpect([22m[31mlocator[39m[2m).[22mtoBeVisible[2m([22m[2m)[22m failed  Locator: getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first() Expected: visible Timeout: 10000ms Error: element(s) not found  Call log: [2m  - Expect "toBeVisible" getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first() with timeout 10000ms[22m [2m  - waiting for getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first()[22m  | — |
| `PW2-OT-02` | Overtime | `demo_dev` | **BLOCKED** | 0 | Self-approval of overtime request is refused | Blocked because PW2-OT-01 did not create an overtime request | — |
| `PW2-OT-03` | Overtime | `demo_pm` | **BLOCKED** | 0 | Manager (demo_pm) approves direct report overtime request | Could not confirm demo_pm is demo_dev managerUserId via API | — |
| `PW2-OT-04` | Overtime | `demo_dev` | **BLOCKED** | 0 | Duplicate overtime date shows expected error message | Blocked because PW2-OT-01 did not create an initial overtime request | — |
| `PW2-OT-05` | Overtime | `demo_dev` | **BLOCKED** | 0 | Daily and weekly overtime caps produce exact error messages | No eligible overtime week plan available | — |
| `PW2-PRJ-01` | Projects & Tasks | `demo_pm` | **PASS** | 0 | PM creates project, adds members, creates/assigns/updates task, and posts comment | projectId=9132e24d-7376-4c2a-b46c-37acabcd06fa, taskId=f4f56663-e95b-4903-90ea-bb945004a0ba, assignee=1d95a662-3c63-4181-bb7f-10e3f68ce7b5, status=in_progress, commentId=62889559-34dd-444a-a7b5-669bd4c8ad5d | — |
| `PW2-PRJ-02` | Projects & Tasks | `demo_viewer` | **PASS** | 0 | Viewer reads project/task/comment with all mutating UI controls hidden and API returning 403 | projectId=9132e24d-7376-4c2a-b46c-37acabcd06fa, taskId=f4f56663-e95b-4903-90ea-bb945004a0ba, mutatingControls=0, API(createTask/status/comment)=403/403/403 | — |
| `PW2-PRJ-03` | Projects & Tasks | `demo_designer` | **PASS** | 0 | Non-member demo_designer cannot open project in UI or API | projectId=9132e24d-7376-4c2a-b46c-37acabcd06fa, UI=Project Not Found, GET /api/projects/9132e24d-7376-4c2a-b46c-37acabcd06fa -> 404 | — |
| `PW2-WL-03` | Work Log | `demo_dev` | **PASS** | 0 | demo_dev fills and submits daily work log; API confirms status=submitted and totalHours=8 | workLogId=029c0222-fc1f-452c-9e5b-5616f203f6b7, date=2026-11-26, role=[DEMO] Full Stack Engineering, hours=8, status=submitted | — |
| `PW2-WL-04` | Work Log | `demo_dev` | **PASS** | 0 | History and Export work log pages load and export endpoint returns 200 xlsx | history(by-month)=200, export=200 (after 2026-11-26) | — |
| `PW2-NTF-01` | Notifications | `demo_dev, demo_pm` | **PASS** | 0 | task.assigned notification created and bell badge matches API unreadCount | notificationId=20180c49-2738-4ada-bbe7-c6dcce2d9715, type=task.assigned, entityId=a8a5547e-d469-4214-a8e5-9fd4e991f3b9, badge=64, apiUnreadCount=64 \| NOTE: delta matched baseline+1 (63->64) | — |
| `PW2-NTF-02` | Notifications | `demo_dev` | **PASS** | 0 | Marking notification as read updates bell badge and matches API unreadCount | notificationId=20180c49-2738-4ada-bbe7-c6dcce2d9715, unreadCount=64->63 | — |
| `PW2-TL-01` | Time Logs | `demo_designer` | **PASS** | 0 | demo_designer logs 1.5h on task via UI and API persists time log | timeLogId=67bbe9ff-20b1-40f3-b614-0334477afc04, projectId=af1fd313-7fb5-45c4-b4d9-39e49501e4df, taskId=5c65af92-f505-4d67-9bdd-60f9d5c08903, workDate=2026-12-17, hours=1.5 | — |
| `PW2-TL-02` | Time Logs | `demo_pm, demo_admin` | **PASS** | 0 | Non-authors see zero edit/delete controls in UI and receive 403 on PATCH/DELETE | timeLogId=67bbe9ff-20b1-40f3-b614-0334477afc04 \| demo_pm: UI edit=0/del=0, API PATCH=403/DELETE=403 \| demo_admin: UI edit=0/del=0, API PATCH=403/DELETE=403 | — |

## Detailed Failures & Blocked Checks

### `PW2-LV-02` (demo_dev) — BLOCKED
- **Summary**: demo_dev submits leave request with date range and sees Pending in My Leave
- **Retries Used**: 0
- **Actual Observed**:
```text
Could not find 2 consecutive free working days + 1 separate free working day in 2026
```

### `PW2-LV-03` (demo_admin, demo_dev) — BLOCKED
- **Summary**: System admin approves leave request and status/balance update
- **Retries Used**: 0
- **Actual Observed**:
```text
Blocked because PW2-LV-02 did not create a pending leave request
```

### `PW2-LV-04` (demo_dev, demo_hr, demo_pm) — BLOCKED
- **Summary**: HR and PM direct approve API call on live pending request is refused (403)
- **Retries Used**: 0
- **Actual Observed**:
```text
Could not find 2 consecutive free working days + 1 separate free working day in 2026
```

### `PW2-LV-05` (demo_dev) — BLOCKED
- **Summary**: Employee cancels pending leave request via UI
- **Retries Used**: 0
- **Actual Observed**:
```text
Blocked because PW2-LV-04 did not create a pending request to cancel
```

### `PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime` (unknown) — FAIL
- **Summary**: PW2-OT-01: Employee (demo_dev) submits overtime request and sees Pending in My Overtime
- **Retries Used**: 0
- **Actual Observed**:
```text
Error: [2mexpect([22m[31mlocator[39m[2m).[22mtoBeVisible[2m([22m[2m)[22m failed

Locator: getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first()
Expected: visible
Timeout: 10000ms
Error: element(s) not found

Call log:
[2m  - Expect "toBeVisible" getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first() with timeout 10000ms[22m
[2m  - waiting for getByTestId('my-overtime-table').locator('tr').filter({ hasText: '2026-11-30' }).first()[22m

```

### `PW2-OT-02` (demo_dev) — BLOCKED
- **Summary**: Self-approval of overtime request is refused
- **Retries Used**: 0
- **Actual Observed**:
```text
Blocked because PW2-OT-01 did not create an overtime request
```

### `PW2-OT-03` (demo_pm) — BLOCKED
- **Summary**: Manager (demo_pm) approves direct report overtime request
- **Retries Used**: 0
- **Actual Observed**:
```text
Could not confirm demo_pm is demo_dev managerUserId via API
```

### `PW2-OT-04` (demo_dev) — BLOCKED
- **Summary**: Duplicate overtime date shows expected error message
- **Retries Used**: 0
- **Actual Observed**:
```text
Blocked because PW2-OT-01 did not create an initial overtime request
```

### `PW2-OT-05` (demo_dev) — BLOCKED
- **Summary**: Daily and weekly overtime caps produce exact error messages
- **Retries Used**: 0
- **Actual Observed**:
```text
No eligible overtime week plan available
```

