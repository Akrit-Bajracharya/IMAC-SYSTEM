import { assertQaDatabaseUrl, getRequiredDemoPassword } from '../lib/dbGuard.js';

/**
 * Evaluated immediately when imported FIRST by playwright.config.ts and global-setup.ts.
 * Since `../lib/dbGuard.js` uses only Node built-ins (no dotenv, no Prisma), this guarantees
 * `assertQaDatabaseUrl()` executes before @playwright/test or any DB/env module is evaluated.
 */
export const guardedQaDatabaseUrl = assertQaDatabaseUrl();
export const guardedDemoPassword = getRequiredDemoPassword();
