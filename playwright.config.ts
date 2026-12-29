import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3000);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

/**
 * End-to-end smoke tests run against the production build (`next build` then
 * `next start`). Locally an already-running server is reused; in CI Playwright
 * starts a fresh one. The database must be migrated and seeded beforehand.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'tablet-768',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
      },
    },
    {
      name: 'mobile-375',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 375, height: 812 },
      },
    },
  ],
  webServer: {
    command: `npm run start -- -p ${port}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 120_000,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
      // E2E uses the local simulated Wompi checkout (no external network).
      PAYMENT_GATEWAY: process.env.PAYMENT_GATEWAY ?? 'mock',
      APP_URL: process.env.APP_URL ?? baseURL,
      // The suite signs in many times from one loopback IP; relax auth rate
      // limits for the test server only (`ops:preflight` rejects this in production).
      E2E_RELAX_RATE_LIMITS: process.env.E2E_RELAX_RATE_LIMITS ?? 'true',
    },
  },
});
