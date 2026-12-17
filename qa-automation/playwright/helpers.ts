import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { CheckAttachmentRecord } from './reporter.js';
import type { Tier1Meta, Tier2Role } from './global-setup.js';

const thisFile = fileURLToPath(import.meta.url);
const pwDir = path.dirname(thisFile);
const AUTH_DIR = path.join(pwDir, '.auth');
const META_PATH = path.join(AUTH_DIR, 'tier1-meta.json');
const TIER2_META_PATH = path.join(AUTH_DIR, 'tier2-meta.json');
const SCREENSHOTS_DIR = path.join(pwDir, 'screenshots');

export function loadTier1Meta(): Tier1Meta {
  if (!fs.existsSync(META_PATH)) {
    throw new Error(`Missing Tier 1 setup metadata file at ${META_PATH}`);
  }
  return JSON.parse(fs.readFileSync(META_PATH, 'utf8')) as Tier1Meta;
}

export function loadTier2Meta(): Tier1Meta {
  if (!fs.existsSync(TIER2_META_PATH)) {
    throw new Error(`Missing Tier 2 setup metadata file at ${TIER2_META_PATH}`);
  }
  return JSON.parse(fs.readFileSync(TIER2_META_PATH, 'utf8')) as Tier1Meta;
}

export function getKathmanduTodayStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export async function openRoleContext(
  browser: Browser,
  role: Tier2Role
): Promise<{ context: BrowserContext; page: Page; errors: { pageErrors: string[]; consoleErrors: string[] } }> {
  const storageState = path.join(AUTH_DIR, `${role}.json`);
  const context = await browser.newContext({
    baseURL: 'http://localhost:5173',
    storageState,
  });
  const page = await context.newPage();
  const errors = {
    pageErrors: [] as string[],
    consoleErrors: [] as string[],
  };
  page.on('pageerror', (err) => errors.pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.consoleErrors.push(msg.text());
    }
  });
  return { context, page, errors };
}

export async function attachCheckResult(
  testInfo: TestInfo,
  record: CheckAttachmentRecord
): Promise<void> {
  await testInfo.attach('qa-check', {
    body: Buffer.from(JSON.stringify(record), 'utf8'),
    contentType: 'application/json',
  });
}

export async function saveFailureScreenshot(
  page: Page,
  testInfo: TestInfo,
  checkId: string
): Promise<string> {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const safeName = checkId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const absPath = path.join(SCREENSHOTS_DIR, `${safeName}.png`);
  await page.screenshot({ path: absPath, fullPage: true });
  await testInfo.attach('qa-failure-screenshot', {
    path: absPath,
    contentType: 'image/png',
  });
  return `qa-automation/playwright/screenshots/${safeName}.png`;
}

export async function recordPass(
  testInfo: TestInfo,
  record: Omit<CheckAttachmentRecord, 'status'>
): Promise<void> {
  await attachCheckResult(testInfo, { ...record, status: 'PASS' });
}

export async function recordBlocked(
  testInfo: TestInfo,
  record: Omit<CheckAttachmentRecord, 'status'>
): Promise<void> {
  await attachCheckResult(testInfo, { ...record, status: 'BLOCKED' });
}

export async function failWithScreenshot(
  page: Page,
  testInfo: TestInfo,
  record: Omit<CheckAttachmentRecord, 'status' | 'screenshotPath'>
): Promise<never> {
  const screenshotPath = await saveFailureScreenshot(page, testInfo, record.id);
  await attachCheckResult(testInfo, {
    ...record,
    status: 'FAIL',
    screenshotPath,
  });
  throw new Error(`${record.id} FAIL: ${record.actual ?? record.summary}`);
}

export async function waitForAuthHydration(page: Page): Promise<void> {
  // Never use fixed sleep; wait for either main navigation, unauthorized heading, or 404 heading.
  const mainNav = page.locator('aside nav[aria-label="Main navigation"]');
  const unauthorized = page.getByRole('heading', { level: 1, name: '403' });
  const notFound = page.getByRole('heading', { level: 1, name: '404' });
  const loginHeading = page.getByRole('button', { name: 'Sign In' });
  const changePwHeading = page.locator('form');

  await expect(
    mainNav.or(unauthorized).or(notFound).or(loginHeading).or(changePwHeading).first()
  ).toBeVisible({ timeout: 15_000 });
}

export async function findRowAcrossTablePages(
  table: Locator,
  matcher: { primaryText: string; secondaryText?: string; statusText?: string },
  options?: { loadMore?: () => Promise<boolean> }
): Promise<{ row: Locator; pageNumber: number } | null> {
  await expect(table).toBeVisible();
  const nextBtn = table.getByRole('button', { name: 'Next page' });
  let pageNumber = 1;

  while (true) {
    let candidate = table.locator('tbody tr', { hasText: matcher.primaryText });
    if (matcher.secondaryText) {
      candidate = candidate.filter({ hasText: matcher.secondaryText });
    }
    if (matcher.statusText) {
      candidate = candidate.filter({ hasText: matcher.statusText });
    }

    if ((await candidate.count()) > 0) {
      return { row: candidate.first(), pageNumber };
    }

    const canNext =
      (await nextBtn.isVisible().catch(() => false)) && !(await nextBtn.isDisabled());
    if (canNext) {
      pageNumber += 1;
      await nextBtn.click();
      await expect(table.getByText(new RegExp(`^${pageNumber}\\s*/\\s*\\d+$`))).toBeVisible();
      continue;
    }

    if (options?.loadMore) {
      const loadedMore = await options.loadMore();
      if (loadedMore) {
        continue;
      }
    }

    return null;
  }
}
