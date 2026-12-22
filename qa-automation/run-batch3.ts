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
  const { setupBatch3Fixtures } = await import('./batch3/fixtures.js');
  const { runBatch3ReportScopingTests } = await import('./batch3/reportScoping.js');
  const { runBatch3TimeLogTests } = await import('./batch3/timeLogs.js');
  const { runBatch3HrOvertimeApprovalTest } = await import('./batch3/overtimeHrApproval.js');
  const { db } = await import('../apps/api/src/db.js');

  const reporter = new PilotReporter();

  try {
    // Authenticate ONCE per role (4 demo users + 1 DB-proof login = 5 total logins, 0 failures).
    const admin = new SessionClient(baseUrl);
    const hr = new SessionClient(baseUrl);
    const pm = new SessionClient(baseUrl);
    const designer = new SessionClient(baseUrl);

    await admin.loginOnce('demo_admin', demoPassword);
    await hr.loginOnce('demo_hr', demoPassword);
    await pm.loginOnce('demo_pm', demoPassword);
    await designer.loginOnce('demo_designer', demoPassword);
    const loginCount = 5;

    const fixtures = await setupBatch3Fixtures({ admin, hr, pm, designer }, reporter);
    const ctx = {
      baseUrl,
      fixtures,
      sessions: { admin, hr, pm, designer },
    };

    // Modular Batch 3 suite runners (Part 3 + Part 2 + Step 27d HR OT approval).
    const suites: Array<(context: typeof ctx, rep: typeof reporter) => Promise<void>> = [
      runBatch3ReportScopingTests,
      runBatch3TimeLogTests,
      runBatch3HrOvertimeApprovalTest,
    ];

    for (const runSuite of suites) {
      await runSuite(ctx, reporter);
    }

    const outPath = path.join(getRepoRoot(), 'qa-automation', 'results-batch3.md');
    reporter.writeMarkdown(outPath, {
      title: '# Batch 3 QA Results (`imac_qa`)',
      executedAtKtm: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kathmandu',
        dateStyle: 'short',
        timeStyle: 'medium',
        hour12: false,
      }).format(new Date()),
      currentDatabase: proof.currentDatabase,
      qaUserId: proof.qaUserId,
      loginCount,
      baseUrl,
    });
    console.log(`Batch 3 report written to ${outPath}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error('Fatal error in run-batch3:', err);
  process.exit(1);
});
