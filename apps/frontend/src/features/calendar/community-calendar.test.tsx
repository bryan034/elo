import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planner, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';
import type { CalendarEvent } from '@/lib/api/community-events';
import { CalendarPreview } from './calendar-preview';
import { eventBlocks, useCommunityCalendar } from './community-calendar';

const flags = vi.hoisted(() => ({ eventHosting: true, jobs: false }));
vi.mock('@/lib/feature-flags', () => ({ featureFlags: flags }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'member', account: { id: 'member', account_type: 'free' } }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/api/workspace-summary', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/workspace-summary')>(),
  loadGoal: async () => ({ goal: null }),
  loadRoadmap: async () => workspace({ planner: planner({ active: roadmap() }) }),
}));
vi.mock('./use-busy-times', () => ({ useBusyTimes: () => ({ busy: [], failed: false }) }));

const hosted: CalendarEvent = {
  id: '9193dfe8-410e-4122-82ae-ef0554d1b0cd', title: 'Interview workshop', role: 'organiser',
  starts_at: '2030-01-09T11:15:00Z', ends_at: '2030-01-09T12:15:00Z',
};
const going: CalendarEvent = {
  id: '6b66a78c-b336-4bdc-b644-65fdd58b7fb6', title: 'Study group', role: 'attendee',
  starts_at: '2030-01-09T15:30:00Z', ends_at: '2030-01-09T16:30:00Z',
};
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const response = (items: CalendarEvent[]) => new Response(JSON.stringify({ items }));
const endpoint = '/api/v1/socials/events/community/calendar';

beforeEach(() => {
  flags.eventHosting = true;
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

it('splits overnight attendance at the calendar timezone boundary without making a study session', () => {
  const spans = eventBlocks([going], 'Asia/Singapore');
  expect(spans).toEqual([
    { date: '2030-01-09', id: going.id, title: going.title, role: going.role, start_time: '23:30', duration_minutes: 30 },
    { date: '2030-01-10', id: going.id, title: going.title, role: going.role, start_time: '00:00', duration_minutes: 30 },
  ]);
  expect(eventBlocks([going], 'UTC')).toMatchObject([{ date: '2030-01-09', start_time: '15:30', duration_minutes: 60 }]);
});

it('suppresses Calendar requests and refreshes when disabled, including after visibility changes', async () => {
  flags.eventHosting = false;
  vi.useFakeTimers();
  const { result } = renderHook(() => useCommunityCalendar('member', 'Asia/Singapore'));
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(result.current.blocks).toEqual([]);
  expect(result.current.failed).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('does not carry private dates into another account and drops them when cancelled', async () => {
  fetchMock.mockResolvedValueOnce(response([hosted])).mockResolvedValueOnce(response([going])).mockResolvedValueOnce(response([]));
  const { result, rerender } = renderHook(token => useCommunityCalendar(token, 'Asia/Singapore'), { initialProps: 'one' });
  await waitFor(() => expect(result.current.blocks[0]?.title).toBe(hosted.title));
  rerender('two');
  expect(result.current.blocks).toEqual([]);
  await waitFor(() => expect(result.current.blocks[0]?.title).toBe(going.title));
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitFor(() => expect(result.current.blocks).toEqual([]));
  expect(fetchMock.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get('x-elo-session')])).toEqual([
    [endpoint, 'one'], [endpoint, 'two'], [endpoint, 'two'],
  ]);
});

it('keeps hosted and attended events separate from Roadmap sessions in Week, Day and Month', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-01-09T10:00:00Z'));
  fetchMock.mockResolvedValueOnce(response([hosted, going]));
  render(<CalendarPreview/>);
  const week = await screen.findByRole('region', { name: 'Week calendar' });
  const workshop = await within(week).findByRole('link', { name: /Hosting, 19:15–20:15, Interview workshop/ });
  expect(workshop).toHaveAttribute('href', '/events/community/' + hosted.id);
  expect(workshop.style.width).toContain('50%');
  expect(within(week).getByRole('button', { name: 'Write one tested Python endpoint.' })).toBeVisible();
  expect(screen.getByText('0m of 1h this week')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Day' }));
  const day = screen.getByRole('region', { name: 'Day calendar' });
  expect(within(day).getByText('1 session, 1h')).toBeVisible();
  expect(within(day).getByRole('link', { name: /Going, 23:30–24:00, Study group/ })).toHaveAttribute('href', '/events/community/' + going.id);
  fireEvent.click(screen.getByRole('button', { name: 'Month' }));
  const month = screen.getByRole('region', { name: 'Month calendar' });
  expect(within(month).getByRole('link', { name: /Hosting, 19:15–20:15, Interview workshop/ })).toBeVisible();
  expect(within(month).getAllByRole('link', { name: /Study group/ })).toHaveLength(2);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([endpoint]);
});

it('retains dates after a temporary failure but never after permission has been revoked', async () => {
  fetchMock.mockResolvedValueOnce(response([hosted])).mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockResolvedValueOnce(response([going])).mockResolvedValueOnce(new Response('{}', { status: 403 }));
  const { result } = renderHook(() => useCommunityCalendar('member', 'Asia/Singapore'));
  await waitFor(() => expect(result.current.blocks[0]?.title).toBe(hosted.title));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.blocks[0]?.title).toBe(hosted.title);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.blocks[0]?.title).toBe(going.title));
  expect(result.current.failed).toBe(false);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.blocks).toEqual([]);
});
