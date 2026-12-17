import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const assets = resolve('../../services/profile-service/admin_portal/static');
const origin = 'https://admin.elocareers.com';

test('private dashboard shows account activity and confirms a grant for the selected request', async ({ page }) => {
  const grants: unknown[] = [];
  const daily = Array.from({ length: 7 }, (_, i) => ({ day: '2026-12-' + (10 + i), active: 10 + i, regular: i + 1 }));
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/assets/fonts/')) return route.fulfill({ path: 'public/fonts/' + path.split('/').pop() });
    if (path === '/' || path.startsWith('/assets/')) {
      const file = path === '/' ? 'index.html' : path.slice(8);
      return route.fulfill({ body: readFileSync(resolve(assets, file)), contentType:
        file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : 'text/html' });
    }
    if (path === '/api/me') return route.fulfill({ json: { role: 'owner' } });
    if (path === '/api/overview') return route.fulfill({ json: {
      metrics: { accounts: 152, premium: 26, subscriptions: 10, active: 62, signups: 14, daily, regular: 19,
        end: '2026-12-16T12:00:00Z', first_day: '2026-12-01', clicks: 24, clickers: 16, week_interest: 5,
        pages: [{ page: 'roadmap', users: 2, seconds: 146 }, { page: 'jobs', users: 7, seconds: 336 }] },
      traffic: { visitors: 82, visits: 143, pageviews: 245, bounces: 4 },
    } });
    if (path === '/api/requests') return route.fulfill({ json: { total: 1, rows: [{
      request_id: 'fixture', email: 'learner@example.test', status: grants.length ? 'premium' : 'eligible',
      source: 'premium_request', requested_at: '2026-12-16T12:00:00Z',
    }] } });
    if (path === '/api/grant') {
      grants.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.abort();
  });
  await page.goto(origin);
  await expect(page.getByText('1m 13s')).toBeVisible();
  await expect(page.getByText('Anonymous visitors', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('overview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('learner@example.test');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(grants).toHaveLength(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const through = await dialog.locator('input').inputValue();
  await dialog.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByText('Premium', { exact: true })).toBeVisible();
  expect(grants).toEqual([{ request_id: 'fixture', through }]);
  await expect(page.getByRole('button', { name: 'Grant Premium' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByText('1m 13s')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
