import { expect, test, type Page, type Route } from '@playwright/test';
import type { CommunityEvent, EventChange, EventSave } from '../../src/lib/api/community-events';
import { featureFlags } from '../../src/lib/feature-flags';
import { workspace } from '../fixtures/roadmap-workspace';
import { LEGAL_VERSIONS } from '../../src/features/legal/documents';
import { acceptLegalDocuments, fillCurrentEmployment, TEST_PASSWORD } from '../integration/account-helpers';

const api = '/api/v1/socials/events/community';
const id = '59c4887b-8535-4fa8-a3a7-1915d3e184c3';
const detail = '/events/community/' + id;
const meeting = 'https://meet.example.test/room?pin=synthetic-only';
const title = 'Portfolio review workshop';
type Actor = 'host' | 'member';

function fixture() {
  let event: CommunityEvent | null = null;
  let registered = false;
  const requests: string[] = [];
  const actions = new Set<string>();
  const view = (actor: Actor, summary = false) => {
    const viewer = actor === 'host' ? 'organiser' : registered ? 'attendee' : 'visitor';
    const seats = event!.capacity === null ? null : event!.capacity - Number(registered);
    return {
      ...event, viewer, remaining_seats: seats, registration_open: event!.status === 'published' && !!seats,
      meeting_url: summary || viewer === 'visitor' || event!.status === 'cancelled' ? null : event!.meeting_url,
    };
  };

  async function community(route: Route, actor: Actor, path: string) {
    const request = route.request();
    const host = actor === 'host';
    requests.push(request.method() + ' ' + path);
    expect(request.headers()['x-elo-session']).toBe(actor + '-marker');
    const list = (items: unknown[]) => route.fulfill({ json: { items } });
    if (request.method() === 'GET') {
      if (path === '/hosting') return list(host && event ? [view(actor, true)] : []);
      if (path === '/going') return list(!host && event && registered ? [view(actor, true)] : []);
      if (path === '/calendar') {
        if (!event || !(host || registered) || !['published', 'closed'].includes(event.status)) return list([]);
        return list([{ id, title: event.title, starts_at: event.starts_at, ends_at: event.ends_at, role: host ? 'organiser' : 'attendee' }]);
      }
      if (path === '/' + id + '/attendees') {
        expect(actor).toBe('host');
        return list(registered ? [{ name: 'Synthetic attendee', registered_at: new Date().toISOString() }] : []);
      }
      if (path === '/' + id && event && (host || event.status !== 'draft')) return route.fulfill({ json: view(actor) });
      return route.fulfill({ status: 404, json: { code: 'event_not_found', detail: 'Event not found.' } });
    }
    if (request.method() === 'DELETE') {
      expect(host).toBe(true);
      expect(path).toBe('/' + id);
      expect(event?.status).toBe('draft');
      expect(new URL(request.url()).searchParams.get('expected_version')).toBe(String(event?.version));
      event = null;
      return route.fulfill({ status: 204 });
    }
    const command: EventSave | EventChange = request.postDataJSON();
    expect(command.expected_version).toBe(event?.version ?? 0);
    expect(command.mutation_id).toBeTruthy();
    expect(actions.has(command.mutation_id)).toBe(false);
    actions.add(command.mutation_id);
    if ('details' in command) {
      expect(host).toBe(true);
      expect(request.method()).toBe(event ? 'PUT' : 'POST');
      expect(path).toBe(event ? '/' + id : '');
      event = {
        ...command.details, id, viewer: 'organiser', status: command.publish ? 'published' : 'draft',
        organiser_name: 'Synthetic organiser', started: false, registration_open: false,
        remaining_seats: null, version: command.expected_version + 1,
      };
    } else if (event) {
      expect(request.method()).toBe('POST');
      if (path === '/' + id + '/registration') {
        expect(actor).toBe('member');
        expect(command.action).toBe(registered ? 'withdraw' : 'register');
        registered = command.action === 'register';
      } else {
        expect(host).toBe(true);
        expect(path).toBe('/' + id + '/status');
        event.status = command.action === 'close' ? 'closed' : command.action === 'cancel' ? 'cancelled' : 'published';
      }
      event.version++;
    }
    return route.fulfill({ json: view(actor) });
  }

  async function signIn(page: Page, actor: Actor) {
    const mode = process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' ? 'email' : 'local_test';
    await page.addInitScript(marker => {
      localStorage.setItem('elo.access-epoch', '1');
      sessionStorage.setItem('elo.session', JSON.stringify({ marker, epoch: '1' }));
    }, actor + '-marker');
    await page.route('**/api/v1/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith(api)) return community(route, actor, path.slice(api.length));
      if (path === '/api/v1/profile/auth/session') return route.fulfill({ json: {
        id: actor, name: actor === 'host' ? 'Synthetic organiser' : 'Synthetic attendee',
        provider: mode, email_verified: true, account_type: actor === 'host' ? 'free' : 'premium',
      } });
      if (path === '/api/v1/profile/auth-config') return route.fulfill({ json: { mode } });
      if (path === '/api/v1/profile/school-categories') return route.fulfill({ json: [] });
      if (path === '/api/v1/profile') return route.fulfill({ json: { version: 1, onboarding_complete: true, education: {} } });
      if (path === '/api/v1/roadmaps/workspace') return route.fulfill({ json: workspace() });
      if (path === '/api/v1/roadmaps/calendars') return route.fulfill({ json: { available: [], connections: [], busy: [], workspace_version: 1 } });
      if (path === '/api/v1/career/goals/current') return route.fulfill({ json: { goal: null } });
      if (path === '/api/v1/notifications/unread-count') return route.fulfill({ json: { unread_count: 0 } });
      if (path === '/api/v1/jobs/applications') return route.fulfill({ json: { items: [] } });
      if (path === '/api/v1/socials/conversations') return route.fulfill({ json: [] });
      return route.fulfill({ status: 404, json: { detail: 'No fixture for this route.' } });
    });
  }
  return { signIn, requests };
}

