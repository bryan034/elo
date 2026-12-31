import { expect, test, type Page } from '@playwright/test';
import { featureFlags } from '../../src/lib/feature-flags';
import { conference, listings, nativeEvent, workshop } from '../fixtures/external-events';

async function signIn(page: Page, missingCommunity = false) {
  const writes: unknown[] = [];
  const reads: string[] = [];
  const errors: string[] = [];
  let saved = false;
  const mode = process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' ? 'email' : 'local_test';
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-events', epoch: '1' }));
  });
  const responses: Record<string, unknown> = {
    '/api/v1/profile/auth/session': { id: 'fixture', name: 'Synthetic Member', account_type: 'free', provider: mode, email_verified: true },
    '/api/v1/profile/auth-config': { mode },
    '/api/v1/profile/school-categories': [],
    '/api/v1/profile': { version: 1, onboarding_complete: true, education: {} },
    '/api/v1/socials/profile': { id: 'member_fixture', name: 'Synthetic Member', headline: '', photo: null, experiences: [], discoverable: false, version: 0 },
    '/api/v1/jobs/applications': { items: [] },
    '/api/v1/notifications/unread-count': { unread_count: 0 },
  };
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path in responses) return route.fulfill({ json: responses[path] });
    if (path.startsWith('/api/v1/socials/events/')) {
      if (request.method() === 'GET') reads.push(path);
      else writes.push({ method: request.method(), path, body: request.postDataJSON() });
    }
    if (path === '/api/v1/socials/events/external') return route.fulfill({ json: listings(saved) });
    if (path === '/api/v1/socials/events/community' && !missingCommunity) return route.fulfill({ json: { items: [nativeEvent] } });
    if (path === '/api/v1/socials/events/external/' + workshop.id + '/saved' && request.method() === 'PUT') {
      saved = request.postDataJSON().saved;
      return route.fulfill({ json: { saved } });
    }
    return route.fulfill({ status: 404, json: { detail: 'No fixture for this route.' } });
  });
  return { writes, reads, errors };
}

const eventsNav = (page: Page) => page.getByRole('navigation', { name: 'Event pages' });
const filter = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });

if (featureFlags.eventDiscovery) {
  test('event discovery keeps external registration separate from saved and native attendance', async ({ page, context }, testInfo) => {
    const { writes, reads, errors } = await signIn(page);
    await context.route('https://register.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>External registration</h1>' }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/events');
    await expect(page.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(eventsNav(page).getByRole('link', { name: 'For you' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('article').first()).toContainText(workshop.title);
    await expect(page.getByText(workshop.match_reasons[0])).toBeVisible();
    if (featureFlags.eventHosting) {
      await expect(page.getByRole('link', { name: nativeEvent.title })).toHaveAttribute('href', '/events/community/' + nativeEvent.id);
      await expect(eventsNav(page).getByRole('link', { name: 'Going' })).toHaveAttribute('href', '/events/going');
      await expect(eventsNav(page).getByRole('link', { name: 'Hosting' })).toHaveAttribute('href', '/events/hosting');
    } else {
      expect(reads).not.toContain('/api/v1/socials/events/community');
    }
    const open = page.getByRole('button', { name: workshop.title, exact: true });
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(open).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText(workshop.description)).toBeVisible();
    await expect(page.getByRole('link', { name: /Official event page/ })).toHaveAttribute('href', workshop.official_url);
    await expect(page.getByRole('link', { name: /CommunityGoWhere/ })).toHaveAttribute('href', workshop.sources[0].url);
    await page.screenshot({ path: testInfo.outputPath('events-desktop.png') });
    const popup = context.waitForEvent('page');
    await page.getByRole('link', { name: /Register on register.example.test/ }).click();
    const outside = await popup;
    await expect(outside.getByRole('heading', { name: 'External registration' })).toBeVisible();
    await outside.close();
    expect(writes).toEqual([]);
    const bookmark = page.getByRole('button', { name: 'Save event, ' + workshop.title });
    await bookmark.click();
    await expect(page.getByRole('button', { name: /Remove from saved events/ })).toHaveAttribute('aria-pressed', 'true');
    await eventsNav(page).getByRole('link', { name: 'Saved' }).click();
    await expect(page).toHaveURL(/\/events\/saved$/);
    await expect(page.getByRole('article')).toHaveCount(1);
    await page.getByRole('button', { name: /Remove from saved events/ }).click();
    await expect(page.getByText('No saved events yet')).toBeVisible();
    await page.reload();
    await expect(page.getByText('No saved events yet')).toBeVisible();
    expect(writes).toEqual([true, false].map(saved => ({
      method: 'PUT', path: '/api/v1/socials/events/external/' + workshop.id + '/saved', body: { saved },
    })));
    expect(errors).toEqual([]);
  });

  test('phone navigation, Singapore dates and filters still work with no community endpoint', async ({ page }, testInfo) => {
    const { errors } = await signIn(page, true);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/events');
    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('link', { name: 'Events', exact: true }).click();
    await eventsNav(page).getByRole('link', { name: 'Explore' }).click();
    await expect(page.getByRole('article').first()).toContainText(conference.title);
    if (featureFlags.eventHosting) await expect(page.getByText('Community events couldn’t load.')).toBeVisible();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByLabel('From', { exact: true }).fill('2037-04-03');
    await page.getByLabel('To', { exact: true }).fill('2037-04-03');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article')).toContainText('3 Apr 2037');
    await filter(page, 'Industry').selectOption('Technology');
    await filter(page, 'Category').selectOption('Workshop');
    await filter(page, 'Format').selectOption('online');
    await filter(page, 'Price').selectOption('free');
    await page.getByRole('searchbox', { name: 'Search events' }).fill('Python');
    await expect(page.getByRole('article')).toContainText(workshop.title);
    await page.screenshot({ path: testInfo.outputPath('events-phone.png') });
    await filter(page, 'Price').selectOption('paid');
    await expect(page.getByText('No events match your search')).toBeVisible();
    await page.getByRole('button', { name: 'Clear search and filters' }).click();
    await expect(page.getByRole('article')).toHaveCount(2);
    await filter(page, 'Format').selectOption('in_person');
    await filter(page, 'Price').selectOption('paid');
    await expect(page.getByRole('article')).toContainText(conference.title);
    await page.getByRole('button', { name: conference.title, exact: true }).click();
    await expect(page.getByText(conference.description)).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  });
} else {
  test('disabled discovery never sends an external events request', async ({ page }) => {
    const { reads, writes } = await signIn(page);
    await page.goto('/events/explore');
    await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
    expect(reads).not.toContain('/api/v1/socials/events/external');
    expect(writes).toEqual([]);
  });
}
