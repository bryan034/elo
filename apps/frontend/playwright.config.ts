import { defineConfig, devices } from '@playwright/test';

process.env.NEXT_PUBLIC_ELO_APP_ENV ??= 'development';
process.env.NEXT_PUBLIC_ELO_EVENT_DISCOVERY ??= 'true';
process.env.NEXT_PUBLIC_ELO_EVENT_HOSTING ??= 'true';
process.env.NEXT_PUBLIC_ELO_JOB_APPLICATIONS ??= 'true';

export default defineConfig({
  outputDir: './test-results/e2e',
  testDir: './tests/e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:3000',
    timezoneId: 'Asia/Singapore',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    env: process.env.CI ? undefined : {
      ELO_LOCAL_E2E: '1',
      TURBO_TASKS_AVAILABLE_PARALLELISM: '2',
      RAYON_NUM_THREADS: '2',
      TOKIO_WORKER_THREADS: '2',
    },
    command: 'npm run build && npm run start -- --hostname 127.0.0.1',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
