-- Read-only SQL verification queries for Step 20a (Dashboard Summary API)
-- Target database: imac_demo (READ-ONLY — do not execute writes or schema changes)

-- 1. Active users by systemRole (excludes inactive users)
SELECT "systemRole", COUNT(*)::int AS active_count
FROM "User"
WHERE "isActive" = true
GROUP BY "systemRole"
ORDER BY "systemRole";

-- 2. Projects by status
SELECT "status", COUNT(*)::int AS project_count
FROM "Project"
GROUP BY "status"
ORDER BY "status";

-- 3. Overdue tasks across all projects (Asia/Kathmandu today, includes tasks and subtasks)
SELECT COUNT(*)::int AS overdue_tasks_all_projects
FROM "Task"
WHERE "status" <> 'done'
  AND "dueDate" < (NOW() AT TIME ZONE 'Asia/Kathmandu')::date;

-- 4. Active employees & work log status for today (Asia/Kathmandu)
SELECT
  COUNT(*) FILTER (WHERE u."isActive" = true)::int AS active_employees,
  COUNT(*) FILTER (
    WHERE u."isActive" = true
      AND w."status" IN ('submitted', 'approved')
  )::int AS submitted_today,
  COUNT(*) FILTER (
    WHERE u."isActive" = true
      AND (w."id" IS NULL OR w."status" IN ('draft', 'rejected'))
  )::int AS not_submitted_today
FROM "EmployeeProfile" ep
JOIN "User" u ON u."id" = ep."userId"
LEFT JOIN "WorkLogDay" w
  ON w."employeeProfileId" = ep."id"
 AND w."date" = (NOW() AT TIME ZONE 'Asia/Kathmandu')::date;

-- 5. Active employees without an assigned work role
SELECT COUNT(*)::int AS employees_without_work_role
FROM "EmployeeProfile" ep
JOIN "User" u ON u."id" = ep."userId"
WHERE u."isActive" = true
  AND NOT EXISTS (
    SELECT 1 FROM "EmployeeWorkRole" ewr WHERE ewr."employeeProfileId" = ep."id"
  );

-- 6. Failed login attempts in the last 24 hours
SELECT COUNT(*)::int AS failed_logins_last_24h
FROM "AuditLog"
WHERE "action" = 'auth.login.failed'
  AND "createdAt" >= NOW() - INTERVAL '24 hours';
