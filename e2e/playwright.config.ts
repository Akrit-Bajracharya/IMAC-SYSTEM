import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { assertDemoDatabaseUrl } from './db-guard.js';
import { assertPortsFree } from './port-check.js';

// 1. Guard BEFORE webServer starts so the API never boots against a non-demo DB.
const guardedDatabaseUrl = assertDemoDatabaseUrl();

// 2. Refuse to attach to an already-running dev server on 3001 or 5173.
assertPortsFree([3001, 5173]);

const e2eDir = typeof __dirname !== 'undefined' ? __dirname : path.resolve(process.cwd(), 'e2e');
const repoRoot = path.resolve(e2eDir, '..');

export default defineConfig({
  testDir: e2eDir,
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  outputDir: path.join(repoRoot, 'test-results'),
  reporter: [
    ['html', { outputFolder: path.join(repoRoot, 'playwright-report'), open: 'never' }],
    ['list'],
  ],
  globalSetup: path.join(e2eDir, 'global-setup.ts'),
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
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
        DATABASE_URL: guardedDatabaseUrl,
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
