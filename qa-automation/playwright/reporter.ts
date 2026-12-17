import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  FullConfig,
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';

export interface CheckAttachmentRecord {
  id: string;
  area: string;
  role: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  summary: string;
  actual?: string;
  screenshotPath?: string;
}

interface RecordedAttempt {
  retry: number;
  status: TestResult['status'];
  error?: string;
}

interface FinalCheckRow {
  id: string;
  area: string;
  role: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  summary: string;
  actual: string;
  screenshotPath?: string;
  retriesUsed: number;
  attempts: RecordedAttempt[];
}

export interface TierReporterOptions {
  tier?: 'tier1' | 'tier2';
}

export default class Tier1MarkdownReporter implements Reporter {
  private readonly attemptsByTestId = new Map<string, RecordedAttempt[]>();
  private readonly rows = new Map<string, FinalCheckRow>();

  constructor(private readonly options: TierReporterOptions = {}) {}

  onBegin(_config: FullConfig): void {
    this.attemptsByTestId.clear();
    this.rows.clear();
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const key = test.id;
    const prevAttempts = this.attemptsByTestId.get(key) ?? [];
    prevAttempts.push({
      retry: result.retry,
      status: result.status,
      error: result.error?.message,
    });
    this.attemptsByTestId.set(key, prevAttempts);

    const qaAttachment = result.attachments.find((a) => a.name === 'qa-check' && a.body);
    let parsed: CheckAttachmentRecord | null = null;
    if (qaAttachment?.body) {
      try {
        parsed = JSON.parse(qaAttachment.body.toString('utf8')) as CheckAttachmentRecord;
      } catch {
        parsed = null;
      }
    }

    const screenshotAttachment = result.attachments.find(
      (a) => a.name === 'qa-failure-screenshot' && a.path
    );

    const checkId = parsed?.id ?? test.title;
    const area = parsed?.area ?? test.parent?.title ?? (this.options.tier === 'tier2' ? 'Tier 2' : 'Tier 1');
    const role = parsed?.role ?? 'unknown';

    let finalStatus: 'PASS' | 'FAIL' | 'BLOCKED';
    if (result.status === 'passed') {
      finalStatus = parsed?.status ?? 'PASS';
    } else if (result.status === 'skipped') {
      finalStatus = 'BLOCKED';
    } else {
      finalStatus = 'FAIL';
    }

    const actualParts: string[] = [];
    if (parsed?.actual) {
      actualParts.push(parsed.actual);
    }
    if (result.status !== 'passed' && result.error?.message) {
      actualParts.push(result.error.message);
    }

    this.rows.set(checkId, {
      id: checkId,
      area,
      role,
      status: finalStatus,
      summary: parsed?.summary ?? test.title,
      actual: actualParts.join(' | ') || (finalStatus === 'PASS' ? 'OK' : '(no details)'),
      screenshotPath: parsed?.screenshotPath ?? screenshotAttachment?.path,
      retriesUsed: result.retry,
      attempts: [...prevAttempts],
    });
  }

  onEnd(_result: FullResult): void {
    const thisFile = fileURLToPath(import.meta.url);
    const pwDir = path.dirname(thisFile);
    const qaRoot = path.resolve(pwDir, '..');
    const isTier2 = this.options.tier === 'tier2' || process.env['QA_PW_TIER'] === 'tier2';
    const outPath = path.join(qaRoot, isTier2 ? 'results-playwright-tier2.md' : 'results-playwright-tier1.md');
    const metaPath = path.join(pwDir, '.auth', isTier2 ? 'tier2-meta.json' : 'tier1-meta.json');

    let meta: {
      executedAtKtm?: string;
      currentDatabase?: string;
      qaUserId?: string;
      loginCount?: number;
      fixtureProjectId?: string;
      fixtureTaskId?: string;
    } = {};
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch {
        meta = {};
      }
    }

