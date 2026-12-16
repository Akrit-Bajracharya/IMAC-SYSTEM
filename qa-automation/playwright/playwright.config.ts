import { guardedQaDatabaseUrl } from './assert-qa-db.js';
import { assertQaPortsFree } from './ports-guard.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Guard & port check executed before defining servers or launching Playwright workers.
// Note: `./assert-qa-db.js` was statically imported on line 1 BEFORE `@playwright/test`,
// so ES module evaluation ran `assertQaDatabaseUrl()` before Playwright or dotenv loaded.
if (process.env['TEST_WORKER_INDEX'] === undefined) {
  assertQaPortsFree([3001, 5173]);
}

const thisFile = fileURLToPath(import.meta.url);
const pwDir = path.dirname(thisFile);
const repoRoot = path.resolve(pwDir, '..', '..');

export default defineConfig({
  testDir: pwDir,
  testMatch: /tier1-.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  outputDir: path.join(pwDir, 'test-results'),
  reporter: [
    ['list'],
    [path.join(pwDir, 'reporter.ts')],
  ],
  globalSetup: path.join(pwDir, 'global-setup.ts'),
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npm run dev --workspace=apps/api',
      url: 'http://127.0.0.1:3001/api/auth/csrf',
      cwd: repoRoot,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        DATABASE_URL: guardedQaDatabaseUrl,
        PORT: '3001',
        NODE_ENV: 'development',
        CORS_ORIGIN: 'http://localhost:5173',
      },
    },
    {
      command: 'npm run dev --workspace=apps/web',
      url: 'http://localhost:5173',
      cwd: repoRoot,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
