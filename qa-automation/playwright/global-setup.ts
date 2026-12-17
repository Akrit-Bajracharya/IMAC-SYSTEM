import { guardedDemoPassword } from './assert-qa-db.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { APIRequestContext, FullConfig } from '@playwright/test';

const thisFile = fileURLToPath(import.meta.url);
const pwDir = path.dirname(thisFile);
export const AUTH_DIR = path.join(pwDir, '.auth');
export const SCREENSHOTS_DIR = path.join(pwDir, 'screenshots');
export const META_PATH = path.join(AUTH_DIR, 'tier1-meta.json');
export const TIER2_META_PATH = path.join(AUTH_DIR, 'tier2-meta.json');

export const TIER1_ROLES = [
  'demo_admin',
  'demo_hr',
  'demo_pm',
  'demo_dev',
  'demo_viewer',
] as const;

export type Tier1Role = (typeof TIER1_ROLES)[number];

export const TIER2_ROLES = [
  ...TIER1_ROLES,
  'demo_designer',
] as const;

export type Tier2Role = (typeof TIER2_ROLES)[number];

export interface Tier1Meta {
  executedAtKtm: string;
  currentDatabase: string;
  qaUserId: string;
  loginCount: number;
  fixtureProjectId: string;
  fixtureTaskId: string;
  fixtureBlockReason?: string;
  users: Record<
    Tier1Role,
    {
      id: string;
      username: string;
      displayName: string;
      systemRole: string;
    }
  > &
    Partial<
      Record<
        'demo_designer',
        {
          id: string;
          username: string;
          displayName: string;
          systemRole: string;
        }
      >
    >;
}

