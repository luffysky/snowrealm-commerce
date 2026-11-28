import { defineConfig, devices } from '@playwright/test';

/**
 * E2E + accessibility (QA-11). Runs against the dev server (synthetic PGlite data).
 * Locally: `PW_CHANNEL=chrome pnpm e2e` uses the installed Chrome instead of downloading a browser.
 * CI uses the Google Chrome preinstalled on GitHub's Ubuntu runners (PW_CHANNEL=chrome).
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const channel = process.env.PW_CHANNEL || undefined;
// A browser that is already on the machine but not the build this Playwright version expects (e.g. cloud sandboxes).
const executablePath = process.env.PW_EXECUTABLE_PATH || undefined;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', locale: 'zh-TW', timezoneId: 'Asia/Taipei',
    ...(executablePath ? { launchOptions: { executablePath } } : {}) },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: {
    command: `pnpm --filter @sr/discover exec next dev --port ${PORT}`,
    url: `http://localhost:${PORT}/v1/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // DB stays in the OS temp dir (outside the tree, so the file watcher doesn't loop)
    env: { DEV_AUTH: '1' },
  },
});
