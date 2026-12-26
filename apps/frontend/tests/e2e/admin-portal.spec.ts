import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const assets = resolve('../../services/profile-service/admin_portal/static');
const base = 'https://elocareers.com/admin';

async function openPortal(page: Page, role = 'owner') {
  const member = { email: 'member@example.test', role: 'viewer', pending: false };
  const grants: unknown[] = [];
  const user = { name: 'Alex Tan', email: 'alex@example.test', plan: 'free', account_id: 'synthetic', created_at: '2026-12-16T12:00:00Z' };
  const daily = Array.from({ length: 7 }, (_, i) => ({ day: '2026-12-' + (10 + i), active: [15, 22, 18, 30, 16, 27, 16][i], regular: [3, 9, 8, 17, 6, 12, 7][i] }));
  await page.route(base + '/**', route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/admin\//, '/');
    if (path === '/assets/elo-logo.svg') return route.fulfill({ path: 'public/brand/elo-logo.svg' });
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
      metrics: { accounts: 152, premium: 26, subscriptions: 10, active: 62, signups: 14, previous_signups: 9, repeat_users: 29, waitlist_clickers: 12, daily, regular: 19,
        end: '2026-12-16T12:00:00Z', first_day: '2026-12-01', clicks: 24, clickers: 16, week_interest: 5,
        pages: [{ page: 'dashboard', users: 61, seconds: 3250 }, { page: 'career-goal', users: 41, seconds: 6622 },
          { page: 'cv', users: 35, seconds: 2234 }, { page: 'roadmap', users: 32, seconds: 2336 }, { page: 'jobs', users: 7, seconds: 336 }] },
      traffic: { visitors: 82, visits: 143, pageviews: 245, bounces: 4, totaltime: 411,
        performance: { count: 108, lcp: { p75: 2111 }, inp: { p75: 162 }, ttfb: { p75: 230 } },
        errors: { occurrences: 5, visits: 3 } },
    } });
    if (path === '/api/requests') return route.fulfill({ json: { total: 1, rows: [{
      request_id: 'fixture', email: 'learner@example.test', status: grants.length ? 'premium' : 'eligible',
      source: 'google_forms', requested_at: '2026-12-16T12:00:00Z',
    }] } });
    if (path === '/api/users') {
      const body = route.request().postDataJSON();
      expect(body).toEqual({ search: body.search === '' ? '' : 'Alex', offset: 0 });
      return route.fulfill({ json: { total: 1, rows: [user] } });
    }
    if (path === '/api/records') {
      const { section, purpose, account_id } = route.request().postDataJSON();
      expect(purpose).toBeUndefined();
      expect(account_id).toBe(user.account_id);
      const rows = section === 'jobs' ? [{ 'snapshot.title': 'Data analyst', status: 'applied', record_id: 'synthetic-job' }]
        : section !== 'account' ? [] : [{ 'capability_declarations.name': ['SQL', '<img src=x>'], record_id: 'fixture' }];
      return route.fulfill({ json: { user, total: rows.length, rows } });
    }
    if (path === '/api/premium') return route.fulfill({ json: { rows: [], total: 0, domains: [] } });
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
  await expect(page.getByText('46.8%')).toBeVisible();
  await expect(page.getByText('2.11 s')).toBeVisible();
  await expect(page.getByText('162 ms')).toBeVisible();
  await expect(page.getByText('9 in prior period')).toBeVisible();
  await page.getByRole('button', { name: /13 Dec, active accounts/ }).focus();
  await expect(page.getByText('30 active', { exact: true })).toBeVisible();
  await expect(page.getByText('17 regular', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('6 regular', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /14 Dec, active accounts/ }).blur();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('14px Inter'))).toBe(true);
  expect(await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(entry => entry.name.includes('/fonts/')).map(entry => new URL(entry.name).pathname)))
    .toContain('/admin/assets/fonts/inter-400.ttf');
  await page.screenshot({ path: test.info().outputPath('overview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('learner@example.test');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(grants).toHaveLength(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const through = await dialog.getByLabel('Last day of access').inputValue();
  await dialog.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByText('Premium', { exact: true })).toBeVisible();
  expect(grants).toEqual([{ request_id: 'fixture', through }]);
  await expect(page.getByRole('button', { name: 'Grant Premium' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByText('1m 13s')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('mobile.png'), fullPage: true });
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

test('records default to all accounts and combine search with progress filters', async ({ page }) => {
  await openPortal(page);
  const queries: unknown[] = [];
  await page.route(base + '/api/users', route => {
    queries.push(route.request().postDataJSON());
    return route.fulfill({ json: { rows: [], total: 0 } });
  });
  await page.getByRole('button', { name: 'User records' }).click();
  await expect(page.getByText('No matches')).toBeVisible();
  expect(queries).toEqual([{ search: '', offset: 0 }]);
  await page.getByLabel('Name, email or account ID').fill('Alex');
  await page.getByLabel('Account created').selectOption('oldest');
  await page.getByLabel('Career goal').selectOption('yes');
  await page.getByLabel('Skills Profile').selectOption('no');
  await page.getByLabel('CV upload').selectOption('yes');
  await expect.poll(() => queries.at(-1)).toEqual({ search: 'Alex', offset: 0, order: 'oldest',
    has_goal: true, has_skills: false, has_cv: true });
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(() => queries.at(-1)).toEqual({ search: '', offset: 0 });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
});

test('Premium grant forms share a row when space permits', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPortal(page);
  await page.getByRole('button', { name: 'Premium access' }).click();
  const email = page.locator('#email-grants');
  const domain = page.locator('#domains');
  await expect(domain).toBeVisible();
  expect((await email.boundingBox())!.y).toBe((await domain.boundingBox())!.y);
  await page.setViewportSize({ width: 375, height: 812 });
  expect((await email.boundingBox())!.y).toBeLessThan((await domain.boundingBox())!.y);
  expect((await domain.boundingBox())!.y).toBeLessThan((await page.locator('#content').boundingBox())!.y);
});

test('records keep search context, distinguish empty data and clear on permission loss', async ({ page }) => {
  await openPortal(page);
  await page.getByRole('button', { name: 'User records' }).click();
  await expect(page.getByRole('button', { name: 'View records' })).toBeVisible();
  await expect(page.getByLabel('Reason for access')).toHaveCount(0);
  await page.getByLabel('Name, email or account ID').fill('Alex');
  const searched = page.waitForRequest(request => request.url() === base + '/api/users' && request.postDataJSON().search === 'Alex');
  await page.getByRole('button', { name: 'Search' }).click();
  await searched;
  await page.getByRole('button', { name: 'View records' }).click();
  const type = page.getByLabel('Record type');
  await expect(type).toHaveValue('all');
  await expect(type.locator('option:checked')).toHaveText('All');
  await expect(page.getByText('<img src=x>')).toBeVisible();
  await expect(page.locator('img')).toHaveCount(0);
  await expect(page.getByText('applied')).toBeVisible();
  await page.getByLabel('Search records').fill('SQL');
  await expect(page.getByText('applied')).toBeHidden();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await type.selectOption('cv');
  await expect(page.getByText(/No records saved/)).toBeVisible();
  await type.selectOption('jobs');
  await expect(page.getByText('applied')).toBeVisible();
  await expect(page.getByText('<img src=x>')).toBeHidden();
  await type.selectOption({ label: 'All' });
  await expect(page.getByText('<img src=x>')).toBeVisible();
  await expect(page.getByText('applied')).toBeVisible();
  await type.selectOption('jobs');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(type).toHaveValue('all');
  await expect(page.getByText('2 matching records')).toBeVisible();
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

test('an owner can grant a missing email Premium straight from account search', async ({ page }) => {
  await openPortal(page);
  const changes: unknown[] = [];
  await page.route(base + '/api/premium', route => route.fulfill({ json: {
    rows: [], total: 0, domains: [], emails: changes.length ? [{ email: 'future@example.test', revision: 'v1' }] : [],
  } }));
  await page.route(base + '/api/premium-change', route => {
    changes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Premium access' }).click();
  const search = page.getByLabel('Find an account');
  await search.fill('Future@Example.test');
  await search.press('Enter');
  const grant = page.getByRole('button', { name: 'Grant Premium by email' });
  await grant.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('future@example.test');
  expect(changes).toHaveLength(0);
  await dialog.getByText('Confirm email').click();
  await expect(page.getByText(/Premium is already set up/)).toBeVisible();
  await expect(grant).toHaveCount(0);
  expect(changes).toEqual([{ action: 'add_email', email: 'future@example.test' }]);
});

test('owner searches both plans and confirms changes with recoverable errors', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openPortal(page);
  const changes: Record<string, string>[] = [];
  const account = { account_id: 'fixture', name: 'Alex Tan', email: 'alex@example.test', revision: 'v1' };
  let premium = true;
  let domain = '';
  let email = '';
  await page.route(base + '/api/premium', route => {
    const { plan, search } = route.request().postDataJSON();
    const match = (plan === 'all' || (plan === 'premium') === premium) && account.name.includes(search);
    return route.fulfill({ json: {
      rows: match ? [{ ...account, source: premium ? 'manual' : 'free' }] : [], total: Number(match),
      emails: email ? [{ email, revision: 'v3' }] : [],
      domains: domain ? [{ domain, revision: 'v2' }] : [],
    } });
  });
  await page.route(base + '/api/premium-change', route => {
    const body = route.request().postDataJSON();
    changes.push(body);
    if (changes.length === 1) return route.fulfill({ status: 409, json: { detail: 'Refresh and check access.' } });
    if (body.email) email = body.action === 'add_email' ? body.email : '';
    else if (body.domain) domain = body.action === 'add' ? body.domain : '';
    else premium = body.action === 'grant';
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Premium access' }).click();
  const search = page.getByLabel('Find an account');
  await expect(page.getByLabel('Account plan')).toHaveValue('all');
  await search.fill('Nobody');
  await search.press('Enter');
  await expect(page.getByText('No matching accounts.')).toBeVisible();
  await search.fill('Alex');
  await search.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(page.getByText(account.email)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('accounts-mobile.png'), fullPage: true });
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
  const through = await dialog.getByLabel('Last day of access').inputValue();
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
  await page.getByLabel('Exact email address').fill('Future+One@Example.test');
  await page.getByRole('button', { name: 'Add email' }).click();
  await expect(dialog).toContainText('future+one@example.test');
  await dialog.getByText('Confirm email').click();
  await expect(page.getByLabel('Exact email address')).toHaveValue('');
  await page.getByRole('button', { name: 'Remove email' }).click();
  await dialog.getByText('Confirm removal').click();
  await expect(page.getByRole('status')).toContainText('Email grant removed');
  expect(changes.slice(1)).toEqual([
    { action: 'revoke', account_id: 'fixture', revision: 'v1' },
    { action: 'grant', account_id: 'fixture', revision: 'v1', through },
    { action: 'add', domain: 'example.test' },
    { action: 'remove', domain: 'example.test', revision: 'v2' },
    { action: 'add_email', email: 'future+one@example.test' },
    { action: 'remove_email', email: 'future+one@example.test', revision: 'v3' },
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

test('owner finds Free and subscribed accounts together and chooses an inclusive grant length', async ({ page }) => {
  await openPortal(page);
  const account = { account_id: 'free', email: 'alex@example.test', name: 'Alex Tan', revision: 'v1', source: 'free' };
  const paid = { account_id: 'paid', email: 'alexandra@example.test', name: 'Alexandra Lim', revision: 'v2', source: 'subscription' };
  let through = '';
  await page.route(base + '/api/premium', route => {
    const { plan, search, offset } = route.request().postDataJSON();
    expect(plan).toBe('all');
    expect(offset).toBe(0);
    const rows = search === 'alex' ? [through ? { ...account, source: 'trial', through } : account, paid] : [];
    return route.fulfill({ json: { rows, total: rows.length, domains: [] } });
  });
  await page.route(base + '/api/premium-change', route => {
    const body = route.request().postDataJSON();
    through = body.through;
    expect(body).toEqual({ account_id: 'free', revision: 'v1', action: 'grant', through });
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Find an account or grant Premium' }).click();
  const input = page.getByLabel('Find an account');
  await expect(input).toBeFocused();
  await input.fill('alex');
  await page.getByRole('button', { name: 'Search accounts' }).click();
  await expect(page.getByText('Managed in Stripe')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Revoke Premium' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('accounts.png'), fullPage: true });
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(account.email);
  const date = dialog.getByLabel('Last day of access');
  await expect(dialog.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: '7 days' }).click();
  const first = await date.getAttribute('min');
  const end = await date.inputValue();
  expect(Date.parse(end) - Date.parse(first!)).toBe(6 * 86400000);
  await expect(dialog.locator('#end-date')).toHaveText(/^[1-9]\d? [A-Za-z]+ \d{4}$/);
  expect(through).toBe('');
  await page.screenshot({ path: test.info().outputPath('grant.png') });
  await dialog.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('status')).toContainText('Premium granted');
  expect(through).toBe(end);
  await expect(page.getByRole('button', { name: 'Revoke Premium' })).toBeVisible();
  await expect(input).toHaveValue('alex');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(input).toHaveValue('');
});

test('a longer reporting window separates no activity from unavailable data without padded numbers', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openPortal(page, 'viewer');
  await expect(page.getByText('1m 4s')).toBeVisible();
  await page.route(base + '/api/overview?days=30', route => route.fulfill({ json: {
    metrics: { accounts: 201, premium: 1, subscriptions: 0, active: 0, signups: 0, previous_signups: 0,
      repeat_users: 0, regular: 0, clickers: 0, clicks: 0, week_interest: 0, waitlist_clickers: 0, first_day: null,
      daily: Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, i + 1)).toISOString().slice(0, 10), active: 0, regular: 0 })),
      pages: [], end: '2026-12-30T00:00:00Z' },
    traffic: null, umami_status: 'access',
  } }));
  await page.getByLabel('Reporting period').selectOption('30');
  await expect(page.getByText('No activity recorded in this period.')).toBeVisible();
  await expect(page.getByText(/Browser timings unavailable/)).toBeVisible();
  await expect(page.getByText(/Total Premium/)).toContainText('<1%');
  await expect(page.getByText(/1 Dec – 30 Dec/)).toBeVisible();
  await expect(page.getByText(/reporting user’s access/)).toBeVisible();
  await expect(page.locator('#content')).not.toContainText(/NaN|Infinity|\b0\d/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.unroute(base + '/api/overview?days=30');
  await page.getByRole('button', { name: 'Retry Umami' }).click();
  await expect(page.getByText('Anonymous visitors', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Reporting period')).toHaveValue('30');
});

test('account profiles display records immediately and allow a grant with no expiry', async ({ page }) => {
  await openPortal(page);
  const account = { account_id: 'synthetic', name: 'Alex Tan', email: 'alex@example.test', revision: 'v1' };
  let granted = false;
  await page.route(base + '/api/premium', route => route.fulfill({ json: {
    rows: [{ ...account, source: granted ? 'perpetual' : 'free' }], total: 1, domains: [],
  } }));
  await page.route(base + '/api/premium-change', route => {
    expect(route.request().postDataJSON()).toEqual({
      account_id: account.account_id, revision: 'v1', action: 'grant', through: null,
    });
    granted = true;
    return route.fulfill({ json: { ok: true } });
  });
  await page.getByRole('button', { name: 'Premium access' }).click();
  await page.getByRole('button', { name: account.name }).click();
  await expect(page.getByText('SQL', { exact: true })).toBeVisible();
  await expect(page.getByText('applied')).toBeVisible();
  await page.getByRole('combobox', { name: 'Updated' }).selectOption('7');
  await expect(page.getByText('No matching records')).toBeVisible();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  await page.getByLabel('No expiry').check();
  await expect(page.getByLabel('Last day of access')).toBeHidden();
  await page.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('status')).toContainText('No expiry');
  await page.getByRole('button', { name: 'Change grant' }).click();
  await expect(page.getByLabel('No expiry')).toBeChecked();
});

test('owners can drill into a chart day and switch to daily visitors', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'));
  await openPortal(page);
  await page.route(base + '/api/users', route => {
    const { day, cohort } = route.request().postDataJSON();
    if (cohort === 'day') expect(day).toBe('2026-12-13');
    const rows = cohort === 'daily' ? [] : [{
      account_id: 'synthetic', name: 'Alex Tan', email: 'alex@example.test', plan: 'free',
      active_days: 4, last_active: '2026-12-13',
    }];
    return route.fulfill({ json: { rows, total: rows.length, counts: { day: 1, week: 1, month: 1, daily: 0 } } });
  });
  await page.getByRole('button', { name: /13 Dec, active accounts/ }).focus();
  await page.getByRole('button', { name: 'View active accounts' }).click();
  await expect(page.getByText('Alex Tan')).toBeVisible();
  await page.getByLabel('Activity window').selectOption('daily');
  await expect(page.getByText('No recorded activity for this window.')).toBeVisible();
});

test('a waitlist grant can continue until revoked', async ({ page }) => {
  const { grants } = await openPortal(page, 'manager');
  await expect(page.getByRole('button', { name: 'Activity', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Premium requests' }).click();
  await page.getByRole('button', { name: 'Grant Premium' }).click();
  await page.getByLabel('No expiry').check();
  await page.getByRole('button', { name: 'Confirm grant' }).click();
  await expect(page.getByRole('status')).toContainText('No expiry');
  expect(grants).toEqual([{ request_id: 'fixture', through: null }]);
});

test('overview applies inclusive custom dates and keeps them on refresh', async ({ page }) => {
  await openPortal(page);
  await expect(page.getByText('9 in prior period')).toBeVisible();
  const range = page.getByLabel('Reporting period');
  const all = page.waitForRequest(base + '/api/overview?days=all');
  await range.selectOption('all');
  await all;
  await range.selectOption('custom');
  await page.getByLabel('From (SGT)').fill('2026-01-15');
  await page.getByLabel('Through (SGT)').fill('2026-01-14');
  await page.getByRole('button', { name: 'Apply dates' }).click();
  await expect(page.locator('#through:invalid')).toHaveCount(1);
  await page.getByLabel('Through (SGT)').fill('2026-01-15');
  await page.route(base + '/api/overview?days=custom*', route => route.fulfill({ json: {
    metrics: { accounts: 5, premium: 2, subscriptions: 1, signups: 3, previous_signups: 1, repeat_users: 0, active: 0,
      daily: [], pages: [], start: '2026-01-15T00:00:00+08:00', end: '2026-01-15T23:59:59+08:00',
      clicks: 0, clickers: 0, week_interest: 0, waitlist_clickers: 0 },
    traffic: null, umami_status: 'credentials',
  } }));
  for (const name of ['Apply dates', 'Refresh']) {
    const request = page.waitForRequest(base + '/api/overview?days=custom&start=2026-01-15&end=2026-01-15');
    await page.getByRole('button', { name, exact: true }).click();
    await request;
    await expect(page.getByText('Outside retention period')).toBeVisible();
    await expect(page.getByText(/Activity for these dates has expired/)).toBeVisible();
  }
});

test('Premium rows are green in both directories and account sorting retains the plan', async ({ page }) => {
  await openPortal(page);
  const user = { name: 'Alex Tan', email: 'alex@example.test', created_at: '2026-01-01T17:00:00Z', plan: 'premium', source: 'manual' };
  const orders: string[] = [];
  await page.route(base + '/api/premium', route => {
    const { plan, order } = route.request().postDataJSON();
    orders.push(plan + '/' + order);
    return route.fulfill({ json: { rows: [user], total: 1, domains: [] } });
  });
  await page.route(base + '/api/users', route => route.fulfill({ json: { rows: [user], total: 1 } }));
  await page.getByRole('button', { name: 'Premium access' }).click();
  await page.getByLabel('Account plan').selectOption('premium');
  await page.getByLabel('Sort accounts').selectOption('newest');
  await expect.poll(() => orders.at(-1)).toBe('premium/newest');
  await page.getByLabel('Sort accounts').selectOption('oldest');
  await expect.poll(() => orders.at(-1)).toBe('premium/oldest');
  const row = page.locator('.line').filter({ hasText: 'Alex Tan' });
  await expect(row).toContainText('Joined 2 Jan 2026');
  await expect(row).toHaveCSS('background-color', 'rgb(236, 253, 245)');
  await page.getByRole('button', { name: 'User records' }).click();
  await expect(row.getByRole('button', { name: 'View records' })).toBeVisible();
  await expect(row).toHaveCSS('background-color', 'rgb(236, 253, 245)');
});
