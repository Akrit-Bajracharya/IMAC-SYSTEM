import path from 'node:path';
import {
  assertQaDatabaseUrl,
  getRepoRoot,
  getRequiredDemoPassword,
  proveRunningApiUsesImacQa,
} from './lib/dbGuard.js';

// Guard rule: first action BEFORE importing apps/api/src/db.js, dotenv, or test suites.
assertQaDatabaseUrl();

async function main(): Promise<void> {
  const baseUrl = (process.env['QA_API_BASE_URL'] ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
  const demoPassword = getRequiredDemoPassword();

  // Prove both Prisma current_database() and the RUNNING API server use imac_qa (1 login: qa_noprofile_admin).
  const proof = await proveRunningApiUsesImacQa(baseUrl);

  // Dynamic imports strictly AFTER database proof passes.
  const { SessionClient } = await import('./lib/httpClient.js');
  const { PilotReporter } = await import('./lib/reporter.js');
  const { setupBatch2Fixtures } = await import('./batch2/fixtures.js');
  const { runBatch2ReadonlyTests } = await import('./batch2/readonly.js');
  const { runBatch2MutatingTests } = await import('./batch2/mutating.js');
  const { db } = await import('../apps/api/src/db.js');

  const reporter = new PilotReporter();

  try {
    // Authenticate ONCE per role (6 demo users + 1 DB-proof login = 7 total logins, 0 failures).
    const admin = new SessionClient(baseUrl);
    const hr = new SessionClient(baseUrl);
    const pm = new SessionClient(baseUrl);
    const dev = new SessionClient(baseUrl);
    const designer = new SessionClient(baseUrl);
    const viewer = new SessionClient(baseUrl);

    await admin.loginOnce('demo_admin', demoPassword);
    await hr.loginOnce('demo_hr', demoPassword);
    await pm.loginOnce('demo_pm', demoPassword);
    await dev.loginOnce('demo_dev', demoPassword);
    await designer.loginOnce('demo_designer', demoPassword);
    await viewer.loginOnce('demo_viewer', demoPassword);

    // Setup fixtures AFTER DB proof and BEFORE read-only tests.
    const fixtures = await setupBatch2Fixtures({ admin, pm, dev }, reporter);

    const ctx = {
      baseUrl,
      fixtures,
      sessions: { admin, hr, pm, dev, designer, viewer },
    };

    // Read-only suite (no state mutation during tests)
    await runBatch2ReadonlyTests(ctx, reporter);

    // Mutating suite strictly AFTER read-only suite
    await runBatch2MutatingTests(ctx, reporter);

    const outPath = path.join(getRepoRoot(), 'qa-automation', 'results-batch2.md');
    reporter.writeMarkdown(outPath, {
      title: '# Batch 2 QA Results (`imac_qa`)',
      executedAtKtm: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kathmandu',
        dateStyle: 'short',
        timeStyle: 'medium',
        hour12: false,
      }).format(new Date()),
      currentDatabase: proof.currentDatabase,
      qaUserId: proof.qaUserId,
      loginCount: 7,
      baseUrl,
    });
    console.log(`Batch 2 report written to ${outPath}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error('BATCH 2 HARNESS FAILED:', err);
  process.exit(1);
});
