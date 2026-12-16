import path from 'node:path';
import {
  assertQaDatabaseUrl,
  getRepoRoot,
  getRequiredDemoPassword,
  proveRunningApiUsesImacQa,
} from './lib/dbGuard.js';

// Condition 1: First action BEFORE importing apps/api/src/db.js, dotenv, or test suites.
assertQaDatabaseUrl();

async function main(): Promise<void> {
  const baseUrl = (process.env['QA_API_BASE_URL'] ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
  const demoPassword = getRequiredDemoPassword();

  // Prove both Prisma current_database() and the RUNNING API server use imac_qa.
  const proof = await proveRunningApiUsesImacQa(baseUrl);

  // Dynamic imports strictly AFTER database proof passes.
  const { SessionClient } = await import('./lib/httpClient.js');
  const { PilotReporter } = await import('./lib/reporter.js');
  const { setupPilotFixtures } = await import('./pilot/fixtures.js');
  const { runPhase0CliTests } = await import('./pilot/phase0-cli.js');
  const { runPhase1ReadonlyTests } = await import('./pilot/phase1-readonly.js');
  const { runPhase1MutatingTests } = await import('./pilot/phase1-mutating.js');
  const { db } = await import('../apps/api/src/db.js');

  const reporter = new PilotReporter();
  reporter.addNote(
    'Known demo-seed bug (not fixed per QA rules): apps/api/scripts/demoDataDefs.ts:1425 getDemoAttachments() references non-existent project "[DEMO] Mobile Water-Quality Monitoring App" instead of one of the 4 seeded DEMO_PROJECTS.'
  );

  try {
    // Authenticate ONCE per role (5 demo logins + 1 DB-proof login = 6 total, 0 failures).
    const admin = new SessionClient(baseUrl);
    const hr = new SessionClient(baseUrl);
    const pm = new SessionClient(baseUrl);
    const dev = new SessionClient(baseUrl);
    const viewer = new SessionClient(baseUrl);

    await admin.loginOnce('demo_admin', demoPassword);
    await hr.loginOnce('demo_hr', demoPassword);
    await pm.loginOnce('demo_pm', demoPassword);
    await dev.loginOnce('demo_dev', demoPassword);
    await viewer.loginOnce('demo_viewer', demoPassword);

    // Provision disposable managed/unmanaged projects + SEEDED FIXTURE null-actor row AFTER DB proof and BEFORE read-only tests.
    const fixtures = await setupPilotFixtures({ admin, pm }, reporter);

    const ctx = {
      baseUrl,
      fixtures,
      sessions: { admin, hr, pm, dev, viewer },
    };

    // Phase 0: CLI guard checks (synthetic unreachable URL)
    runPhase0CliTests(reporter);

    // Phase 1: Read-only Audit Log API suite
    await runPhase1ReadonlyTests(ctx, reporter);

    // Phase 1: Mutating suite (strictly after read-only suite)
    await runPhase1MutatingTests(ctx, reporter);

    const outPath = path.join(getRepoRoot(), 'qa-automation', 'results-pilot.md');
    reporter.writeMarkdown(outPath, {
      executedAtKtm: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kathmandu',
        dateStyle: 'short',
        timeStyle: 'medium',
        hour12: false,
      }).format(new Date()),
      currentDatabase: proof.currentDatabase,
      qaUserId: proof.qaUserId,
      loginCount: 6,
      baseUrl,
    });
    console.log(`Pilot report written to ${outPath}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error('PILOT HARNESS FAILED:', err);
  process.exit(1);
});
