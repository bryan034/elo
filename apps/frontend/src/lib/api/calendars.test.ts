import { afterEach, expect, it, vi } from 'vitest';
import { CalendarError, claimCalendarExport, connectCalendar, loadCalendars, startGoogleCalendar, syncCalendars } from './calendars';

const state = { available: ['google', 'apple'], connections: [], busy: [{ start: '2026-12-14T10:00:00+08:00', end: '2026-12-14T11:00:00+08:00' }], workspace_version: 3 };
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
afterEach(() => vi.unstubAllGlobals());

it('reads the connection state with the public session marker and no bearer', async () => {
 const fetcher = reply(state);
 vi.stubGlobal('fetch', fetcher);
 await expect(loadCalendars('marker')).resolves.toEqual(state);
 const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
 const headers = new Headers(init.headers);
 expect(url).toBe('/api/v1/roadmaps/calendars');
 expect(init.method).toBe('GET');
 expect(headers.get('X-Elo-Session')).toBe('marker');
 expect(headers.has('Authorization')).toBe(false);
});

it('posts an empty object to sync and the chosen calendars to connect', async () => {
 const fetcher = reply(state);
 vi.stubGlobal('fetch', fetcher);
 await syncCalendars('marker');
 await connectCalendar('marker', { ticket: 't', selected: ['a'], destination: null });
 const calls = fetcher.mock.calls as unknown as [string, RequestInit][];
 expect(calls[0][0]).toBe('/api/v1/roadmaps/calendars/sync');
 expect(calls[0][1].body).toBe('{}');
 expect(calls[1][0]).toBe('/api/v1/roadmaps/calendars/connect');
 expect(JSON.parse(String(calls[1][1].body))).toEqual({ ticket: 't', selected: ['a'], destination: null });
});

it('raises the server detail and code, and signals an expired session on 401', async () => {
 const expired = vi.fn();
 window.addEventListener('elo:expired', expired);
 vi.stubGlobal('fetch', reply({ detail: 'Sign in again.', code: 'session_expired' }, 401));
 await expect(loadCalendars('marker')).rejects.toMatchObject({ message: 'Sign in again.', status: 401, code: 'session_expired' });
 expect(expired).toHaveBeenCalledOnce();
 window.removeEventListener('elo:expired', expired);
});

it('rejects a malformed state and an authorisation link that is not Google’s', async () => {
 vi.stubGlobal('fetch', reply({ ...state, busy: [{ start: 'soon', end: 'later' }] }));
 await expect(loadCalendars('marker')).rejects.toBeInstanceOf(CalendarError);
 vi.stubGlobal('fetch', reply({ url: 'https://accounts.google.com.evil.example/auth', state: 's' }));
 await expect(startGoogleCalendar('marker', false)).rejects.toMatchObject({ code: 'invalid_response' });
 vi.stubGlobal('fetch', reply({ url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1', state: 's' }));
 await expect(startGoogleCalendar('marker', true)).resolves.toMatchObject({ state: 's' });
});

it('keeps only the requested ids from an export claim', async () => {
 vi.stubGlobal('fetch', reply({ ids: ['a', 'zzz'] }));
 await expect(claimCalendarExport('marker', ['a', 'b'])).resolves.toEqual(['a']);
});