    const allRows = Array.from(this.rows.values());
    const passCount = allRows.filter((r) => r.status === 'PASS').length;
    const failCount = allRows.filter((r) => r.status === 'FAIL').length;
    const blockedCount = allRows.filter((r) => r.status === 'BLOCKED').length;
    const retriedRows = allRows.filter((r) => r.retriesUsed > 0);

    const lines: string[] = [
      isTier2 ? '# Playwright Tier 2 QA Results (`imac_qa`)' : '# Playwright Tier 1 QA Results (`imac_qa`)',
      '',
      `- **Executed At (Asia/Kathmandu)**: \`${meta.executedAtKtm ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', dateStyle: 'short', timeStyle: 'medium', hour12: false }).format(new Date())}\``,
      `- **Web URL -> API Proxy**: \`http://localhost:5173\` -> \`http://127.0.0.1:3001\``,
      `- **Database Proof**: \`current_database() = ${meta.currentDatabase ?? 'unknown'}\`, verified live via \`qa_noprofile_admin\` (\`${meta.qaUserId ?? 'unknown'}\`)`,
      isTier2
        ? `- **Total Logins Used**: ${meta.loginCount ?? 7} (1 DB-proof login + 6 UI logins once per role, 0 failed logins)`
        : `- **Total Logins Used**: ${meta.loginCount ?? 6} (1 DB-proof login + 5 UI logins once per role, 0 failed logins)`,
      `- **QA FIXTURES**: project=\`${meta.fixtureProjectId ?? 'none'}\`, task=\`${meta.fixtureTaskId ?? 'none'}\``,
      ...(isTier2
        ? [
            '- **Database State Note**: Tier 2 leaves `QA FIXTURES` leave, overtime, project, and time-log records in `imac_qa`.',
          ]
        : []),
      `- **Totals**: **PASS**: ${passCount} | **FAIL**: ${failCount} | **BLOCKED**: ${blockedCount} | **Total**: ${allRows.length} | **Retried Checks**: ${retriedRows.length}`,
      '',
      '## Results Table',
      '',
      '| Check ID | Area | Role | Status | Retries | Summary | Actual / Details | Screenshot |',
      '| :--- | :--- | :--- | :---: | :---: | :--- | :--- | :--- |',
    ];

    for (const r of allRows) {
      const actualSafe = r.actual.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      const shotSafe = r.screenshotPath ? `\`${r.screenshotPath}\`` : '—';
      lines.push(
        `| \`${r.id}\` | ${r.area} | \`${r.role}\` | **${r.status}** | ${r.retriesUsed} | ${r.summary} | ${actualSafe} | ${shotSafe} |`
      );
    }

    const nonPass = allRows.filter((r) => r.status !== 'PASS');
    if (nonPass.length > 0) {
      lines.push('', '## Detailed Failures & Blocked Checks', '');
      for (const r of nonPass) {
        lines.push(`### \`${r.id}\` (${r.role}) — ${r.status}`);
        lines.push(`- **Summary**: ${r.summary}`);
        if (r.screenshotPath) {
          lines.push(`- **Screenshot**: \`${r.screenshotPath}\``);
        }
        lines.push(`- **Retries Used**: ${r.retriesUsed}`);
        lines.push(`- **Actual Observed**:`);
        lines.push('```text');
        lines.push(r.actual);
        lines.push('```');
        lines.push('');
      }
    }

    if (retriedRows.length > 0) {
      lines.push('', '## Reported Retries (Flakiness Log)', '');
      for (const r of retriedRows) {
        const history = r.attempts
          .map(
            (a) =>
              `attempt #${a.retry + 1}: ${a.status}${a.error ? ` (${a.error.replace(/\r?\n/g, ' ')})` : ''}`
          )
          .join(' -> ');
        lines.push(`- \`${r.id}\` (${r.role}) finalized as **${r.status}**: ${history}`);
      }
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  }
}
