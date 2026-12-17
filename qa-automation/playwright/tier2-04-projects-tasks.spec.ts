import { assertQaDatabaseUrl } from '../lib/dbGuard.js';
import { expect, test } from '@playwright/test';
import {
  failWithScreenshot,
  loadTier2Meta,
  openRoleContext,
  recordBlocked,
  recordPass,
  waitForAuthHydration,
} from './helpers.js';
import { apiRequestJson, WEB_BASE_URL } from './tier2-fixtures.js';

assertQaDatabaseUrl();

const PRJ_RUN_TAG = `T2P-${Date.now().toString(36)}`;

test.describe('Tier 2 Projects & Tasks Workflows', () => {
  let createdProjectId = '';
  let createdTaskId = '';
  let createdCommentId = '';

  const projectName = `QA FIXTURES: Tier 2 Project ${PRJ_RUN_TAG}`;
  const taskTitle = `QA FIXTURES: Tier 2 Task ${PRJ_RUN_TAG}`;
  const commentBody = `QA FIXTURES: Tier 2 comment ${PRJ_RUN_TAG}`;

  test('PW2-PRJ-01: PM creates project, adds member, creates task, assigns, changes status, adds comment', async ({
    browser,
  }, testInfo) => {
    const area = 'Projects & Tasks';
    const meta = loadTier2Meta();
    const { context, page } = await openRoleContext(browser, 'demo_pm');
    try {
      await page.goto('/employee/projects');
      await waitForAuthHydration(page);
      await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();

      // 1. Create project
      await page.getByRole('button', { name: 'Create Project' }).click();
      const createDialog = page.getByRole('dialog');
      await expect(createDialog).toBeVisible();
      await createDialog.locator('#create-project-name').fill(projectName);
      await createDialog
        .locator('#create-project-desc')
        .fill('QA FIXTURES Tier 2 browser workflow project');

      const [createProjRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url() === `${WEB_BASE_URL}/api/projects` &&
            res.request().method() === 'POST'
        ),
        createDialog.getByRole('button', { name: 'Create Project' }).click(),
      ]);

      const projBody = (await createProjRes.json().catch(() => null)) as { id?: string } | null;
      if (createProjRes.status() !== 201 || !projBody?.id) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `POST /api/projects expected 201, got ${createProjRes.status()}`,
        });
      }
      createdProjectId = projBody!.id!;

      await page.waitForURL(new RegExp(`/employee/projects/${createdProjectId}`), { timeout: 15_000 });
      await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible();

      // 2. Add demo_dev as member and demo_viewer as viewer
      for (const m of [
        { userId: meta.users.demo_dev.id, role: 'member' as const, label: 'Demo Full-Stack Engineer' },
        { userId: meta.users.demo_viewer.id, role: 'viewer' as const, label: 'Demo Stakeholder Viewer' },
      ]) {
        await page.getByRole('button', { name: 'Add Member' }).click();
        const memberDialog = page.getByRole('dialog');
        await expect(memberDialog).toBeVisible();
        await expect(memberDialog.locator('#add-member-user')).toBeVisible();
        await memberDialog.locator('#add-member-user').selectOption(m.userId);
        await memberDialog.locator('#add-member-role').selectOption(m.role);

        const [addRes] = await Promise.all([
          page.waitForResponse(
            (res) =>
              res.url().includes(`/api/projects/${createdProjectId}/members`) &&
              res.request().method() === 'POST'
          ),
          memberDialog.getByRole('button', { name: 'Add to Project' }).click(),
        ]);

        if (addRes.status() !== 201) {
          await failWithScreenshot(page, testInfo, {
            id: 'PW2-PRJ-01',
            area,
            role: 'demo_pm',
            summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
            actual: `POST /api/projects/${createdProjectId}/members (${m.role}) returned ${addRes.status()}`,
          });
        }
        await expect(page.getByText(m.label)).toBeVisible();
      }

      // 3. Create task in Tasks tab
      await page.getByRole('button', { name: 'Tasks' }).click();
      await page.getByRole('button', { name: 'New Task' }).click();
      await expect(page.getByRole('heading', { name: 'Create New Task' })).toBeVisible();
      await page.getByPlaceholder('e.g. Implement user authentication').fill(taskTitle);

      const [createTaskRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/projects/${createdProjectId}/tasks`) &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Create Task' }).click(),
      ]);

      const taskBody = (await createTaskRes.json().catch(() => null)) as { id?: string } | null;
      if (createTaskRes.status() !== 201 || !taskBody?.id) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `POST /api/projects/${createdProjectId}/tasks expected 201, got ${createTaskRes.status()}`,
        });
      }
      createdTaskId = taskBody!.id!;

      const taskLink = page.getByRole('link', { name: taskTitle });
      await expect(taskLink).toBeVisible();
      await taskLink.click();
      await page.waitForURL(
        new RegExp(`/employee/projects/${createdProjectId}/tasks/${createdTaskId}`),
        { timeout: 15_000 }
      );
      await expect(page.getByRole('heading', { level: 1, name: taskTitle })).toBeVisible();

      // 4. Assign task to demo_dev via Edit Task
      await page.getByRole('button', { name: 'Edit Task' }).click();
      const assigneeSelect = page
        .locator('select')
        .filter({ has: page.locator(`option[value="${meta.users.demo_dev.id}"]`) })
        .first();
      await assigneeSelect.selectOption(meta.users.demo_dev.id);

      const [patchTaskRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/api/projects/${createdProjectId}/tasks/${createdTaskId}`) &&
            res.request().method() === 'PATCH'
        ),
        page.getByRole('button', { name: 'Save Changes' }).click(),
      ]);

      if (patchTaskRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `PATCH task assignee returned HTTP ${patchTaskRes.status()}`,
        });
      }
      await expect(page.getByText('Demo Full-Stack Engineer')).toBeVisible();

      // 5. Change task status from todo -> in_progress
      const statusSelect = page
        .locator('select')
        .filter({ has: page.locator('option[value="in_progress"]') })
        .first();

      const [statusRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith(`/api/projects/${createdProjectId}/tasks/${createdTaskId}/status`) &&
            res.request().method() === 'POST'
        ),
        statusSelect.selectOption('in_progress'),
      ]);

      if (statusRes.status() !== 200) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `POST task status returned HTTP ${statusRes.status()}`,
        });
      }
      await expect(statusSelect).toHaveValue('in_progress');

      // 6. Add comment
      await page
        .getByPlaceholder('Write a comment or update (plain text, @mentions supported)...')
        .fill(commentBody);

      const [commentRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res
              .url()
              .endsWith(`/api/projects/${createdProjectId}/tasks/${createdTaskId}/comments`) &&
            res.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Post Comment' }).click(),
      ]);

      const commentJson = (await commentRes.json().catch(() => null)) as { id?: string } | null;
      if (commentRes.status() !== 201 || !commentJson?.id) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `POST comment expected 201, got ${commentRes.status()}`,
        });
      }
      createdCommentId = commentJson!.id!;
      await expect(page.getByText(commentBody)).toBeVisible();

      // Verify persisted task detail via API
      const verifyTask = await apiRequestJson<{
        assigneeUserId?: string;
        status?: string;
      }>(context.request, 'GET', `/api/projects/${createdProjectId}/tasks/${createdTaskId}`);
      if (
        verifyTask.status !== 200 ||
        verifyTask.data?.assigneeUserId !== meta.users.demo_dev.id ||
        verifyTask.data?.status !== 'in_progress'
      ) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-01',
          area,
          role: 'demo_pm',
          summary: 'PM creates project, adds members, creates/assigns/updates task, and adds comment',
          actual: `API task verification mismatch: ${verifyTask.rawText}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-PRJ-01',
        area,
        role: 'demo_pm',
        summary: 'PM creates project, adds members, creates/assigns/updates task, and posts comment',
        actual: `projectId=${createdProjectId}, taskId=${createdTaskId}, assignee=${meta.users.demo_dev.id}, status=in_progress, commentId=${createdCommentId}`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-PRJ-02: Project viewer sees project/task/comment in read-only mode and cannot edit', async ({
    browser,
  }, testInfo) => {
    const area = 'Projects & Tasks';
    if (!createdProjectId || !createdTaskId) {
      await recordBlocked(testInfo, {
        id: 'PW2-PRJ-02',
        area,
        role: 'demo_viewer',
        summary: 'Viewer sees project/task but has no edit/create/comment controls',
        actual: 'Blocked because PW2-PRJ-01 did not create the project/task',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_viewer');
    try {
      await page.goto(`/employee/projects/${createdProjectId}`);
      await waitForAuthHydration(page);
      await expect(page.getByRole('heading', { level: 1, name: projectName })).toBeVisible();

      const editProjCount = await page.getByRole('button', { name: 'Edit Project' }).count();
      const changeStatusCount = await page.getByRole('button', { name: 'Change Status' }).count();
      const addMemberCount = await page.getByRole('button', { name: 'Add Member' }).count();
      const timeTabCount = await page.getByRole('button', { name: 'Time', exact: true }).count();
      if (editProjCount + changeStatusCount + addMemberCount + timeTabCount > 0) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-02',
          area,
          role: 'demo_viewer',
          summary: 'Viewer sees project/task but has no edit/create/comment controls',
          actual: `Viewer saw mutating/time controls on project page: editProj=${editProjCount}, status=${changeStatusCount}, addMember=${addMemberCount}, timeTab=${timeTabCount}`,
        });
      }

      await page.goto(`/employee/projects/${createdProjectId}/tasks/${createdTaskId}`);
      await waitForAuthHydration(page);
      await expect(page.getByRole('heading', { level: 1, name: taskTitle })).toBeVisible();
      await expect(page.getByText(commentBody)).toBeVisible();

      const editTaskCount = await page.getByRole('button', { name: 'Edit Task' }).count();
      const postCommentCount = await page.getByRole('button', { name: 'Post Comment' }).count();
      if (editTaskCount > 0 || postCommentCount > 0) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-02',
          area,
          role: 'demo_viewer',
          summary: 'Viewer sees project/task but has no edit/create/comment controls',
          actual: `Viewer saw edit controls on task page: editTask=${editTaskCount}, postComment=${postCommentCount}`,
        });
      }

      const [createTaskApi, statusApi, commentApi] = await Promise.all([
        apiRequestJson(context.request, 'POST', `/api/projects/${createdProjectId}/tasks`, {
          title: 'QA FIXTURES viewer forbidden',
        }),
        apiRequestJson(
          context.request,
          'POST',
          `/api/projects/${createdProjectId}/tasks/${createdTaskId}/status`,
          { status: 'done' }
        ),
        apiRequestJson(
          context.request,
          'POST',
          `/api/projects/${createdProjectId}/tasks/${createdTaskId}/comments`,
          { body: 'QA FIXTURES viewer forbidden' }
        ),
      ]);

      if (createTaskApi.status !== 403 || statusApi.status !== 403 || commentApi.status !== 403) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-02',
          area,
          role: 'demo_viewer',
          summary: 'Viewer sees project/task but has no edit/create/comment controls',
          actual: `Viewer API expected 403/403/403, got createTask=${createTaskApi.status}, status=${statusApi.status}, comment=${commentApi.status}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-PRJ-02',
        area,
        role: 'demo_viewer',
        summary: 'Viewer reads project/task/comment with all mutating UI controls hidden and API returning 403',
        actual: `projectId=${createdProjectId}, taskId=${createdTaskId}, mutatingControls=0, API(createTask/status/comment)=403/403/403`,
      });
    } finally {
      await context.close();
    }
  });

  test('PW2-PRJ-03: Non-member (demo_designer) cannot open the project', async ({
    browser,
  }, testInfo) => {
    const area = 'Projects & Tasks';
    if (!createdProjectId) {
      await recordBlocked(testInfo, {
        id: 'PW2-PRJ-03',
        area,
        role: 'demo_designer',
        summary: 'Non-member cannot open project',
        actual: 'Blocked because PW2-PRJ-01 did not create the project',
      });
      return;
    }

    const { context, page } = await openRoleContext(browser, 'demo_designer');
    try {
      await page.goto(`/employee/projects/${createdProjectId}`);
      await waitForAuthHydration(page);

      const notFoundBanner = page.getByRole('heading', { name: 'Project Not Found' });
      const forbiddenBanner = page.getByRole('heading', { name: 'Access Restricted' });
      await expect(notFoundBanner.or(forbiddenBanner).first()).toBeVisible();

      const headingVisible = await page
        .getByRole('heading', { level: 1, name: projectName })
        .isVisible()
        .catch(() => false);
      if (headingVisible) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-03',
          area,
          role: 'demo_designer',
          summary: 'Non-member cannot open project',
          actual: `Non-member demo_designer unexpectedly saw project heading "${projectName}"`,
        });
      }

      const apiDetail = await apiRequestJson(
        context.request,
        'GET',
        `/api/projects/${createdProjectId}`
      );
      if (apiDetail.status !== 404 && apiDetail.status !== 403) {
        await failWithScreenshot(page, testInfo, {
          id: 'PW2-PRJ-03',
          area,
          role: 'demo_designer',
          summary: 'Non-member cannot open project',
          actual: `Expected 404/403 for non-member GET /api/projects/${createdProjectId}, got ${apiDetail.status}`,
        });
      }

      await recordPass(testInfo, {
        id: 'PW2-PRJ-03',
        area,
        role: 'demo_designer',
        summary: 'Non-member demo_designer cannot open project in UI or API',
        actual: `projectId=${createdProjectId}, UI=Project Not Found, GET /api/projects/${createdProjectId} -> ${apiDetail.status}`,
      });
    } finally {
      await context.close();
    }
  });
});
