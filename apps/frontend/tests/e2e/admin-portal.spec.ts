import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const assets = resolve('../../services/profile-service/admin_portal/static');
const base = 'https://elocareers.com/admin';

async function openPortal(page: Page, role = 'owner') {
  const member = { email: 'member@example.test', role: 'viewer', pending: false };
  const grants: unknown[] = [];
  const user = { name: 'Alex Tan', email: 'alex@example.test', plan: 'free', account_id: 'synthetic', created_at: '2026-12-16T12:00:00Z' };
  const daily = Array.from({ length: 7 }, (_, i) => ({ day: '2026-12-' + (10 + i), active: 10 + i, regular: i + 1 }));
  await page.route(base + '/**', route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/admin\//, '/');
    if (path.startsWith('/assets/fonts/')) return route.fulfill({ path: 'public/fonts/' + path.split('/').pop() });
    if (path === '/' || path.startsWith('/assets/')) {
      const file = path === '/' ? 'index.html' : path.slice(8);
      return route.fulfill({ body: readFileSync(resolve(assets, file)), contentType:
        file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : 'text/html' });
    }
    if (path === '/api/me') return role === 'pending' || role === 'returning'
      ? route.fulfill({ status: 401 }) : route.fulfill({ json: { role } });
    if (path === '/api/enroll') return route.fulfill({ json: {
      email: member.email, ...(role === 'pending' ? { secret: 'SYNTHETICKEY', qr: [[true, false], [false, true]] } : {}),
    } });
    if (path === '/api/password-reset') return route.fulfill({ json: { ok: true } });
    if (path === '/api/login') {
      role = 'viewer';
      return route.fulfill({ json: { role } });
    }
    if (path === '/api/overview') return route.fulfill({ json: {
      metrics: { accounts: 152, premium: 26, subscriptions: 10, active: 62, signups: 14, daily, regular: 19,
        end: '2026-12-16T12:00:00Z', first_day: '2026-12-01', clicks: 24, clickers: 16, week_interest: 5,
        pages: [{ page: 'roadmap', users: 2, seconds: 146 }, { page: 'jobs', users: 7, seconds: 336 }] },
      traffic: { visitors: 82, visits: 143, pageviews: 245, bounces: 4 },
    } });
    if (path === '/api/requests') return route.fulfill({ json: { total: 1, rows: [{
      request_id: 'fixture', email: 'learner@example.test', status: grants.length ? 'premium' : 'eligible',
      source: 'google_forms', requested_at: '2026-12-16T12:00:00Z',
    }] } });
    if (path === '/api/users') {
      expect(route.request().postDataJSON()).toEqual({ search: 'Alex', offset: 0, purpose: 'support' });
      return route.fulfill({ json: { total: 1, rows: [user] } });
    }
    if (path === '/api/records') {
      const { section, purpose, account_id } = route.request().postDataJSON();
      expect(purpose).toBe('support');
      expect(account_id).toBe(user.account_id);
      const rows = section === 'jobs' ? [{ 'snapshot.title': 'Data analyst', status: 'applied', record_id: 'synthetic-job' }]
        : section === 'cv' ? [] : [{ 'capability_declarations.name': ['SQL', '<img src=x>'], record_id: 'fixture' }];
      return route.fulfill({ json: { user, total: rows.length, rows } });
    }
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
  await page.goto(base + '/');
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

test('managers review form matches without a manual grant bypass', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { grants } = await openPortal(page, 'manager');
  await expect(page.getByRole('button', { name: 'Team access' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Premium access' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'User records' })).toBeHidden();
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await expect(page.getByLabel('Recipient email')).toHaveCount(0);
  await expect(page.getByText(/Form submitted/)).toBeVisible();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const dialog = page.getByRole('dialog');
  const through = await dialog.getByLabel('Last day of access').inputValue();
  expect(grants).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('status')).toContainText('learner@example.test');
  expect(grants).toEqual([{ request_id: 'fixture', through }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('records keep search context, distinguish empty data and clear on permission loss', async ({ page }) => {
  await openPortal(page);
  await page.getByRole('button', { name: 'User records' }).click();
  await page.getByLabel('Reason for access').selectOption('support');
  await page.getByLabel('Name, email or account ID').fill('Alex');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'View records' }).click();
  await expect(page.getByText('<img src=x>')).toBeVisible();
  await expect(page.locator('img')).toHaveCount(0);
  await page.getByLabel('Record type').selectOption('cv');
  await expect(page.getByText(/No records saved/)).toBeVisible();
  await page.getByLabel('Record type').selectOption('jobs');
  await expect(page.getByText('applied')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('records.png'), fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: /Back to results/ }).click();
  await expect(page.getByLabel('Name, email or account ID')).toHaveValue('Alex');
  await page.route(base + '/api/records', route => route.fulfill({ status: 403 }));
  await page.getByRole('button', { name: 'View records' }).click();
  await expect(page.getByRole('button', { name: 'User records' })).toBeHidden();
  await expect(page.getByText('alex@example.test')).toHaveCount(0);
});

test('owners can invite a new account with analytics access only', async ({ page }) => {
  await openPortal(page);
  await page.route(base + '/api/invite', route => {
    expect(route.request().postDataJSON()).toEqual({ email: 'new@example.test', role: 'viewer', records: false });
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Team access' }).click();
  await page.getByLabel('Invite email').fill('new@example.test');
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText('Invitation sent.')).toBeVisible();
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
  await expect(page.getByRole('button', { name: 'Premium access' })).toBeHidden();
  await expect(page.getByLabel('Recipient email')).toBeHidden();
});

test('a revoked manager loses the open grant form when the server denies it', async ({ page }) => {
  await openPortal(page, 'manager');
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  await page.route(base + '/api/grant', route => route.fulfill({ status: 403 }));
  await page.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Premium requests' })).toBeHidden();
  await expect(page.getByRole('status')).toContainText('Premium permission required');
  await expect(page.getByText('1m 13s')).toBeVisible();
});

test('owner searches both plans and confirms changes with recoverable errors', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openPortal(page);
  const changes: Record<string, string>[] = [];
  const account = { account_id: 'fixture', name: 'Alex Tan', email: 'alex@example.test', revision: 'v1' };
  let premium = true;
  let domain = '';
  await page.route(base + '/api/premium', route => {
    const { plan, search } = route.request().postDataJSON();
    const match = (plan === 'premium') === premium && account.name.includes(search);
    return route.fulfill({ json: {
      rows: match ? [{ ...account, source: premium ? 'manual' : 'free' }] : [], total: Number(match),
      domains: domain ? [{ domain, revision: 'v2' }] : [],
    } });
  });
  await page.route(base + '/api/premium-change', route => {
    const body = route.request().postDataJSON();
    changes.push(body);
    if (changes.length === 1) return route.fulfill({ status: 409, json: { detail: 'Refresh and check access.' } });
    if (body.domain) domain = body.action === 'add' ? body.domain : '';
    else premium = body.action === 'grant';
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Premium access' }).click();
  const search = page.getByLabel('Username or email');
  await search.fill('Nobody');
  await search.press('Enter');
  await expect(page.getByText('No matching accounts.')).toBeVisible();
  await search.fill('Alex');
  await search.press('Enter');
  const dialog = page.getByRole('dialog');
  const revoke = page.getByRole('button', { name: 'Revoke Premium' });
  await revoke.click();
  await expect(dialog).toContainText(account.email);
  await dialog.getByText('Cancel').click();
  expect(changes).toHaveLength(0);
  await revoke.click();
  await dialog.getByText('Confirm revocation').click();
  await expect(dialog.getByRole('alert')).toContainText('Refresh and check');
  await dialog.getByText('Cancel').click();
  await page.getByText('Refresh', { exact: true }).click();
  await revoke.click();
  await dialog.getByText('Confirm revocation').click();
  await expect(page.getByRole('status')).toContainText('Premium revoked');
  await page.getByLabel('Account plan').selectOption('free');
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const through = await dialog.locator('input').inputValue();
  await dialog.getByText('Confirm grant').click();
  await expect(page.getByRole('status')).toContainText('Premium granted');
  await page.getByLabel('Email domain').fill('*.example.test');
  await page.getByText('Add domain', { exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Enter an exact domain');
  await page.getByLabel('Email domain').fill('@Example.test');
  await page.getByText('Add domain', { exact: true }).click();
  await expect(dialog).toContainText('example.test');
  await dialog.getByText('Confirm domain').click();
  await page.getByRole('button', { name: 'Remove domain' }).click();
  await dialog.getByText('Confirm removal').click();
  await expect(page.getByRole('status')).toContainText('Domain removed');
  expect(changes.slice(1)).toEqual([
    { action: 'revoke', account_id: 'fixture', revision: 'v1' },
    { action: 'grant', account_id: 'fixture', revision: 'v1', through },
    { action: 'add', domain: 'example.test' },
    { action: 'remove', domain: 'example.test', revision: 'v2' },
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


test('first admin visit opens setup with QR and manual key', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openPortal(page, 'pending');
  await expect(page.getByRole('heading', { name: 'Set up admin access' })).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('member@example.test');
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeVisible();
  await page.getByText('Can’t scan?', { exact: false }).click();
  await expect(page.getByText('SYNTHETICKEY')).toBeVisible();
  await expect(page.getByText('Forgot password?')).toBeHidden();
  await expect(page.getByText(/invitation code/i)).toHaveCount(0);
  await page.getByLabel('New admin password').fill('Fixture!');
  await page.getByLabel('Authenticator code').fill('123456');
  const login = page.waitForRequest(base + '/api/login');
  await page.getByRole('button', { name: 'Finish setup' }).click();
  expect((await login).postDataJSON()).toEqual({ email: 'member@example.test', password: 'Fixture!', code: '123456' });
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});

test('returning admins can reset their password with email and authenticator codes', async ({ page }) => {
  await openPortal(page, 'returning');
  await expect(page.getByText(/invitation code/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeHidden();
  await page.getByLabel('Email code').fill('012345');
  await page.getByLabel('New admin password').fill('NewPass!');
  await page.getByLabel('Authenticator code').fill('654321');
  const login = page.waitForRequest(base + '/api/login');
  await page.getByRole('button', { name: 'Reset password and sign in' }).click();
  expect((await login).postDataJSON()).toEqual({
    email: 'member@example.test', password: 'NewPass!', code: '654321', reset_code: '012345',
  });
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});

test('lost authenticator recovery verifies email before linking a replacement', async ({ page }) => {
  await openPortal(page, 'returning');
  await page.route(base + '/api/authenticator-reset', route => route.fulfill({ json: { ok: true } }));
  await page.route(base + '/api/authenticator-setup', route => {
    expect(route.request().postDataJSON()).toEqual({ password: 'Fixture!', email_code: '012345' });
    return route.fulfill({ json: { secret: 'NEWKEY', qr: [[true, false], [false, true]] } });
  });
  await page.getByRole('button', { name: 'Lost or changing authenticator?' }).click();
  await page.getByLabel('Email code').fill('012345');
  await page.getByLabel('Password', { exact: true }).fill('Fixture!');
  await expect(page.getByLabel('Authenticator code')).toBeHidden();
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeHidden();
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeVisible();
  await expect(page.getByLabel('Email code')).toBeHidden();
  await page.getByLabel('Authenticator code').fill('654321');
  const login = page.waitForRequest(base + '/api/login');
  await page.getByRole('button', { name: 'Replace authenticator and sign in' }).click();
  expect((await login).postDataJSON()).toEqual({
    email: 'member@example.test', password: 'Fixture!', code: '654321', replace_authenticator: true,
  });
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});
