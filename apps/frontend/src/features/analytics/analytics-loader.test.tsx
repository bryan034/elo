import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsLoader } from './analytics-loader';
import { announceAnalyticsChoice } from './choice';
import type { Payload } from './sanitize';

const state = vi.hoisted(() => ({ token: 'token' as string | undefined, pathname: '/dashboard', settings: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: state.token, account: { name: 'Sam Tan' } }) }));
vi.mock('@/lib/api/privacy', () => ({ privacySettings: state.settings }));

const sent: Payload[] = [];
const script = () => document.querySelector<HTMLScriptElement>('script[src="/analytics/script.js"]');
const choose = (enabled: boolean) => state.settings.mockResolvedValue({ analytics_enabled: enabled, analytics_chosen: true });

function send(payload: Payload) {
 const clean = window.eloAnalyticsBeforeSend!('event', payload);
 if (clean) sent.push(clean);
}

function loadScript() {
 window.umami = { track: (first: string | ((payload: Payload) => Payload), data?: Payload) => {
  const payload = { website: 'site', url: window.location.href };
  send(typeof first === 'function' ? first(payload) : { ...payload, name: first, data });
 } };
 fireEvent.load(script()!);
}

async function start() {
 const view = render(<><AnalyticsLoader/><button>Open profile for Sam Tan</button></>);
 await waitFor(() => expect(script()).not.toBeNull());
 act(loadScript);
 return view;
}

beforeEach(() => {
 window.history.pushState(null, '', '/dashboard');
 state.token = 'token';
 state.pathname = '/dashboard';
 state.settings.mockReset();
 choose(true);
 vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', 'site');
});

afterEach(() => {
 script()?.remove();
 delete window.umami;
 sent.length = 0;
 vi.unstubAllEnvs();
 vi.restoreAllMocks();
});

describe('analytics loader', () => {
 it.each([
  ['there is no website id', () => vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', '')],
  ['the person is signed out', () => { state.token = undefined; }],
  ['analytics is off', () => choose(false)],
  ['the choice cannot be loaded', () => state.settings.mockRejectedValue(new Error('offline'))],
 ])('loads nothing when %s', async (_case, arrange) => {
  arrange();
  render(<AnalyticsLoader/>);
  await act(async () => {});
  expect(script()).toBeNull();
 });

 it('injects the tracker once with the privacy settings and sends the page view', async () => {
  const view = await start();
  view.rerender(<><AnalyticsLoader/><button>Open profile for Sam Tan</button></>);
  expect(document.querySelectorAll('script[src="/analytics/script.js"]')).toHaveLength(1);
  expect(Object.fromEntries(Array.from(script()!.attributes, ({ name, value }) => [name, value]))).toMatchObject({
   'data-website-id': 'site', 'data-host-url': '/analytics', 'data-auto-pageview': 'false', 'data-performance': 'true',
   'data-errors': 'true', 'data-exclude-search': 'true', 'data-exclude-hash': 'true', 'data-before-send': 'eloAnalyticsBeforeSend',
  });
  expect(sent).toEqual([{ website: 'site', url: '/dashboard' }]);
 });

 it('sends route changes, time on page and clicks without the account name', async () => {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const view = await start();
  fireEvent.click(view.getByRole('button'));
  clock = 3000;
  state.pathname = '/cv/0123456789abcdef01234567';
  view.rerender(<><AnalyticsLoader/><button>Open profile for Sam Tan</button></>);
  expect(sent.slice(1)).toEqual([
   expect.objectContaining({ name: 'Open profile for [name]', data: { label: 'Open profile for [name]', path: '/dashboard' } }),
   expect.objectContaining({ url: '/dashboard', name: 'page-time', data: { path: '/dashboard', seconds: 3 } }),
   expect.objectContaining({ url: '/cv/:id' }),
  ]);
 });

 it('sends nothing after analytics is turned off and resumes when turned on', async () => {
  const view = await start();
  sent.length = 0;
  act(() => announceAnalyticsChoice(false));
  fireEvent.click(view.getByRole('button'));
  fireEvent(window, new Event('pagehide'));
  send({ url: '/dashboard', name: 'late' });
  expect(sent).toEqual([]);
  act(() => announceAnalyticsChoice(true));
  expect(sent).toEqual([{ website: 'site', url: '/dashboard' }]);
  expect(document.querySelectorAll('script[src="/analytics/script.js"]')).toHaveLength(1);
 });

 it('lets a newer choice win over the one still loading', async () => {
  let resolve!: (value: unknown) => void;
  state.settings.mockReturnValue(new Promise(done => { resolve = done; }));
  render(<AnalyticsLoader/>);
  act(() => announceAnalyticsChoice(false));
  await act(async () => resolve({ analytics_enabled: true, analytics_chosen: false }));
  expect(script()).toBeNull();
 });

 it('sends nothing once the workspace is left', async () => {
  const view = await start();
  view.unmount();
  sent.length = 0;
  send({ url: '/dashboard' });
  expect(sent).toEqual([]);
 });
});
