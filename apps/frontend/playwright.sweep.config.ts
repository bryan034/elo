import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  outputDir: './test-results/sweep', testDir: './tests/e2e', testMatch: /zz-sweep/, workers: 4, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3002', timezoneId: 'Asia/Singapore' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: { command: 'npx next dev --hostname 127.0.0.1 -p 3002', url: 'http://127.0.0.1:3002', reuseExistingServer: true, timeout: 180_000 },
});
