import { execFileSync } from 'node:child_process';

function isPortBusy(port: number): boolean {
  const script = `
    const net = require('node:net');
    const hosts = ['127.0.0.1', '::1'];
    let pending = hosts.length;
    let busy = false;
    for (const host of hosts) {
      const sock = net.createConnection({ port: ${port}, host });
      sock.setTimeout(300);
      sock.once('connect', () => {
        busy = true;
        sock.destroy();
        process.exit(1);
      });
      const done = () => {
        sock.destroy();
        pending -= 1;
        if (pending === 0 && !busy) process.exit(0);
      };
      sock.once('error', done);
      sock.once('timeout', done);
    }
  `;

  try {
    execFileSync(process.execPath, ['-e', script], { stdio: 'ignore', timeout: 2000 });
    return false;
  } catch {
    return true;
  }
}

/**
 * Ensures ports 3001 (API) and 5173 (Web) are free before Playwright launches its webServer pair.
 * Skipped inside Playwright worker processes after webServer startup.
 */
export function assertQaPortsFree(ports: number[] = [3001, 5173]): void {
  const isWorker =
    process.env['TEST_WORKER_INDEX'] !== undefined ||
    process.argv.some((arg) => arg.includes('workerMain'));
  if (isWorker) {
    return;
  }

  for (const port of ports) {
    if (isPortBusy(port)) {
      throw new Error(
        `QA PORT GUARD ABORTED: Port ${port} is already in use. Stop any running API/Vite server (ports 3001 and 5173 must be free) before running Playwright Tier 1.`
      );
    }
  }
}
