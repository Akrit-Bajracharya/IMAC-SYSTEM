import fs from 'node:fs';
import path from 'node:path';
import { chromium, type FullConfig } from '@playwright/test';
import { assertDemoDatabaseUrl } from './db-guard.js';

const e2eDir = typeof __dirname !== 'undefined' ? __dirname : path.resolve(process.cwd(), 'e2e');
export const AUTH_DIR = path.join(e2eDir, '.auth');

export const DEMO_ROLES = [
  'demo_pm',
  'demo_dev',
  'demo_admin',
  'demo_hr',
  'demo_viewer',
] as const;

export type DemoRole = (typeof DEMO_ROLES)[number];

export function getStorageStatePath(role: DemoRole): string {
  return path.join(AUTH_DIR, `${role}.json`);
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  // Re-verify DATABASE_URL inside globalSetup
  assertDemoDatabaseUrl();

  const demoPassword = process.env.E2E_DEMO_PASSWORD;
  if (!demoPassword) {
    throw new Error(
      'E2E SETUP ABORTED: E2E_DEMO_PASSWORD environment variable is required.'
    );
  }

  const baseURL = config.projects[0]?.use?.baseURL ?? 'http://localhost:5173';
  fs.mkdirSync(AUTH_DIR, { recursive: true });

  const browser = await chromium.launch();
  try {
    // Log in once per role (5 logins total) to stay well under loginLimiter (20/15min) & lockout (5)
    for (const role of DEMO_ROLES) {
      const context = await browser.newContext({ baseURL });
      const page = await context.newPage();

      await page.goto('/login');
      await page.getByLabel('Username').fill(role);
      await page.getByLabel('Password').fill(demoPassword);
      await page.getByRole('button', { name: 'Sign In' }).click();

      // Wait until redirected off /login and dashboard page renders
      await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 15_000 });
      await page.getByTestId('dashboard-page').waitFor({ state: 'visible', timeout: 15_000 });

      await context.storageState({ path: getStorageStatePath(role) });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
