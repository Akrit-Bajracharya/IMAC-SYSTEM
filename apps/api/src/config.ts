import 'dotenv/config';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) {
    if (process.env['NODE_ENV'] === 'test') {
      return 'test_default_value_placeholder';
    }
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return val;
}

function resolveDefaultUploadDir(): string {
  const explicit = process.env['UPLOAD_DIR'];
  if (explicit && explicit.trim().length > 0) {
    return path.resolve(explicit.trim());
  }
  if (process.env['NODE_ENV'] === 'test') {
    return path.join(os.tmpdir(), 'imac-test-uploads');
  }
  // Resolve <repoRoot>/uploads consistently from both src/config.ts and dist/config.js
  return path.resolve(fileURLToPath(new URL('../../../uploads', import.meta.url)));
}

export const config = {
  databaseUrl: requireEnv('DATABASE_URL'),
  port: parseInt(process.env['PORT'] ?? '3001', 10),
  nodeEnv: process.env['NODE_ENV'] ?? 'development',
  logLevel: process.env['LOG_LEVEL'] ?? 'info',
  corsOrigin: process.env['CORS_ORIGIN'] ?? 'http://localhost:5173',
  sessionSecret: requireEnv('SESSION_SECRET'),
  sessionCookieName: process.env['SESSION_COOKIE_NAME'] ?? 'IMAC_SESSION',
  isProduction: process.env['NODE_ENV'] === 'production',
  uploadDir: resolveDefaultUploadDir(),
};
