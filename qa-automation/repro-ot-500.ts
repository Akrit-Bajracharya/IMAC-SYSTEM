import {
  assertQaDatabaseUrl,
  getRequiredDemoPassword,
  proveRunningApiUsesImacQa,
} from './lib/dbGuard.js';

// Guard rule: first action BEFORE importing apps/api/src/db.js or HTTP client modules.
assertQaDatabaseUrl();

async function main(): Promise<void> {
  const baseUrl = (process.env['QA_API_BASE_URL'] ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
  const demoPassword = getRequiredDemoPassword();

  // Prove both Prisma current_database() and the RUNNING API server use imac_qa (login #1: qa_noprofile_admin).
  const proof = await proveRunningApiUsesImacQa(baseUrl);
  console.log(`[REPRO] Running API verified against "${proof.currentDatabase}" at ${baseUrl}`);

  const { SessionClient } = await import('./lib/httpClient.js');
  const { db } = await import('../apps/api/src/db.js');

  try {
    // Login #2: demo_dev (total logins = 2)
    const dev = new SessionClient(baseUrl);
    await dev.loginOnce('demo_dev', demoPassword);

    const payload = {
      workDate: '2026-12-09',
      hours: 4,
      compensation: 'paid',
      reason: 'QA FIXTURES: Tier 2 OT 500 repro',
    } as const;

    // Send the single POST once, with no retry.
    const res = await dev.request<{
      request?: { id?: string; status?: string };
      error?: string;
      message?: string;
    }>('POST', '/api/overtime/requests', payload);

    console.log(`[REPRO] POST /api/overtime/requests status=${res.status}`);
    if (res.status === 500) {
      console.log(
        `[REPRO] Got HTTP 500 (${res.data?.error ?? 'unknown_error'}). Check the API server window for the unhandled error stack trace.`
      );
      console.log(`[REPRO] Response body: ${res.rawText}`);
    } else {
      console.log(
        `[REPRO] Did NOT return HTTP 500 (returned HTTP ${res.status}); stopping without trying another payload.`
      );
      console.log(`[REPRO] Response body: ${res.rawText}`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error('Fatal error in repro-ot-500:', err);
  process.exit(1);
});
