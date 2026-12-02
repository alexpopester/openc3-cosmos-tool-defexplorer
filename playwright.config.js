import { defineConfig } from '@playwright/test'

/*
 * E2E tests run against the standalone harness (mock API with the demo
 * fixtures). Set CHROME_PATH to use an installed Chrome instead of
 * `npx playwright install chromium`.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5174/tools/defexplorer/',
    viewport: { width: 1600, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
    launchOptions: process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : {},
  },
  webServer: {
    command:
      'npx vite build --config vite.standalone.config.js && npx vite preview --config vite.standalone.config.js --port 5174 --strictPort',
    url: 'http://localhost:5174/tools/defexplorer/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
