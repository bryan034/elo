import { defineConfig, devices } from '@playwright/test';
export default defineConfig({ testDir: '.', workers: 1, reporter: [['list']], use: { baseURL: `http://127.0.0.1:${process.env.AUDIT_PORT ?? '3100'}`, timezoneId: 'Asia/Singapore', ...devices['iPhone 13'], browserName: 'chromium' } });
