import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/**
 * First-line DATABASE_URL guard.
 * Uses ONLY Node built-in modules so it can execute BEFORE any import of
 * apps/api/src/db.js, PrismaClient, or dotenv.
 */
export function assertQaDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env
): string {
  const raw = env['DATABASE_URL'];
  if (!raw || !raw.trim()) {
    console.error(
      'QA GUARD ABORTED: DATABASE_URL is not set. Set $env:DATABASE_URL to postgresql://<user>:<pass>@127.0.0.1:5432/imac_qa (never falls back to .env).'
    );
    process.exit(1);
  }

  if (raw !== raw.trim()) {
    console.error(
      'QA GUARD ABORTED: DATABASE_URL contains leading or trailing whitespace.'
    );
    process.exit(1);
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    console.error('QA GUARD ABORTED: DATABASE_URL is not a valid URL.');
    process.exit(1);
  }

  if (
    parsed.searchParams.has('host') ||
    parsed.searchParams.has('hostaddr') ||
    parsed.searchParams.has('socket')
  ) {
    console.error(
      'QA GUARD ABORTED: DATABASE_URL must not contain host, hostaddr, or socket query overrides.'
    );
    process.exit(1);
  }

  if (parsed.hostname.toLowerCase() !== '127.0.0.1') {
    console.error(
      `QA GUARD ABORTED: DATABASE_URL host must be "127.0.0.1", got "${parsed.hostname}".`
    );
    process.exit(1);
  }

  if (parsed.pathname !== '/imac_qa') {
    console.error(
      `QA GUARD ABORTED: DATABASE_URL database path must be "/imac_qa", got "${parsed.pathname}".`
    );
    process.exit(1);
  }

  return raw;
}

export function getRequiredDemoPassword(
  env: NodeJS.ProcessEnv = process.env
): string {
  const pw = env['E2E_DEMO_PASSWORD'] || env['QA_DEMO_PASSWORD'];
  if (!pw || pw.length === 0) {
    console.error(
      'QA GUARD ABORTED: E2E_DEMO_PASSWORD (or QA_DEMO_PASSWORD) must be set in the environment.'
    );
    process.exit(1);
  }
  return pw;
}

export function getRepoRoot(): string {
  const thisFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(thisFile), '..', '..');
}

export interface QaDatabaseProof {
  currentDatabase: string;
  qaUserId: string;
  qaProbeDisplayName: string;
}

function parseSetCookies(res: Response): string[] {
  const headersObj = res.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headersObj.getSetCookie === 'function') {
    return headersObj.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

/**
 * Verifies:
 * 1. DATABASE_URL points strictly to 127.0.0.1/imac_qa.
 * 2. The API's own Prisma client (`apps/api/src/db.js`) reports current_database() === 'imac_qa'.
 * 3. Idempotently provisions `qa_noprofile_admin` (system_admin with zero EmployeeProfile)
 *    using the API's own `hashPassword` (Argon2id via apps/api/src/services/password.ts)
 *    with the password from E2E_DEMO_PASSWORD (never printed/logged/saved).
 * 4. Logs into the RUNNING API over HTTP as `qa_noprofile_admin` and checks `/api/employees/me`
 *    returns the exact per-run probe displayName written to `imac_qa`.
 */
export async function proveRunningApiUsesImacQa(
  baseUrl: string
): Promise<QaDatabaseProof> {
  assertQaDatabaseUrl();
  const demoPassword = getRequiredDemoPassword();

  // Dynamic imports ONLY after assertQaDatabaseUrl() passes.
  const { db } = await import('../../apps/api/src/db.js');
  // Password hash is produced by the API's own Argon2id hashPassword() helper.
  const { hashPassword } = await import(
    '../../apps/api/src/services/password.js'
  );

  const rows = await db.$queryRaw<Array<{ current_database: string }>>`
    SELECT current_database() AS current_database
  `;
  const currentDatabase = rows[0]?.current_database ?? 'unknown';
  console.log(`[DB PROOF] Prisma current_database() = ${currentDatabase}`);

  if (currentDatabase !== 'imac_qa') {
    console.error(
      `QA GUARD ABORTED: API Prisma client connected to "${currentDatabase}", expected "imac_qa".`
    );
    await db.$disconnect();
    process.exit(1);
  }

  const probeDisplayName = `QA NoProfile Admin [probe:${crypto.randomUUID()}]`;
  const passwordHash = await hashPassword(demoPassword);

  const qaUser = await db.user.upsert({
    where: { username: 'qa_noprofile_admin' },
    update: {
      displayName: probeDisplayName,
      passwordHash,
      systemRole: 'system_admin',
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
    },
    create: {
      username: 'qa_noprofile_admin',
      displayName: probeDisplayName,
      passwordHash,
      systemRole: 'system_admin',
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
    },
    select: { id: true, username: true, displayName: true, systemRole: true },
  });

  // Guarantee qa_noprofile_admin has NO EmployeeProfile row in imac_qa.
  await db.employeeProfile.deleteMany({
    where: { userId: qaUser.id },
  });

  // Verify the running API HTTP server actually reads from imac_qa by logging in once
  // as qa_noprofile_admin and reading the freshly written probe displayName.
  const cookieJar = new Map<string, string>();
  const absorbCookies = (res: Response) => {
    for (const raw of parseSetCookies(res)) {
      const pair = raw.split(';', 1)[0];
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq > 0) {
        cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  };
  const cookieHeader = () =>
    Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

  let csrfToken = '';
  try {
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
    absorbCookies(csrfRes);
    const csrfBody = (await csrfRes.json()) as { csrfToken?: string };
    csrfToken = csrfBody.csrfToken ?? '';
  } catch (err) {
    console.error(
      `QA GUARD ABORTED: Could not reach running API at ${baseUrl}/api/auth/csrf: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    await db.$disconnect();
    process.exit(1);
  }

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: cookieHeader(),
      'x-csrf-token': csrfToken,
    },
    body: JSON.stringify({
      username: 'qa_noprofile_admin',
      password: demoPassword,
    }),
  });
  absorbCookies(loginRes);

  if (loginRes.status !== 200) {
    console.error(
      `QA GUARD ABORTED: Running API at ${baseUrl} rejected qa_noprofile_admin login (HTTP ${loginRes.status}). ` +
        'This indicates the running API is NOT connected to imac_qa (or E2E_DEMO_PASSWORD is wrong).'
    );
    await db.$disconnect();
    process.exit(1);
  }

  const meRes = await fetch(`${baseUrl}/api/employees/me`, {
    headers: { cookie: cookieHeader() },
  });
  const meBody = (await meRes.json()) as {
    user?: { id?: string; displayName?: string };
    employeeProfile?: unknown;
  };

  if (
    meRes.status !== 200 ||
    meBody.user?.id !== qaUser.id ||
    meBody.user?.displayName !== probeDisplayName ||
    meBody.employeeProfile !== null
  ) {
    console.error(
      `QA GUARD ABORTED: Running API /api/employees/me probe mismatch (status=${meRes.status}, expected displayName="${probeDisplayName}", got "${meBody.user?.displayName ?? 'none'}").`
    );
    await db.$disconnect();
    process.exit(1);
  }

  console.log(
    `[DB PROOF] Running API verified against imac_qa via qa_noprofile_admin (${qaUser.id}).`
  );

  return {
    currentDatabase,
    qaUserId: qaUser.id,
    qaProbeDisplayName: probeDisplayName,
  };
}
