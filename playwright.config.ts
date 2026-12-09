import { defineConfig, devices } from '@playwright/test';

// E2E runs against the PRODUCTION build served under a GitHub-Pages-like sub-path
// (scripts/serve-subpath.mjs: dist/ only at /invention-machine/, 404.html elsewhere),
// so any root-absolute asset URL fails the run.
//
// Locally: `npm run e2e` builds (vite build) then serves. Set E2E_SKIP_BUILD=1 to
// reuse an existing dist/ (CI builds in an earlier step). Uses the preinstalled
// Chromium (PLAYWRIGHT_BROWSERS_PATH); never run `playwright install` locally.
// One browser at a time: `npx playwright test --project=desktop-chromium`.

// Not 4173 (vite preview's default) so we never "reuse" someone else's preview server.
const PORT = Number(process.env.E2E_PORT ?? 4317);
export const E2E_BASE_PATH = process.env.E2E_BASE_PATH ?? '/invention-machine/';
const CI = Boolean(process.env.CI);
const build = process.env.E2E_SKIP_BUILD ? '' : 'npx vite build && ';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: 1,
  reporter: CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }], ['github']]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL: `http://127.0.0.1:${PORT}${E2E_BASE_PATH}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    serviceWorkers: 'allow',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: `${build}node scripts/serve-subpath.mjs --dir dist --base ${E2E_BASE_PATH} --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}${E2E_BASE_PATH}`,
    reuseExistingServer: !CI,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
