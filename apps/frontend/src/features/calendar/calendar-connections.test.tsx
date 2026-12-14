import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CalendarConnections } from './calendar-connections';
import { ProfileProvider } from '@/features/profile/profile-provider';

type Call = { path: string; method: string; body: any };
const idle = { available: ['google', 'apple'], connections: [], busy: [], workspace_version: 1 };
const linked = (extra = {}) => ({ ...idle, connections: [{ provider: 'google', calendars: [{ id: 'w', name: 'Work' }, { id: 'f', name: 'Family' }], destination: 'elo', synced_at: '2026-12-14T02:00:00Z', error: null, ...extra }] });
const calendars = [{ id: 'a', name: 'Work', writable: true, selected: false, destination: false }, { id: 'b', name: 'Birthdays', writable: false, selected: false, destination: false }, { id: 'c', name: 'elo study', writable: true, selected: false, destination: false }];
const apple = (...names: string[]) => linked({ provider: 'apple', destination: null, calendars: names.map((name, index) => ({ id: `feed-${index}`, name })) });
let calls: Call[];

function serve(routes: Record<string, (body: any) => unknown>) {
 calls = [];
 vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/auth/session')) return new Response(JSON.stringify({ id: 'synthetic', name: 'Synthetic Person', provider: 'local_test', onboarding_complete: true }));
  if (url.endsWith('/auth-config')) return new Response(JSON.stringify({ mode: 'local_test' }));
  if (url.endsWith('/school-categories')) return new Response('[]');
  if (!url.includes('/roadmaps/calendars')) return new Response(JSON.stringify({ version: 1 }));
  const path = url.replace('/api/v1/roadmaps/calendars', '') || '/';
  const call = { path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
  calls.push(call);
  const reply = routes[`${call.method} ${path}`]?.(call.body);
  return new Response(JSON.stringify(reply ?? { detail: 'Not found', code: 'not_found' }), { status: reply ? 200 : 404 });
 }));
}
const mount = () => render(<ProfileProvider><CalendarConnections /></ProfileProvider>);
const posts = (path: string) => calls.filter(call => call.method === 'POST' && call.path === path);

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test.each([['google', 'apple'], ['apple']])('greys out Google as coming soon when flagged (available: %s)', async (...available) => {
 vi.stubEnv('NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON', 'true');
 serve({ 'GET /': () => ({ ...idle, available }) });
 mount();
 expect(await screen.findByRole('heading', { name: 'Google Calendar (coming soon)' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeDisabled();
 expect(screen.getByRole('button', { name: 'Connect Apple iCloud Calendar' })).toBeEnabled();
});

test('explains what elo reads and offers both providers before anything is connected', async () => {
 serve({ 'GET /': () => idle });
 mount();
 expect(await screen.findByRole('button', { name: 'Connect Google Calendar' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Connect Apple iCloud Calendar' })).toBeVisible();
 expect(screen.getByRole('region', { name: 'Your synced Calendars [Optional]' })).toBeVisible();
 expect(screen.getByRole('heading', { name: 'Your synced Calendars [Optional]' })).toBeVisible();
 expect(screen.getByText('Pip plans around the events in your synced calendars, never adding sessions that clash with them.')).toBeVisible();
});

test('Apple connects read-only from a public share link and never asks for a password', async () => {
 const feed = [{ id: 'feed', name: 'Family', writable: false, selected: false, destination: false }];
 serve({ 'GET /': () => idle, 'POST /discover': () => ({ ticket: 'ticket-1', calendars: feed }), 'POST /connect': () => ({ ...linked({ provider: 'apple', destination: null }), available: ['google', 'apple'] }) });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Apple iCloud Calendar' }));
 const form = screen.getByRole('form', { name: 'Connect Apple iCloud Calendar' });
 expect(within(form).queryByRole('radio')).not.toBeInTheDocument();
 expect(form.querySelector('input[type=password]')).toBeNull();
 expect(within(form).getByText(/Anyone with the link can view that calendar/)).toBeVisible();
 expect(within(form).getByRole('button', { name: 'Connect' })).toBeDisabled();
 fireEvent.change(within(form).getByLabelText('iCloud calendar link'), { target: { value: ' webcal://p42-caldav.icloud.com/published/2/synthetic ' } });
 fireEvent.click(within(form).getByRole('button', { name: 'Connect' }));
 expect(await screen.findByText('Apple iCloud Calendar connected.')).toBeVisible();
 expect(posts('/discover')[0].body).toEqual({ provider: 'apple', url: 'webcal://p42-caldav.icloud.com/published/2/synthetic' });
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-1', selected: ['feed'], destination: null });
});

test('a rejected Apple link keeps the form open with the reason', async () => {
 serve({ 'GET /': () => idle });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Apple iCloud Calendar' }));
 fireEvent.change(screen.getByLabelText('iCloud calendar link'), { target: { value: 'https://example.invalid/calendar' } });
 fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
 expect(await screen.findByRole('alert')).toBeVisible();
 expect(screen.getByLabelText('iCloud calendar link')).toHaveValue('https://example.invalid/calendar');
 expect(posts('/connect')).toHaveLength(0);
});

async function grantGoogle(edit: boolean) {
 const frame = document.body.appendChild(document.createElement('iframe'));
 const popup = frame.contentWindow!;
 vi.spyOn(window, 'open').mockReturnValue(popup);
 serve({ 'GET /': () => idle, 'POST /google': () => ({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x', state: 'state-1' }), 'POST /discover': () => ({ ticket: 'ticket-g', calendars }), 'POST /connect': () => linked() });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
 expect(screen.getByText(/never sees or stores your Google password/)).toBeVisible();
 expect(screen.getByRole('radio', { name: /Read only/ })).toBeChecked();
 if (edit) fireEvent.click(screen.getByRole('radio', { name: /Read and add study sessions/ }));
 fireEvent.click(screen.getByRole('button', { name: 'Continue to Google' }));
 await waitFor(() => expect(posts('/google')[0].body).toEqual({ edit }));
 const granted = { type: 'elo-calendar-oauth', code: 'auth-code', state: 'state-1', error: '' };
 await waitFor(() => {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data: granted, origin: window.location.origin, source: popup })); });
  expect(posts('/discover')).toHaveLength(1);
 });
 await screen.findByRole('group', { name: 'Calendars to check for busy time' });
 frame.remove();
}

test('Google edit access sends the chosen calendars and one writable destination', async () => {
 await grantGoogle(true);
 expect(screen.getByText(/create a new calendar in Google Calendar/)).toBeVisible();
 expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Work' }));
 fireEvent.click(screen.getByRole('checkbox', { name: 'Birthdays' }));
 const destination = screen.getByLabelText('Add elo sessions to');
 expect(within(destination).getAllByRole('option').map(option => option.textContent)).toEqual(['Don’t add sessions', 'Work']);
 fireEvent.change(destination, { target: { value: 'a' } });
 fireEvent.click(screen.getByRole('checkbox', { name: 'Work' }));
 expect(destination).toHaveValue('');
 fireEvent.click(screen.getByRole('checkbox', { name: 'Work' }));
 fireEvent.change(destination, { target: { value: 'a' } });
 fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
 expect(await screen.findByText('Google Calendar connected.')).toBeVisible();
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-g', selected: ['b', 'a'], destination: 'a' });
});

test('a read-only connection never sends a destination', async () => {
 await grantGoogle(false);
 expect(screen.queryByLabelText('Add elo sessions to')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Work' }));
 fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
 await waitFor(() => expect(posts('/connect')).toHaveLength(1));
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-g', selected: ['a'], destination: null });
});

test('Google opens its window in the click, and only trusts a same-origin message from that window with the right state', async () => {
 const frame = document.body.appendChild(document.createElement('iframe'));
 const popup = frame.contentWindow!;
 const open = vi.spyOn(window, 'open').mockReturnValue(popup);
 serve({ 'GET /': () => idle, 'POST /google': () => ({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x', state: 'state-1' }), 'POST /discover': () => ({ ticket: 'ticket-g', calendars }) });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Continue to Google' }));
 expect(open).toHaveBeenCalledTimes(1);
 expect(open.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(fetch).mock.invocationCallOrder.at(-1)!);
 expect(await screen.findByText(/Waiting for you to allow access/)).toBeVisible();
 await waitFor(() => expect(posts('/google')[0].body).toEqual({ edit: false }));

 const send = (init: MessageEventInit) => act(() => { window.dispatchEvent(new MessageEvent('message', init)); });
 const good = { type: 'elo-calendar-oauth', code: 'auth-code', state: 'state-1', error: '' };
 send({ data: good, origin: 'https://evil.example', source: popup });
 send({ data: good, origin: window.location.origin, source: window });
 send({ data: { ...good, state: 'other' }, origin: window.location.origin, source: popup });
 send({ data: { ...good, type: 'other' }, origin: window.location.origin, source: popup });
 expect(posts('/discover')).toHaveLength(0);

 send({ data: good, origin: window.location.origin, source: popup });
 await screen.findByRole('group', { name: 'Calendars to check for busy time' });
 expect(posts('/discover')[0].body).toEqual({ provider: 'google', code: 'auth-code', state: 'state-1' });
 frame.remove();
});

test('both providers stay listed while one is being connected', async () => {
 serve({ 'GET /': () => idle });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Connect Apple iCloud Calendar' }));
 expect(screen.getByRole('form', { name: 'Connect Apple iCloud Calendar' })).toBeVisible();
 expect(screen.queryByRole('form', { name: 'Connect Google Calendar' })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeEnabled();
});

test('a blocked Google window is explained and nothing is requested', async () => {
 vi.spyOn(window, 'open').mockReturnValue(null);
 serve({ 'GET /': () => idle });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Continue to Google' }));
 expect(await screen.findByRole('alert')).toHaveTextContent('Allow pop-ups for elo');
 expect(posts('/google')).toHaveLength(0);
});

test('lists each connected calendar with its destination and sync time, and refreshes on request', async () => {
 serve({ 'GET /': () => linked({ error: 'Google asked you to sign in again.' }), 'POST /sync': () => linked({ synced_at: '2026-12-14T03:00:00Z' }) });
 mount();
 expect(await screen.findByText('Busy time from 2 calendars')).toBeVisible();
 const rows = within(screen.getByRole('list', { name: 'Google Calendar calendars' })).getAllByRole('listitem');
 expect(rows.map(row => row.textContent)).toEqual(['WorkConnectedRemove', 'FamilyConnectedRemove']);
 expect(screen.getByText('Adding study sessions to elo')).toBeVisible();
 expect(screen.getByText(/^Last synced/)).toBeVisible();
 expect(screen.getByRole('alert')).toHaveTextContent('Google asked you to sign in again.');
 expect(screen.queryByRole('button', { name: 'Connect Google Calendar' })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Refresh Google Calendar' }));
 expect(await screen.findByText('Calendars refreshed.')).toBeVisible();
 expect(posts('/sync')[0].body).toEqual({});
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('removing a calendar calls the API, and removing the last one offers to connect again', async () => {
 let left = ['Home', 'Gym'];
 serve({ 'GET /': () => apple(...left), 'POST /remove': () => { left = left.slice(1); return left.length ? apple(...left) : idle; } });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Remove Home' }));
 expect(await screen.findByText('Home removed.')).toBeVisible();
 expect(posts('/remove')[0].body).toEqual({ provider: 'apple', calendar: 'feed-0' });
 expect(screen.queryByRole('button', { name: 'Remove Home' })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: '+ Add another calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Remove Gym' }));
 expect(await screen.findByRole('button', { name: 'Connect Apple iCloud Calendar' })).toBeVisible();
 expect(screen.queryByLabelText('iCloud calendar link')).not.toBeInTheDocument();
});

test('a failed removal keeps the calendar and says so', async () => {
 serve({ 'GET /': () => apple('Home') });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Remove Home' }));
 expect(await screen.findByRole('alert')).toBeVisible();
 expect(screen.getByRole('button', { name: 'Remove Home' })).toBeEnabled();
});

test('a connected Apple calendar is read only and can have another one added from a share link', async () => {
 const feed = [{ id: 'feed', name: 'Gym', writable: false, selected: false, destination: false }];
 serve({ 'GET /': () => apple('Home'), 'POST /discover': () => ({ ticket: 'ticket-2', calendars: feed }), 'POST /connect': () => apple('Home', 'Gym') });
 mount();
 expect(await screen.findByText('Busy time from 1 calendar · read only')).toBeVisible();
 expect(screen.queryByText('Not adding study sessions')).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Choose calendars' })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: '+ Add another calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
 fireEvent.click(screen.getByRole('button', { name: '+ Add another calendar' }));
 const form = screen.getByRole('form', { name: 'Add another Apple iCloud Calendar' });
 expect(within(form).getByText('Share each calendar as Public in Apple Calendar. One link per calendar, no Apple password needed.')).toBeVisible();
 expect(within(form).getByRole('button', { name: 'Add' })).toBeDisabled();
 fireEvent.change(within(form).getByLabelText('iCloud calendar link'), { target: { value: 'webcal://p42-caldav.icloud.com/published/2/synthetic' } });
 fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
 expect(await screen.findByText('Calendar added.')).toBeVisible();
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-2', selected: ['feed'], destination: null });
 expect(screen.getByRole('button', { name: 'Remove Gym' })).toBeVisible();
 expect(screen.queryByRole('form')).not.toBeInTheDocument();
});

test('Google choose calendars prefills the saved selection and destination without new consent', async () => {
 const open = vi.spyOn(window, 'open');
 const found = [{ id: 'a', name: 'Work', writable: true, selected: true, destination: false }, { id: 'b', name: 'Birthdays', writable: false, selected: false, destination: false }, { id: 'c', name: 'elo', writable: true, selected: true, destination: true }];
 serve({ 'GET /': () => linked(), 'POST /choices': () => ({ ticket: 'ticket-c', calendars: found }), 'POST /connect': () => linked() });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Choose calendars' }));
 await screen.findByRole('form', { name: 'Choose Google Calendar calendars' });
 expect(posts('/choices').map(call => call.body)).toEqual([{ provider: 'google' }]);
 expect(screen.getByRole('checkbox', { name: 'Work' })).toBeChecked();
 expect(screen.getByRole('checkbox', { name: 'Birthdays' })).not.toBeChecked();
 expect(screen.getByLabelText('Add elo sessions to')).toHaveValue('c');
 expect(screen.getByRole('button', { name: 'Remove Work' })).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Birthdays' }));
 fireEvent.click(screen.getByRole('button', { name: 'Save' }));
 expect(await screen.findByText('Calendars updated.')).toBeVisible();
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-c', selected: ['a', 'c', 'b'], destination: 'c' });
 expect(open).not.toHaveBeenCalled();
});

test('a read-only Google connection chooses calendars without a destination, and a failed load can be retried', async () => {
 let ready = false;
 serve({ 'GET /': () => linked({ destination: null }), 'POST /choices': () => ready ? { ticket: 'ticket-c', calendars: [{ id: 'a', name: 'Work', writable: false, selected: true, destination: false }] } : undefined });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Choose calendars' }));
 expect(await screen.findByRole('alert')).toBeVisible();
 ready = true;
 fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
 expect(await screen.findByRole('checkbox', { name: 'Work' })).toBeChecked();
 expect(screen.queryByLabelText('Add elo sessions to')).not.toBeInTheDocument();
});

test('disconnecting asks first, then removes the connection once', async () => {
 serve({ 'GET /': () => linked(), 'POST /disconnect': () => idle });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Google Calendar' }));
 expect(posts('/disconnect')).toHaveLength(0);
 expect(screen.getByText(/stop reading your busy times/)).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Keep connected' }));
 expect(screen.getByRole('button', { name: 'Disconnect Google Calendar' })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Disconnect Google Calendar' }));
 const confirm = within(screen.getByRole('group', { name: 'Disconnect Google Calendar' })).getByRole('button', { name: 'Disconnect' });
 fireEvent.click(confirm);
 fireEvent.click(confirm);
 expect(await screen.findByText('Google Calendar disconnected.')).toBeVisible();
 expect(posts('/disconnect')).toHaveLength(1);
 expect(posts('/disconnect')[0].body).toEqual({ provider: 'google' });
 expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeVisible();
});

test('a failed load says so and can be retried', async () => {
 let ready = false;
 serve({ 'GET /': () => ready ? idle : undefined });
 mount();
 expect(await screen.findByRole('alert')).toBeVisible();
 ready = true;
 fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
 expect(await screen.findByRole('button', { name: 'Connect Google Calendar' })).toBeVisible();
});
