import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

const nodeTests = [
  'src/features/assessment/levels.test.ts',
  'src/features/calendar/busy-times.test.ts',
  'src/features/chats-socials/expert-fields.test.ts',
  'src/features/cv-ingestion/dates.test.ts',
  'src/features/dashboard/home-data.test.ts',
  'src/features/roadmap/roadmap-{calendar,day}.test.ts',
  'src/features/settings/sections.test.ts',
  'src/lib/{errors,format}.test.ts',
  'src/proxy.test.ts',
  'tests/unit/{check-browser-build,run-e2e}.test.ts',
];

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    maxWorkers: process.env.CI ? undefined : 2,
    projects: [
      { extends: true, test: { name: 'node', environment: 'node', include: nodeTests } },
      {
        extends: true,
        test: {
          name: 'browser',
          environment: 'jsdom',
          setupFiles: ['./tests/setup.ts'],
          include: ['src/**/*.{test,spec}.{ts,tsx}', 'tests/unit/**/*.{test,spec}.{ts,tsx}'],
          exclude: [...configDefaults.exclude, ...nodeTests],
        },
      },
    ],
    passWithNoTests: true,
  },
});
