// Browser tests for ProofHire. They run against their OWN copy of the app, never the one you use by hand:
//   API on :4100 with the proofhire_e2e database (emptied before each run), website on :3100 (built into
//   web/.next-e2e so it points at :4100). AI and email keys are empty: the mock LLM scores, nothing is sent.
// Run: cd e2e && npx playwright test        (README.md has the one-time setup)
import { defineConfig, devices } from '@playwright/test';
import { E2E } from './tests/env';

const phone = { viewport: { width: 375, height: 740 }, isMobile: false, hasTouch: true };

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0, // a flaky test is a finding, not something to hide
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: E2E.web,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'chromium-phone', use: { ...devices['Desktop Chrome'], ...phone } },
    { name: 'firefox-phone', use: { ...devices['Desktop Firefox'], ...phone } },
    { name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phone } },
  ],
  webServer: [
    {
      name: 'api',
      command: 'npx tsx src/server.ts',
      cwd: '../api',
      url: `${E2E.api}/health`,
      reuseExistingServer: true,
      timeout: 60_000,
      env: {
        NODE_ENV: 'test', // high rate limits (many test accounts from one address), no console email
        PORT: '4100',
        DATABASE_URL: E2E.databaseUrl,
        WEB_ORIGIN: E2E.web,
        JWT_SECRET: 'e2e-only-jwt-secret-not-used-anywhere-else-0123456789',
        PROXY_SHARED_SECRET: E2E.proxySecret,
        ANTHROPIC_API_KEY: '',
        RESEND_API_KEY: '',
      },
    },
    {
      name: 'web',
      command: 'npx next start -p 3100',
      cwd: '../web',
      url: `${E2E.web}/login`,
      reuseExistingServer: true,
      timeout: 60_000,
      env: { NEXT_DIST_DIR: '.next-e2e', API_ORIGIN: E2E.api, PROXY_SHARED_SECRET: E2E.proxySecret },
    },
  ],
});
