import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertQaDatabaseUrl, getRepoRoot } from '../lib/dbGuard.js';
import type { PilotReporter } from '../lib/reporter.js';

// Guard at top of file (Condition 1).
assertQaDatabaseUrl();

const SYNTHETIC_UNREACHABLE_DEMO_URL =
  'postgresql://nobody:nobody@127.0.0.1:1/not_demo';

function buildScrubbedChildEnv(extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    SystemRoot: process.env['SystemRoot'],
    PATHEXT: process.env['PATHEXT'],
    TEMP: process.env['TEMP'],
    TMP: process.env['TMP'],
    APPDATA: process.env['APPDATA'],
    LOCALAPPDATA: process.env['LOCALAPPDATA'],
    NODE_ENV: 'development',
    // Condition 2: Always replace DATABASE_URL with the synthetic unreachable URL.
    DATABASE_URL: SYNTHETIC_UNREACHABLE_DEMO_URL,
  };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }
  return env;
}

export function runPhase0CliTests(reporter: PilotReporter): void {
  const repoRoot = getRepoRoot();
  const apiDir = path.join(repoRoot, 'apps', 'api');
  const tsxCli = path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  // 1. TEST-DEMO-08: Type-Safe CLI Execution without ESM SyntaxError
  {
    const scripts = [
      'scripts/demoStatus.ts',
      'scripts/demoRemove.ts',
      'scripts/demoSeed.ts',
    ];
    const env = buildScrubbedChildEnv({ ALLOW_DEMO_DATA: undefined });
    const failures: string[] = [];

    for (const script of scripts) {
      const res = spawnSync(process.execPath, [tsxCli, script], {
        cwd: apiDir,
        env,
        encoding: 'utf8',
      });
      const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
      if (res.status !== 1) {
        failures.push(`${script}: expected exit 1, got ${res.status}; output="${combined}"`);
      } else if (/SyntaxError/i.test(combined)) {
        failures.push(`${script}: SyntaxError detected; output="${combined}"`);
      } else if (!combined.includes('ALLOW_DEMO_DATA')) {
        failures.push(`${script}: missing ALLOW_DEMO_DATA refusal; output="${combined}"`);
      }
    }

    reporter.record({
      id: 'TEST-DEMO-08',
      suite: 'Phase 0 (CLI)',
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'demoStatus/demoRemove/demoSeed exit 1 cleanly without ALLOW_DEMO_DATA and without ESM SyntaxError',
      actual: failures.length === 0 ? 'All 3 scripts exited 1 with ALLOW_DEMO_DATA refusal.' : failures.join(' | '),
    });
  }

  // 2. TEST-DEMO-07: Active Database Assertion Refusal on Non-Demo Database (synthetic URL variant)
  {
    const scripts = ['scripts/demoStatus.ts', 'scripts/demoRemove.ts'];
    const env = buildScrubbedChildEnv({ ALLOW_DEMO_DATA: 'yes' });
    const failures: string[] = [];

    for (const script of scripts) {
      const res = spawnSync(process.execPath, [tsxCli, script], {
        cwd: apiDir,
        env,
        encoding: 'utf8',
      });
      const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
      if (res.status === 0 || res.status === null) {
        failures.push(`${script}: expected non-zero exit, got ${res.status}; output="${combined}"`);
      } else if (combined.includes('nobody') || combined.includes('127.0.0.1:1')) {
        failures.push(`${script}: leaked credentials/URL in output; output="${combined}"`);
      } else if (
        !combined.includes('must be exactly "imac_demo"') &&
        !combined.includes('imac_demo')
      ) {
        failures.push(`${script}: unexpected refusal text="${combined}"`);
      }
    }

    reporter.record({
      id: 'TEST-DEMO-07',
      suite: 'Phase 0 (CLI)',
      status: failures.length === 0 ? 'PASS' : 'FAIL',
      summary: 'demoStatus/demoRemove refuse synthetic non-demo DATABASE_URL without leaking URL/credentials',
      actual:
        failures.length === 0
          ? 'Both scripts exited non-zero with imac_demo refusal and zero credential/URL leakage.'
          : failures.join(' | '),
    });
  }
}
