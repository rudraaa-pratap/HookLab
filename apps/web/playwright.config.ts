import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const apiPort = Number(process.env.E2E_API_PORT ?? '4000');
const webPort = Number(process.env.E2E_WEB_PORT ?? '3000');

const apiUrl = `http://localhost:${apiPort}`;
const webUrl = `http://localhost:${webPort}`;

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgresql://hooklab:hooklab@localhost:5432/hooklab';
const authSecret = process.env.AUTH_SECRET ?? 'e2e-test-auth-secret-minimum-32-characters-long';
const tokenEncryptionKey =
  process.env.TOKEN_ENCRYPTION_KEY ??
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const hasProductionBuild =
  existsSync(path.join(__dirname, '.next/BUILD_ID')) &&
  existsSync(path.join(REPO_ROOT, 'apps/api/dist/server.js')) &&
  apiPort === 4000 &&
  webPort === 3000;

const apiCommand = hasProductionBuild
  ? 'pnpm --filter @hooklab/api start'
  : 'pnpm --filter @hooklab/api exec tsx src/server.ts';

const webCommand = hasProductionBuild
  ? `pnpm --filter @hooklab/web exec next start --port ${webPort}`
  : `pnpm --filter @hooklab/web exec next dev --port ${webPort}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI
    ? [['github'], ['list'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: webUrl,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
  ],
  webServer: [
    {
      command: apiCommand,
      cwd: REPO_ROOT,
      url: `${apiUrl}/ready`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        API_PORT: String(apiPort),
        API_HOST: '127.0.0.1',
        DATABASE_URL: databaseUrl,
        AUTH_SECRET: authSecret,
        TOKEN_ENCRYPTION_KEY: tokenEncryptionKey,
        APP_BASE_URL: webUrl,
        API_BASE_URL: apiUrl,
        REPLAY_POLICY_MODE: 'local',
        ALLOW_SIGNUP: 'true',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: webCommand,
      cwd: REPO_ROOT,
      url: `${webUrl}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
      env: {
        ...process.env,
        NODE_ENV: hasProductionBuild ? 'production' : 'development',
        WEB_PORT: String(webPort),
        API_INTERNAL_URL: apiUrl,
        NEXT_PUBLIC_APP_NAME: 'HookLab',
      },
    },
  ],
});
