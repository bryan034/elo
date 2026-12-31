import { expect, test, type Page } from '@playwright/test';

type Preferences = Record<string, boolean>;

async function signIn(page: Page) {
  const state = {
    preferences: { week_ready: true, missed_sessions: true, pip_replies: true, direct_messages: true, message_previews: true, coffee_chats: true } as Preferences,
    saved: [] as Preferences[],
    sessions: [
      { id: 'a'.repeat(24), device: 'Safari on Mac', signed_in_at: '2030-01-02T01:00:00Z', expires_at: '2030-01-03T01:00:00Z', current: true },
      { id: 'b'.repeat(24), device: 'Chrome on Android', signed_in_at: '2030-01-01T01:00:00Z', expires_at: '2030-01-02T01:00:00Z', current: false },
    ],
    signedOut: [] as string[],
  };
  await page.addInitScript(() => {
    if (location.hostname !== '127.0.0.1' || window.name === 'signed-in') return;
    window.name = 'signed-in';
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
  });
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    switch (path) {
      case '/api/v1/profile/auth-config': return route.fulfill({ json: { mode: 'email' } });
      case '/api/v1/profile/school-categories': return route.fulfill({ json: [] });
      case '/api/v1/profile/auth/session': return route.fulfill({ json: {
        id: 'synthetic', name: 'sam lee', email: 'sam@example.test', provider: 'email', email_verified: true, account_type: 'free' } });
      case '/api/v1/profile': return route.fulfill({ json: { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } });
      case '/api/v1/profile/privacy': return route.fulfill({ json: { analytics_enabled: false, analytics_chosen: true, marketing_emails: false } });
      case '/api/v1/socials/profile': return route.fulfill({ json: {
        id: 'member_1', name: 'sam lee', headline: '', photo: null, experiences: [], discoverable: false, version: 1 } });
      case '/api/v1/notifications/unread-count': return route.fulfill({ json: { unread_count: 0 } });
      case '/api/v1/notifications/preferences':
        if (request.method() === 'PUT') {
          const change = request.postDataJSON() as Preferences;
          state.saved.push(change);
          state.preferences = { ...state.preferences, ...change };
        }
        return route.fulfill({ json: state.preferences });
      case '/api/v1/profile/auth/sessions': return route.fulfill({ json: state.sessions });
      default:
        if (path.startsWith('/api/v1/profile/auth/sessions/') && request.method() === 'DELETE') {
          const id = path.split('/').at(-1)!;
          state.signedOut.push(id);
          state.sessions = state.sessions.filter(session => session.id !== id);
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({ status: 404, json: { detail: 'Not found' } });
    }
  });
  return state;
}

test('Settings removes only the saved photo and retries a name refresh without renaming twice', async ({ page }) => {
  await signIn(page);
  let name = 'sam lee';
  let renames = 0;
  let refreshFailed = false;
  let refreshed = false;
  const photo = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'));
  const details = { headline: 'Exploring finance', experiences: [{ role: 'Intern', company: 'Studio', description: '', dates: '2024' }], discoverable: true };
  let profile = { ...details, name, photo: photo as string | null, id: 'member_1', version: 4 };
  await page.route('**/api/v1/profile/auth/session', route => route.fulfill({ json: {
    id: 'synthetic', name, email: 'sam@example.test', provider: 'email', email_verified: true, account_type: 'free',
  } }));
  await page.route('**/api/v1/profile/auth/name', route => {
    name = route.request().postDataJSON().name;
    renames++;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/v1/socials/profile', route => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({ ...details, photo: null, adult_attested: true, expected_version: 4 });
      profile = { ...profile, photo: null, version: 5 };
    } else if (renames) {
      if (!refreshFailed) {
        refreshFailed = true;
        return route.fulfill({ status: 503, json: {} });
      }
      refreshed = true;
      profile = { ...profile, name };
    }
    return route.fulfill({ json: profile });
  });
  await page.goto('/settings/account');
  await expect(page.locator('.settings-identity img.avatar-photo')).toBeVisible();
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByText('Photo removed.')).toBeVisible();
  await expect(page.locator('.settings-identity .avatar')).toHaveText('S');
  await expect(page.locator('.me .avatar')).toHaveText('S');
  await page.getByRole('button', { name: 'Change display name' }).click();
  await page.getByLabel('Display name', { exact: true }).fill('Jamie Lee');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Display name saved. Retry to refresh your Network profile.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Name updated.')).toBeVisible();
  await expect(page.locator('.me .avatar')).toHaveText('J');
  expect(renames).toBe(1);
  expect(refreshed).toBe(true);
  expect(profile).toMatchObject({ ...details, name: 'Jamie Lee', photo: null, version: 5 });
});