async function guestAccount(page: Page, account: 'new' | 'existing' = 'existing') {
  let profile = { version: 1, onboarding_complete: account === 'existing', education: {} };
  const member = { id: 'guest', name: 'Synthetic guest', provider: 'email', email_verified: true, account_type: 'free' };
  const reads: string[] = [];
  let marker = '';
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/auth-config')) return route.fulfill({ json: { mode: 'email', ...LEGAL_VERSIONS } });
    if (path.endsWith('/school-categories')) return route.fulfill({ json: [] });
    if (path.endsWith('/auth/attempts')) return route.fulfill({ json: { nonce: 'synthetic' } });
    if (path.endsWith('/auth/complete')) {
      marker = request.postDataJSON().session_token;
      if (account === 'new') return route.fulfill({ json: {
        verification_required: true, challenge_id: 'guest', masked_email: 'g***@example.test',
        expires_at: new Date(Date.now() + 600000).toISOString(), resend_at: new Date(Date.now() + 60000).toISOString(),
      } });
      return route.fulfill({ json: member });
    }
    if (path.endsWith('/auth/verify-email')) {
      expect(request.postDataJSON().code).toBe('123456');
      return route.fulfill({ json: member });
    }
    if (path.endsWith('/auth/session')) return route.fulfill({ json: member });
    if (path.endsWith('/auth/logout') || path.endsWith('/attempts/cancel')) return route.fulfill({ json: { ok: true } });
    if (path.endsWith('/companies') || path.endsWith('/industries')) return route.fulfill({ json: [] });
    if (path === '/api/v1/profile' || path.endsWith('/onboarding/complete')) {
      if (request.method() !== 'GET') profile = {
        ...profile, ...request.postDataJSON(), version: profile.version + 1, onboarding_complete: path.endsWith('/onboarding/complete'),
      };
      return route.fulfill({ json: profile });
    }
    if (path.startsWith(api)) {
      reads.push(request.method() + ' ' + path);
      expect(request.headers()['x-elo-session']).toBe(marker);
      return route.fulfill({ json: {
        id, title, viewer: 'visitor', status: 'published', organiser_name: 'Synthetic organiser', version: 1,
        description: 'A chance to practise.', category: 'Workshop', industries: [], skills: [],
        starts_at: '2032-01-02T11:00:00+08:00', ends_at: '2032-01-02T12:00:00+08:00', started: false,
        registration_deadline: '2032-01-02T10:00:00+08:00', registration_open: true,
        format: 'online', meeting_url: null, venue: null, capacity: 1, remaining_seats: 1,
      } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return reads;
}

async function submitSignIn(page: Page, reads: string[]) {
  await expect(page.getByRole('heading', { name: 'Good to see you again.' })).toBeVisible();
  await page.getByLabel('Email address').fill('guest@example.test');
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  expect(reads).toEqual([]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function accept(page: Page, label: string) {
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

if (featureFlags.eventHosting) {
  if (!featureFlags.eventDiscovery) {
    test('hosting works without a discovery feed or links back to an unavailable view', async ({ page }) => {
      const { signIn } = fixture();
      await signIn(page, 'host');
      const external: string[] = [];
      page.on('request', request => {
        if (new URL(request.url()).pathname.startsWith('/api/v1/socials/events/external')) external.push(request.method());
      });
      await page.goto('/events');
      await expect(page).toHaveURL('/events/going');
      await expect(page.getByText('No registrations yet')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Browse events' })).toHaveCount(0);
      const nav = page.getByRole('navigation', { name: 'Event pages' });
      await expect(nav.getByRole('link')).toHaveCount(2);
      await nav.getByRole('link', { name: 'Hosting' }).click();
      await expect(page.getByRole('link', { name: 'Create event' })).toBeVisible();
      expect(external).toEqual([]);
    });
  }

  test('a Free organiser and a Premium attendee manage the same private event across desktop and mobile', async ({ page, browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, timezoneId: 'Asia/Singapore', viewport: { width: 390, height: 844 } });
    const member = await context.newPage();
    const errors: string[] = [];
    for (const client of [page, member]) client.on('pageerror', error => errors.push(error.message));
    try {
      const { signIn } = fixture();
      await signIn(page, 'host');
      await signIn(member, 'member');
      await page.goto('/events/hosting');
      await page.getByRole('link', { name: 'Create event', exact: true }).click();
      await page.getByLabel('Event title').fill(title);
      await page.getByRole('button', { name: 'Save draft' }).click();
      await expect(page).toHaveURL(detail);
      await expect(page.getByText('Only you can see this draft.')).toBeVisible();
      await page.getByRole('link', { name: 'Edit draft' }).click();
      await expect(page.getByLabel('Event title')).toHaveValue(title);
      await page.getByLabel('Description').fill('Review sample project summaries together.');
      await page.getByLabel('Category', { exact: true }).selectOption('Workshop');
      await page.getByLabel('Industries (optional)').fill('Design');
      await page.getByLabel('Skills (optional)').fill('Communication, Prototyping');
      const tomorrow = new Date(Date.now() + 32 * 3600_000).toISOString().slice(0, 10);
      await page.getByLabel('Start (SGT)').fill(tomorrow + 'T19:00');
      await page.getByLabel('End (SGT)').fill(tomorrow + 'T20:00');
      await page.getByLabel('Online', { exact: true }).check();
      await page.getByLabel('Private meeting link').fill(meeting);
      await page.getByLabel('Number of seats').fill('1');
      await page.getByLabel('Registration closes (SGT)').fill(tomorrow + 'T18:00');
      await page.getByRole('button', { name: 'Publish event' }).click();
      await expect(page.getByRole('alertdialog')).not.toContainText(meeting);
      await accept(page, 'Publish event');
      await expect(page.getByText('Registration open', { exact: true })).toBeVisible();
      await expect(page.getByText('No one has registered yet.')).toBeVisible();
      await fits(page);

      const attempts: string[] = [];
      member.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/auth/attempts')) attempts.push(request.method());
      });
      await member.goto('/login?event=' + id);
      await expect(member).toHaveURL(detail);
      await expect(member.getByRole('heading', { name: title })).toBeVisible();
      expect(attempts).toEqual([]);
      await member.goto(detail);
      await expect(member.getByRole('heading', { name: title })).toBeVisible();
      await expect(member.getByRole('link', { name: /Join online/ })).toHaveCount(0);
      await expect(member.getByRole('heading', { name: 'Attendees' })).toHaveCount(0);
      await fits(member);
      const register = member.getByRole('button', { name: 'Register for free' });
      await register.click();
      await member.keyboard.press('Escape');
      await expect(register).toBeFocused();
      await member.keyboard.press('Enter');
      await accept(member, 'Confirm registration');
      await expect(member.getByRole('link', { name: /Join online/ })).toHaveAttribute('href', meeting);
      await member.getByRole('button', { name: 'Withdraw registration' }).click();
      await accept(member, 'Withdraw registration');
      await expect(member.getByRole('link', { name: /Join online/ })).toHaveCount(0);
      await register.click();
      await accept(member, 'Confirm registration');
      await member.goto('/events/going');
      await expect(member.getByRole('link', { name: title, exact: true })).toHaveAttribute('href', detail);
      await member.goto('/calendar');
      await member.getByRole('button', { name: 'Day', exact: true }).click();
      await member.getByRole('button', { name: 'Next day', exact: true }).click();
      await expect(member.getByRole('link', { name: /Going, 19:00–20:00, Portfolio review workshop/ })).toHaveAttribute('href', detail);

      await page.goto(detail);
      await expect(page.getByText('Synthetic attendee', { exact: true })).toBeVisible();
      await expect(page.getByText('1 of 1 registered')).toBeVisible();
      await page.getByRole('button', { name: 'Close registration' }).click();
      await accept(page, 'Close registration');
      await expect(page.getByText('Registration closed', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Cancel event' }).click();
      await accept(page, 'Cancel event');
      await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
      await member.goto(detail);
      await expect(member.getByText('The organiser cancelled this event.')).toBeVisible();
      await expect(member.getByRole('link', { name: /Join online/ })).toHaveCount(0);
      await expect(member.getByRole('button', { name: 'Register for free' })).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('a lost reply cannot turn an edited draft into a second event and the host can copy changes by keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const { signIn } = fixture();
    await signIn(page, 'host');
    const writes: EventSave[] = [];
    await page.route('**' + api, route => {
      const body = route.request().postDataJSON() as EventSave;
      writes.push(body);
      if (writes.length === 1) return route.abort('failed');
      return route.fulfill({ status: 409, json: { code: 'mutation_reused', detail: 'The first request was saved.' } });
    });
    await page.goto('/events/hosting/new');
    await page.getByLabel('Event title').fill(title);
    const save = page.getByRole('button', { name: 'Save draft' });
    await save.click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText(/connection/);
    await page.getByLabel('Description').fill('Bring a prototype.');
    await save.click();
    const hosting = page.getByRole('link', { name: 'Open Hosting' });
    await expect(hosting).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1].mutation_id).toBe(writes[0].mutation_id);
    await hosting.focus();
    await page.keyboard.press('Tab');
    const details = page.getByRole('textbox', { name: 'Your unsaved details' });
    await expect(details).toBeFocused();
    expect(await details.evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd)))
      .toBe(title + '\nBring a prototype.');
    await expect(save).toBeDisabled();
    await fits(page);
  });

  test('a phone organiser must confirm before discarding an unpublished draft', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { signIn, requests } = fixture();
    await signIn(page, 'host');
    await page.goto('/events/hosting/new');
    await page.getByLabel('Event title').fill(title);
    await page.getByRole('button', { name: 'Save draft' }).click();
    const discard = page.getByRole('button', { name: 'Discard draft' });
    await discard.click();
    await accept(page, 'Keep draft');
    expect(requests.some(call => call.startsWith('DELETE'))).toBe(false);
    await discard.click();
    await accept(page, 'Discard draft');
    await expect(page).toHaveURL('/events/hosting');
    await expect(page.getByText('Host your first event')).toBeVisible();
    expect(requests.filter(call => call.startsWith('DELETE'))).toEqual(['DELETE /' + id]);
  });

  test('a phone organiser can recover from validation errors and publish an in-person event', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const { signIn, requests } = fixture();
    await signIn(page, 'host');
    await page.goto('/events/hosting/new');
    await page.getByRole('button', { name: 'Publish event' }).click();
    await expect(page.getByLabel('Event title')).toBeFocused();
    expect(requests).toEqual([]);
    await page.getByLabel('Event title').fill('Internship preparation');
    await page.getByLabel('Description').fill('Practise questions in pairs.');
    await page.getByLabel('Category', { exact: true }).selectOption('Mock interview');
    const day = new Date(Date.now() + 48 * 3600_000).toISOString().slice(0, 10);
    await page.getByLabel('Start (SGT)').fill(day + 'T09:00');
    await page.getByLabel('End (SGT)').fill(day + 'T11:00');
    await page.getByLabel('Registration closes (SGT)').fill(day + 'T08:00');
    await page.getByLabel('Venue').fill('Example Campus, Room 3');
    await page.getByLabel('Number of seats').fill('24');
    await fits(page);
    await page.getByRole('button', { name: 'Publish event' }).click();
    await accept(page, 'Publish event');
    await expect(page.getByText('Example Campus, Room 3')).toBeVisible();
    await expect(page.getByText('0 of 24 registered')).toBeVisible();
    await fits(page);
  });

  test('a new guest keeps an invitation through verification, onboarding, the first tour and reloads', async ({ page }) => {
    const reads = await guestAccount(page, 'new');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(detail);
    await page.getByRole('main').getByRole('link', { name: 'Create account' }).click();
    await expect(page).toHaveURL('/register?event=' + id);
    await page.getByLabel('Email address').fill('guest@example.test');
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByLabel('Confirm password', { exact: true }).fill(TEST_PASSWORD);
    await acceptLegalDocuments(page);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await page.getByLabel('Verification code').fill('123456');
    await page.getByRole('button', { name: 'Verify email' }).click();
    await expect(page).toHaveURL('/onboarding?event=' + id);
    await page.reload();
    await page.getByRole('button', { name: 'Employed', exact: true }).click();
    await fillCurrentEmployment(page);
    await page.getByRole('button', { name: 'No applicable previous education' }).click();
    await page.getByRole('button', { name: 'Enter elo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Skip tour' })).toBeVisible();
    await page.reload();
    const skip = page.getByRole('button', { name: 'Skip tour' });
    await expect(skip).toBeVisible();
    expect(reads).toEqual([]);
    await skip.click();
    await expect(page).toHaveURL(detail);
    await expect(page.getByRole('button', { name: 'Register for free' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Join online/ })).toHaveCount(0);
    expect(reads).toEqual(['GET ' + api + '/' + id]);
  });

  test('a shared link returns to the event after signing in without registering or reading details early', async ({ page }) => {
    const reads = await guestAccount(page);
    await page.goto(detail);
    await expect(page).toHaveURL('/login?event=' + id);
    await expect(page.getByRole('main').getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register?event=' + id);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await page.getByRole('link', { name: 'Back to sign in' }).click();
    await expect(page).toHaveURL('/login?event=' + id);
    await submitSignIn(page, reads);
    await expect(page).toHaveURL(detail);
    await expect(page.getByRole('button', { name: 'Register for free' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Join online/ })).toHaveCount(0);
    expect(reads).toEqual(['GET ' + api + '/' + id]);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/');
  });
} else {
  test('disabled hosting makes no community Calendar request and exposes no creation form', async ({ page }) => {
    const { signIn, requests } = fixture();
    await signIn(page, 'host');
    await page.goto('/calendar');
    await expect(page.getByRole('button', { name: 'Day', exact: true })).toBeVisible();
    await page.goto('/events/hosting/new');
    await expect(page.getByLabel('Event title')).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test('a disabled invitation is ignored on login, password recovery and account creation', async ({ page }) => {
    const reads = await guestAccount(page);
    await page.goto('/login?event=' + id);
    await expect(page.getByRole('main').getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
    await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    await expect(page.getByText(/view the shared event/)).toHaveCount(0);
    await submitSignIn(page, reads);
    await expect(page).toHaveURL('/dashboard');
    expect(reads).toEqual([]);
  });
}