export function getStorageStatePath(role: Tier2Role): string {
  return path.join(AUTH_DIR, `${role}.json`);
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

async function fetchCsrfHeader(reqCtx: APIRequestContext, webBaseUrl: string): Promise<string | null> {
  const csrfRes = await reqCtx.get(`${webBaseUrl}/api/auth/csrf`);
  if (csrfRes.status() !== 200) {
    return null;
  }
  const body: unknown = await csrfRes.json().catch(() => null);
  if (!isPlainRecord(body) || typeof body['csrfToken'] !== 'string' || !body['csrfToken']) {
    return null;
  }
  return body['csrfToken'];
}

/**
 * Idempotently provisions QA FIXTURES (1 project + 1 task with demo_pm manager,
 * demo_dev member, demo_viewer viewer) via the Vite web proxy (`http://localhost:5173/api/...`)
 * using the context's own cookies so session cookies match the `localhost` host.
 *
 * Verified response shapes:
 * - GET /api/projects: { items: Array<{ id, name, ... }>, nextCursor, hasMore } (projects.ts:190-208)
 * - POST /api/projects: 201 { id, name, ..., members: [...] } (projects.ts:110-113)
 * - GET /api/projects/:id: { id, name, ..., members: Array<{ userId, projectRole }>, memberCount } (projects.ts:264-276)
 * - POST /api/projects/:id/members: 201 { id, projectId, userId, projectRole } or 409 already member (projects.ts:501-505, 569-575)
 * - GET /api/projects/:id/tasks: { items: Array<{ id, title }>, nextCursor, hasMore } (tasks.ts:191-200)
 * - POST /api/projects/:id/tasks: 201 { id, title, ..., assigneeIsProjectMember } (tasks.ts:356-359)
 *
 * Never throws on unexpected response shapes: returns `fixtureBlockReason` so dependent
 * route checks report BLOCKED rather than crashing or falsely passing.
 */
async function ensureIdempotentRouteFixture(
  adminReq: APIRequestContext,
  pmReq: APIRequestContext,
  webBaseUrl: string,
  users: Tier1Meta['users']
): Promise<{ fixtureProjectId: string; fixtureTaskId: string; fixtureBlockReason?: string }> {
  const FIXTURE_PROJECT_NAME = 'QA FIXTURES: Playwright Tier 1 Route Project';
  const FIXTURE_TASK_TITLE = 'QA FIXTURES: Playwright Tier 1 Sample Task';

  const listProjRes = await adminReq.get(`${webBaseUrl}/api/projects?limit=100`);
  if (listProjRes.status() !== 200) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `GET ${webBaseUrl}/api/projects?limit=100 returned HTTP ${listProjRes.status()}`,
    };
  }
  const listProjBody: unknown = await listProjRes.json().catch(() => null);
  if (!isPlainRecord(listProjBody) || !Array.isArray(listProjBody['items'])) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `Unexpected GET /api/projects shape (expected { items: [...] })`,
    };
  }

  let projectId = '';
  for (const item of listProjBody['items']) {
    if (isPlainRecord(item) && item['name'] === FIXTURE_PROJECT_NAME && typeof item['id'] === 'string') {
      projectId = item['id'];
      break;
    }
  }

  if (!projectId) {
    const pmCsrf = await fetchCsrfHeader(pmReq, webBaseUrl);
    if (!pmCsrf) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: 'Failed to obtain CSRF token via web proxy for demo_pm fixture project creation',
      };
    }
    const createProjRes = await pmReq.post(`${webBaseUrl}/api/projects`, {
      headers: { 'x-csrf-token': pmCsrf },
      data: { name: FIXTURE_PROJECT_NAME },
    });
    if (createProjRes.status() !== 201) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: `POST /api/projects returned HTTP ${createProjRes.status()}: ${await createProjRes.text()}`,
      };
    }
    const createdProj: unknown = await createProjRes.json().catch(() => null);
    if (
      !isPlainRecord(createdProj) ||
      typeof createdProj['id'] !== 'string' ||
      !Array.isArray(createdProj['members'])
    ) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: `Unexpected POST /api/projects response shape (expected { id, members })`,
      };
    }
    projectId = createdProj['id'];
  }

  // Verify required members (demo_pm manager, demo_dev member, demo_viewer viewer)
  const detailRes = await adminReq.get(`${webBaseUrl}/api/projects/${projectId}`);
  if (detailRes.status() !== 200) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `GET /api/projects/${projectId} returned HTTP ${detailRes.status()}`,
    };
  }
  const detailBody: unknown = await detailRes.json().catch(() => null);
  if (!isPlainRecord(detailBody) || !Array.isArray(detailBody['members'])) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `Unexpected GET /api/projects/${projectId} response shape (expected { members: [...] })`,
    };
  }

  const existingMembers = new Map<string, string>();
  for (const m of detailBody['members']) {
    if (isPlainRecord(m) && typeof m['userId'] === 'string' && typeof m['projectRole'] === 'string') {
      existingMembers.set(m['userId'], m['projectRole']);
    }
  }

  const requiredMembers: Array<{ userId: string; projectRole: 'manager' | 'member' | 'viewer' }> = [
    { userId: users.demo_pm.id, projectRole: 'manager' },
    { userId: users.demo_dev.id, projectRole: 'member' },
    { userId: users.demo_viewer.id, projectRole: 'viewer' },
  ];

  const missingMembers = requiredMembers.filter((m) => !existingMembers.has(m.userId));
  if (missingMembers.length > 0) {
    const adminCsrf = await fetchCsrfHeader(adminReq, webBaseUrl);
    if (!adminCsrf) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: 'Failed to obtain CSRF token via web proxy for demo_admin member setup',
      };
    }
    for (const m of missingMembers) {
      const addRes = await adminReq.post(`${webBaseUrl}/api/projects/${projectId}/members`, {
        headers: { 'x-csrf-token': adminCsrf },
        data: m,
      });
      if (addRes.status() !== 201 && addRes.status() !== 409) {
        return {
          fixtureProjectId: '',
          fixtureTaskId: '',
          fixtureBlockReason: `POST /api/projects/${projectId}/members failed for ${m.userId}: HTTP ${addRes.status()} ${await addRes.text()}`,
        };
      }
      if (addRes.status() === 201) {
        const addedBody: unknown = await addRes.json().catch(() => null);
        if (!isPlainRecord(addedBody) || typeof addedBody['userId'] !== 'string') {
          return {
            fixtureProjectId: '',
            fixtureTaskId: '',
            fixtureBlockReason: `Unexpected POST /api/projects/${projectId}/members response shape`,
          };
        }
      }
    }
  }

  // Ensure at least one task exists in the fixture project
  const tasksRes = await adminReq.get(`${webBaseUrl}/api/projects/${projectId}/tasks?limit=50`);
  if (tasksRes.status() !== 200) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `GET /api/projects/${projectId}/tasks returned HTTP ${tasksRes.status()}`,
    };
  }
  const tasksBody: unknown = await tasksRes.json().catch(() => null);
  if (!isPlainRecord(tasksBody) || !Array.isArray(tasksBody['items'])) {
    return {
      fixtureProjectId: '',
      fixtureTaskId: '',
      fixtureBlockReason: `Unexpected GET /api/projects/${projectId}/tasks response shape (expected { items: [...] })`,
    };
  }

  let taskId = '';
  for (const t of tasksBody['items']) {
    if (isPlainRecord(t) && typeof t['id'] === 'string') {
      if (t['title'] === FIXTURE_TASK_TITLE) {
        taskId = t['id'];
        break;
      }
      if (!taskId) {
        taskId = t['id'];
      }
    }
  }

  if (!taskId) {
    const adminCsrf = await fetchCsrfHeader(adminReq, webBaseUrl);
    if (!adminCsrf) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: 'Failed to obtain CSRF token via web proxy for demo_admin task setup',
      };
    }
    const createTaskRes = await adminReq.post(`${webBaseUrl}/api/projects/${projectId}/tasks`, {
      headers: { 'x-csrf-token': adminCsrf },
      data: {
        title: FIXTURE_TASK_TITLE,
        assigneeUserId: users.demo_dev.id,
      },
    });
    if (createTaskRes.status() !== 201) {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: `POST /api/projects/${projectId}/tasks failed: HTTP ${createTaskRes.status()} ${await createTaskRes.text()}`,
      };
    }
    const createdTask: unknown = await createTaskRes.json().catch(() => null);
    if (!isPlainRecord(createdTask) || typeof createdTask['id'] !== 'string') {
      return {
        fixtureProjectId: '',
        fixtureTaskId: '',
        fixtureBlockReason: `Unexpected POST /api/projects/${projectId}/tasks response shape (expected { id })`,
      };
    }
    taskId = createdTask['id'];
  }

  return { fixtureProjectId: projectId, fixtureTaskId: taskId };
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  // Dynamic import after `./assert-qa-db.js` first-import guard; ONLY proveRunningApiUsesImacQa
  // contacts `http://127.0.0.1:3001` directly BEFORE any browser launches (1 login: qa_noprofile_admin).
  const { assertQaDatabaseUrl, proveRunningApiUsesImacQa } = await import('../lib/dbGuard.js');
  assertQaDatabaseUrl();

  const proof = await proveRunningApiUsesImacQa('http://127.0.0.1:3001');

  const { chromium } = await import('@playwright/test');
  const baseURL = (config.projects[0]?.use?.baseURL ?? 'http://localhost:5173').replace(/\/$/, '');

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const isTier2 = process.env['QA_PW_TIER'] === 'tier2';
  const rolesToLogin: readonly Tier2Role[] = isTier2 ? TIER2_ROLES : TIER1_ROLES;
  const metaOutPath = isTier2 ? TIER2_META_PATH : META_PATH;
  const browser = await chromium.launch();
  const usersRecord = {} as Tier1Meta['users'];
  const contextsByRole = new Map<Tier2Role, Awaited<ReturnType<typeof browser.newContext>>>();

  try {
    // Log in ONCE per role through the real /login UI (Tier 1: 5+1=6; Tier 2: 6+1=7).
    // All API calls below go through the Vite proxy (`${baseURL}/api/...`) so session cookies match `localhost`.
    for (const role of rolesToLogin) {
      const context = await browser.newContext({ baseURL });
      const page = await context.newPage();

      await page.goto('/login');
      await page.getByLabel('Username').fill(role);
      await page.getByLabel('Password').fill(guardedDemoPassword);
      await page.getByRole('button', { name: 'Sign In' }).click();

      await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 15_000 });
      await page.getByTestId('dashboard-page').waitFor({ state: 'visible', timeout: 15_000 });

      const meRes = await context.request.get(`${baseURL}/api/auth/me`);
      if (meRes.status() !== 200) {
        throw new Error(`GET ${baseURL}/api/auth/me failed for ${role}: HTTP ${meRes.status()}`);
      }
      const meBody: unknown = await meRes.json().catch(() => null);
      if (
        !isPlainRecord(meBody) ||
        !isPlainRecord(meBody['user']) ||
        typeof meBody['user']['id'] !== 'string' ||
        typeof meBody['user']['username'] !== 'string' ||
        typeof meBody['user']['displayName'] !== 'string' ||
        typeof meBody['user']['systemRole'] !== 'string'
      ) {
        throw new Error(`Unexpected ${baseURL}/api/auth/me payload for ${role}`);
      }
      usersRecord[role] = {
        id: meBody['user']['id'],
        username: meBody['user']['username'],
        displayName: meBody['user']['displayName'],
        systemRole: meBody['user']['systemRole'],
      };

      await context.storageState({ path: getStorageStatePath(role) });
      await page.close();
      contextsByRole.set(role, context);
    }

    const adminCtx = contextsByRole.get('demo_admin')!;
    const pmCtx = contextsByRole.get('demo_pm')!;

    const fixture = await ensureIdempotentRouteFixture(
      adminCtx.request,
      pmCtx.request,
      baseURL,
      usersRecord
    );

    const meta: Tier1Meta = {
      executedAtKtm: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kathmandu',
        dateStyle: 'short',
        timeStyle: 'medium',
        hour12: false,
      }).format(new Date()),
      currentDatabase: proof.currentDatabase,
      qaUserId: proof.qaUserId,
      loginCount: isTier2 ? 7 : 6,
      fixtureProjectId: fixture.fixtureProjectId,
      fixtureTaskId: fixture.fixtureTaskId,
      ...(fixture.fixtureBlockReason ? { fixtureBlockReason: fixture.fixtureBlockReason } : {}),
      users: usersRecord,
    };

    fs.writeFileSync(metaOutPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  } finally {
    for (const ctx of contextsByRole.values()) {
      await ctx.close();
    }
    await browser.close();
  }
}
