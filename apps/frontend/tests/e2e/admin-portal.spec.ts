import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const assets = resolve('../../services/profile-service/admin_portal/static');
const origin = 'https://admin.elocareers.com';

async function openPortal(page: Page, role = 'owner') {
  const member = { email: 'member@example.test', role: 'viewer', pending: false };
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
    if (path === '/api/me') return route.fulfill({ json: { role } });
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
    if (path === '/api/team') return route.fulfill({ json: [
      { email: 'owner@example.test', role: 'owner', pending: false }, member,
      { email: 'pending@example.test', role: 'viewer', pending: true },
    ] });
    if (path === '/api/role') {
      const body = route.request().postDataJSON();
      if (body.email !== member.email) return route.abort();
      member.role = body.role;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/grant') {
      grants.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.abort();
  });
  await page.goto(origin);
  return { grants, member };
}

test('private dashboard shows account activity and confirms a grant for the selected request', async ({ page }) => {
  const { grants } = await openPortal(page);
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

test('managers can grant by email without a request but cannot manage the team', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { grants } = await openPortal(page, 'manager');
  await expect(page.getByRole('button', { name: 'Team access' })).toBeHidden();
  await page.getByRole('button', { name: 'Premium requests' }).click();
  const email = 'another@example.test';
  await page.getByLabel('Recipient email').fill(email);
  await page.getByRole('button', { name: 'Review grant' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(email);
  expect(grants).toHaveLength(0);
  const through = await dialog.getByLabel('Last day of access').inputValue();
  await dialog.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  expect(grants).toEqual([{ email, through }]);
  await expect(page.getByLabel('Recipient email')).toBeEmpty();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('owners can delegate and remove grants for enrolled admins only', async ({ page }) => {
  const { member } = await openPortal(page);
  await page.getByRole('button', { name: 'Team access' }).click();
  const allow = page.getByRole('button', { name: 'Allow Premium grants' });
  await allow.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(member.email);
  await dialog.getByRole('button', { name: 'Allow grants' }).click();
  await page.getByRole('button', { name: 'Remove Premium permission' }).click();
  expect(member.role).toBe('manager');
  await dialog.getByRole('button', { name: 'Remove permission' }).click();
  await expect(allow).toBeVisible();
  expect(member.role).toBe('viewer');
});

test('analytics viewers have no grant or team controls', async ({ page }) => {
  await openPortal(page, 'viewer');
  await expect(page.getByText('1m 13s')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Premium requests' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Team access' })).toBeHidden();
  await expect(page.getByLabel('Recipient email')).toBeHidden();
});

test('a revoked manager loses the open grant form when the server denies it', async ({ page }) => {
  await openPortal(page, 'manager');
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  await page.route(origin + '/api/grant', route => route.fulfill({ status: 403 }));
  await page.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Premium requests' })).toBeHidden();
  await expect(page.getByRole('status')).toContainText('Premium permission required');
  await expect(page.getByText('1m 13s')).toBeVisible();
});
