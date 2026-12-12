import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CalendarConnections } from './calendar-connections';
import { ProfileProvider } from '@/features/profile/profile-provider';

type Call = { path: string; method: string; body: any };
const idle = { available: ['google', 'apple'], connections: [], busy: [], workspace_version: 1 };
const linked = (extra = {}) => ({ ...idle, connections: [{ provider: 'google', names: ['Work', 'Family'], destination: 'elo', synced_at: '2026-12-14T02:00:00Z', error: null, ...extra }] });
const calendars = [{ id: 'a', name: 'Work', writable: true }, { id: 'b', name: 'Birthdays', writable: false }, { id: 'c', name: 'elo study', writable: true }];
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
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('explains what elo reads and offers both providers before anything is connected', async () => {
 serve({ 'GET /': () => idle });
 mount();
 expect(await screen.findByRole('button', { name: 'Connect Google Calendar' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Connect Apple iCloud Calendar' })).toBeVisible();
 expect(screen.getByText(/appear in elo only as “Busy”/)).toBeVisible();
});

test('Apple connection explains view versus edit, then sends the chosen calendars and destination', async () => {
 serve({ 'GET /': () => idle, 'POST /discover': () => ({ ticket: 'ticket-1', calendars }), 'POST /connect': () => ({ ...linked({ provider: 'apple' }), available: ['google', 'apple'] }) });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Apple iCloud Calendar' }));
 expect(screen.getByText(/never the event titles or details/)).toBeVisible();
 expect(screen.getByText(/elo doesn’t edit any other event/)).toBeVisible();
 expect(screen.getByRole('radio', { name: /View busy times/ })).toBeChecked();
 fireEvent.click(screen.getByRole('radio', { name: /View and add study sessions/ }));
 fireEvent.change(screen.getByLabelText('Apple ID email'), { target: { value: 'person@example.com' } });
 fireEvent.change(screen.getByLabelText('App-specific password'), { target: { value: 'abcd-efgh-ijkl-mnop' } });
 fireEvent.click(screen.getByRole('button', { name: 'Find my calendars' }));
 await screen.findByRole('group', { name: 'Calendars to check for busy time' });
 expect(posts('/discover')[0].body).toEqual({ provider: 'apple', email: 'person@example.com', password: 'abcd-efgh-ijkl-mnop', edit: true });
 expect(screen.getByText(/create a new calendar in Apple iCloud Calendar first/)).toBeVisible();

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
 expect(await screen.findByText('Apple iCloud Calendar connected.')).toBeVisible();
 expect(posts('/connect')[0].body).toEqual({ ticket: 'ticket-1', selected: ['b', 'a'], destination: 'a' });
});

test('a view-only connection never sends a destination', async () => {
 serve({ 'GET /': () => idle, 'POST /discover': () => ({ ticket: 't', calendars }), 'POST /connect': () => linked() });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Apple iCloud Calendar' }));
 fireEvent.change(screen.getByLabelText('Apple ID email'), { target: { value: 'person@example.com' } });
 fireEvent.change(screen.getByLabelText('App-specific password'), { target: { value: 'abcd-efgh-ijkl-mnop' } });
 fireEvent.click(screen.getByRole('button', { name: 'Find my calendars' }));
 await screen.findByRole('group', { name: 'Calendars to check for busy time' });
 expect(screen.queryByLabelText('Add elo sessions to')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Work' }));
 fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
 await waitFor(() => expect(posts('/connect')).toHaveLength(1));
 expect(posts('/connect')[0].body).toEqual({ ticket: 't', selected: ['a'], destination: null });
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

test('a blocked Google window is explained and nothing is requested', async () => {
 vi.spyOn(window, 'open').mockReturnValue(null);
 serve({ 'GET /': () => idle });
 mount();
 fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
 fireEvent.click(screen.getByRole('button', { name: 'Continue to Google' }));
 expect(await screen.findByRole('alert')).toHaveTextContent('Allow pop-ups for elo');
 expect(posts('/google')).toHaveLength(0);
});

test('shows each connection with its calendars, destination and sync time, and refreshes on request', async () => {
 serve({ 'GET /': () => linked({ error: 'Google asked you to sign in again.' }), 'POST /sync': () => linked({ synced_at: '2026-12-14T03:00:00Z' }) });
 mount();
 expect(await screen.findByText(/Checking 2 calendars for busy time: Work, Family/)).toBeVisible();
 expect(screen.getByText('Adding study sessions to elo')).toBeVisible();
 expect(screen.getByRole('alert')).toHaveTextContent('Google asked you to sign in again.');
 expect(screen.queryByRole('button', { name: 'Connect Google Calendar' })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Refresh Google Calendar' }));
 expect(await screen.findByText('Calendars refreshed.')).toBeVisible();
 expect(posts('/sync')[0].body).toEqual({});
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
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
