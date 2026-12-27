import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig(base, {
  outputDir: './test-results/sweep',
  testDir: './tests/sweep',
});
