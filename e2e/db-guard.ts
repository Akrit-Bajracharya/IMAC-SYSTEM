/**
 * Database safety guard for Playwright E2E tests.
 * Never falls back to .env — requires DATABASE_URL in process.env
 * pointing strictly to 127.0.0.1/imac_demo.
 */
export function assertDemoDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.DATABASE_URL;
  if (!raw || !raw.trim()) {
    throw new Error(
      'E2E DATABASE GUARD ABORTED: DATABASE_URL is missing from environment. ' +
        'Set DATABASE_URL to postgresql://<user>:<pass>@127.0.0.1:5432/imac_demo (tests never fall back to .env).'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      'E2E DATABASE GUARD ABORTED: DATABASE_URL is not a valid URL.'
    );
  }

  if (
    parsed.searchParams.has('host') ||
    parsed.searchParams.has('hostaddr') ||
    parsed.searchParams.has('socket')
  ) {
    throw new Error(
      'E2E DATABASE GUARD ABORTED: DATABASE_URL must not contain host/hostaddr/socket query overrides.'
    );
  }

  if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/imac_demo') {
    throw new Error(
      `E2E DATABASE GUARD ABORTED: DATABASE_URL must have host "127.0.0.1" and path "/imac_demo", ` +
        `but got host "${parsed.hostname}" and path "${parsed.pathname}".`
    );
  }

  return raw;
}
