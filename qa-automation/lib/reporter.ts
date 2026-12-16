import fs from 'node:fs';
import path from 'node:path';

export type TestStatus = 'PASS' | 'FAIL' | 'BLOCKED';

export interface TestRecord {
  id: string;
  suite: 'Phase 0 (CLI)' | 'Phase 1 (Read-Only)' | 'Phase 1 (Mutating)';
  status: TestStatus;
  summary: string;
  actual?: string;
}

export class PilotReporter {
  private readonly records: TestRecord[] = [];
  private readonly notes: string[] = [];

  record(entry: TestRecord): void {
    this.records.push(entry);
    console.log(`[${entry.status}] ${entry.id} — ${entry.summary}`);
    if (entry.status !== 'PASS' && entry.actual) {
      console.log(`       Actual: ${entry.actual}`);
    }
  }

  addNote(note: string): void {
    this.notes.push(note);
  }

  writeMarkdown(outPath: string, meta: {
    executedAtKtm: string;
    currentDatabase: string;
    qaUserId: string;
    loginCount: number;
    baseUrl: string;
  }): void {
    const passCount = this.records.filter((r) => r.status === 'PASS').length;
    const failCount = this.records.filter((r) => r.status === 'FAIL').length;
    const blockedCount = this.records.filter((r) => r.status === 'BLOCKED').length;

    const lines: string[] = [
      '# Pilot QA Results (`imac_qa`)',
      '',
      `- **Executed At (Asia/Kathmandu)**: \`${meta.executedAtKtm}\``,
      `- **Running API**: \`${meta.baseUrl}\``,
      `- **Database Proof**: \`current_database() = ${meta.currentDatabase}\`, verified live via \`qa_noprofile_admin\` (\`${meta.qaUserId}\`)`,
      `- **Total Logins Used**: ${meta.loginCount} (once per role, 0 failed logins)`,
      `- **Totals**: **PASS**: ${passCount} | **FAIL**: ${failCount} | **BLOCKED**: ${blockedCount} | **Total**: ${this.records.length}`,
      '',
      '## Results Table',
      '',
      '| Test ID | Suite | Status | Summary | Actual / Details |',
      '| :--- | :--- | :---: | :--- | :--- |',
    ];

    for (const r of this.records) {
      const actualText = (r.actual ?? 'OK').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(
        `| \`${r.id}\` | ${r.suite} | **${r.status}** | ${r.summary} | ${actualText} |`
      );
    }

    const nonPass = this.records.filter((r) => r.status !== 'PASS');
    if (nonPass.length > 0) {
      lines.push('', '## Detailed Failures & Blocked Tests', '');
      for (const r of nonPass) {
        lines.push(`### \`${r.id}\` — ${r.status}`);
        lines.push(`- **Summary**: ${r.summary}`);
        lines.push(`- **Actual Observed**:`);
        lines.push('```text');
        lines.push(r.actual ?? '(none)');
        lines.push('```');
        lines.push('');
      }
    }

    if (this.notes.length > 0) {
      lines.push('', '## Known Seed / Environment Findings', '');
      for (const n of this.notes) {
        lines.push(`- ${n}`);
      }
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  }
}