test('Settings swaps the sidebar for its own sections and saves each choice where it belongs', async ({ page }) => {
  const state = await signIn(page);
  await page.goto('/settings/notifications');

  const side = page.getByRole('complementary', { name: 'Workspace' });
  const sections = side.getByRole('navigation', { name: 'Settings sections' });
  await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Notifications' })).toHaveAttribute('aria-current', 'page');
  await expect(side.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
  await expect(side.getByRole('link', { name: 'Back to app' })).toHaveAttribute('href', '/dashboard');
  await expect(side.getByRole('button', { name: /Upgrade to Premium/ })).toBeVisible();
  await expect(side.locator('.me .avatar')).toHaveText('S');

  await page.getByRole('switch', { name: 'Missed sessions' }).click();
  await expect(page.getByRole('switch', { name: 'Missed sessions' })).not.toBeChecked();
  await page.getByRole('switch', { name: 'Direct messages' }).click();
  await expect(page.getByRole('switch', { name: 'Message previews' })).toHaveCount(0);
  expect(state.saved).toEqual([{ missed_sessions: false }, { direct_messages: false }]);

  await sections.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Account', level: 1 })).toBeVisible();
  await expect(sections.getByRole('link')).toHaveCount(6);
  await expect(side.getByRole('button', { name: /Upgrade to Premium/ })).toBeVisible();
  await expect(page.locator('.settings-identity .avatar')).toHaveText('S');
  const devices = page.getByRole('region', { name: 'Signed-in devices' });
  await expect(devices.getByText('This device')).toBeVisible();
  await devices.getByRole('button', { name: 'Sign out' }).click();
  await expect(devices.getByText('Chrome on Android')).toHaveCount(0);
  expect(state.signedOut).toEqual(['b'.repeat(24)]);

  await sections.getByRole('link', { name: 'General' }).click();
  await page.getByLabel('Start page').selectOption('/roadmap');
  expect(await page.evaluate(() => localStorage.getItem('elo.start-page'))).toBe('/roadmap');
  await page.getByRole('switch', { name: 'Reduce motion' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
  await page.getByRole('switch', { name: 'Show Pip' }).click();
  expect(await page.evaluate(() => localStorage.getItem('elo.pip.hidden'))).toBe('1');
});

test('phones pick a Settings section from the page', async ({ page }, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  const sections = page.getByRole('main').getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('link')).toHaveCount(6);
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({width, height: 844});
    for (const link of await sections.getByRole('link').all()) {
      await expect(link).toBeInViewport({ratio: 1});
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await page.setViewportSize({width: 390, height: 844});
  await sections.getByRole('link', { name: 'Privacy & data' }).click();
  await expect(page).toHaveTitle('Privacy & data · Settings · elo');
  await expect(sections.getByRole('link', { name: 'Privacy & data' })).toHaveAttribute('aria-current', 'page');
  await page.screenshot({path: testInfo.outputPath('settings-mobile.png')});
  await expect(page.getByRole('heading', { name: 'Privacy & data', level: 1 })).toBeVisible();
  await expect(page.getByText('Discovery is off. Existing connections see only your name.')).toBeVisible();
  await expect(page.getByText(/Turning off discovery hides your member card and photo/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('save keeps its label and size while muted, then confirms in the top banner', async ({ page }) => {
  await signIn(page);
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/profile/auth/name', async route => {
    await delay;
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Change display name' }).click();
  await page.getByLabel('Display name', { exact: true }).fill('Jamie Lee');
  const save = page.getByRole('button', { name: 'Save name' });
  const width = (await save.boundingBox())!.width;
  await save.click();
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute('aria-busy', 'true');
  expect((await save.boundingBox())!.width).toBe(width);
  expect(await save.evaluate(button => Number(getComputedStyle(button).opacity))).toBeLessThan(1);
  release();
  const banner = page.locator('.ws-banner').filter({ hasText: 'Name updated.' });
  await expect(banner).toBeVisible();
  expect((await banner.boundingBox())!.y).toBeLessThan(50);
});

test('notification centre shows a loading state and lets users undo before a clear is sent', async ({ page }) => {
  await signIn(page);
  let release!: () => void;
  const waiting = new Promise<void>(done => { release = done; });
  let deletes = 0;
  await page.route('**/api/v1/notifications?*', async route => {
    await waiting;
    await route.fulfill({ json: { items: [{ id: 'one', section: 'roadmap', title: 'Week ready', body: '', link: '/roadmap', action_label: null, read_at: null, created_at: new Date().toISOString() }], unread_count: 1 } });
  });
  await page.route('**/api/v1/notifications', route => {
    if (route.request().method() === 'DELETE') deletes++;
    return route.fulfill({ status: 204 });
  });
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Loading notifications' })).toBeVisible();
  release();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  await expect(panel.getByText('Week ready')).toBeVisible();
  await panel.getByRole('button', { name: 'Clear all notifications' }).click();
  await expect(panel.getByText('Week ready')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByText('Week ready')).toBeVisible();
  await panel.getByRole('button', { name: 'Close notifications' }).click();
  await expect(panel).toHaveCount(0);
  expect(deletes).toBe(0);
});
