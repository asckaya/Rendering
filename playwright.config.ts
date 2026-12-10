import { defineConfig } from '@playwright/test';

const url = 'http://127.0.0.1:5187';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './e2e',
  outputDir: './.rendering/playwright-results',
  use: {
    baseURL: url,
    browserName: 'chromium',
    viewport: { width: 1440, height: 960 },
    launchOptions: executablePath ? { executablePath } : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command:
      'pnpm --filter @rendering/web exec vite --host 127.0.0.1 --mode e2e --port 5187 --strictPort',
    port: 5187,
    reuseExistingServer: false,
  },
});
