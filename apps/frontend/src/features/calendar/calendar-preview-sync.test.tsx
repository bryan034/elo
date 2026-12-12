import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CalendarPreview } from './calendar-preview';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { addDays } from '@/features/roadmap/roadmap-calendar';

const pad = (value: number) => String(value).padStart(2, '0');
const now = new Date(2030, 0, 9);
const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const target = addDays(day, 30);
const session = (id: string, start_time: string) => ({ id, title: `Session ${id}`, date: addDays(day, 1), start_time, duration_minutes: 45, status: 'scheduled', missed: false, completion_criterion: null });
const workspace = (version: number) => ({
 version, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false, context: { ready: true, issues: [], model_available: true },
 planner: { config: { blackouts: [] }, runway: { windows: [], can_generate: true, issues: [], resolved: { today: day, start_date: day, target_date: target } },
  active: { milestones: [], assignments: [], config: { time_zone: 'Asia/Singapore', week_start_day: 0 } }, active_sessions: [session('one', '19:00'), session('two', '20:00')] },
});
const busyAt = (date: string) => ({ start: `${date}T10:00:00+08:00`, end: `${date}T11:30:00+08:00` });
const sync = (extra = {}) => ({ available: ['google', 'apple'], connections: [{ provider: 'google', calendars: [{ id: 'work', name: 'Work' }], destination: null, synced_at: null, error: null }], busy: [busyAt(addDays(day, 1))], workspace_version: 1, ...extra });

let calendarBody: () => unknown;
let claim: (ids: string[]) => string[] | Promise<string[]>;
let workspaceReads: number;
const exportCalls: string[][] = [];

beforeEach(() => {
 vi.setSystemTime(now);
 exportCalls.length = 0; workspaceReads = 0;
 calendarBody = () => sync();
 claim = ids => ids;
 URL.createObjectURL = vi.fn(() => 'blob:elo');
 URL.revokeObjectURL = vi.fn();
 vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
 vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.endsWith('/auth/session')) return json({ id: 'synthetic', name: 'Synthetic Person', provider: 'local_test', onboarding_complete: true });
  if (url.endsWith('/auth-config')) return json({ mode: 'local_test' });
  if (url.endsWith('/school-categories')) return json([]);
  if (url.endsWith('/career/goals/current')) return json({ goal: null });
  if (url.endsWith('/jobs/applications')) return json({ items: [] });
  if (url.endsWith('/roadmaps/calendars/export')) {
   const ids = JSON.parse(String(init?.body)).ids as string[];
   exportCalls.push(ids);
   return json({ ids: await claim(ids) });
  }
  if (url.includes('/roadmaps/calendars')) return json(calendarBody());
  if (url.includes('/roadmaps/workspace')) { workspaceReads += 1; return json(workspace(workspaceReads)); }
  return json({ version: 1 });
 }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const renderCalendar = () => render(<ProfileProvider><CalendarPreview /></ProfileProvider>);
const downloadButton = () => screen.findByRole('button', { name: /\.ics/ });
const fileText = (blob: Blob) => new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });

test('imported busy times show only as Busy in the week, the day panel and the day view', async () => {
 const { container } = renderCalendar();
 const block = await screen.findByRole('img', { name: 'Busy 10:00–11:30' });
 expect(block).toHaveTextContent('Busy');
 expect(container.querySelectorAll('.cal-busy')).toHaveLength(1);
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
 expect(within(screen.getByRole('region', { name: 'Day calendar' })).getByText('Busy 10:00–11:30')).toBeVisible();
});

test('the calendar refreshes busy times while open and reloads sessions when the server changed the roadmap', async () => {
 renderCalendar();
 await screen.findByRole('img', { name: 'Busy 10:00–11:30' });
 const reads = workspaceReads;
 calendarBody = () => sync({ busy: [], workspace_version: 2 });
 act(() => { document.dispatchEvent(new Event('visibilitychange')); });
 await waitFor(() => expect(screen.queryByRole('img', { name: /^Busy/ })).not.toBeInTheDocument());
 await waitFor(() => expect(workspaceReads).toBeGreaterThan(reads));
});

test('a failed refresh keeps the last busy times and says so', async () => {
 renderCalendar();
 await screen.findByRole('img', { name: 'Busy 10:00–11:30' });
 calendarBody = () => { throw new Error('offline'); };
 vi.mocked(fetch).mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
 act(() => { document.dispatchEvent(new Event('visibilitychange')); });
 expect(await screen.findByText('Busy times from your other calendars couldn’t be refreshed.')).toBeVisible();
 expect(screen.getByRole('img', { name: 'Busy 10:00–11:30' })).toBeVisible();
});

test('the file holds only the sessions the server claims, and a second click with nothing new downloads nothing', async () => {
 claim = ids => ids.slice(0, 1);
 renderCalendar();
 fireEvent.click(await downloadButton());
 expect(await screen.findByText('Downloaded 1 new session.')).toBeVisible();
 expect(exportCalls[0]).toEqual(['one', 'two']);
 const file = await fileText(vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob);
 expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(1);
 expect(file).toContain('UID:one@elo');
 expect(file).not.toContain('UID:two@elo');

 claim = () => [];
 fireEvent.click(screen.getByRole('button', { name: /\.ics/ }));
 expect(await screen.findByText(/No new sessions to add/)).toBeVisible();
 expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});

test('double clicking claims once, and a failed claim downloads nothing', async () => {
 let release: (ids: string[]) => void = () => undefined;
 claim = () => new Promise(resolve => { release = resolve; });
 renderCalendar();
 const button = await downloadButton();
 fireEvent.click(button);
 fireEvent.click(button);
 expect(button).toBeDisabled();
 expect(exportCalls).toHaveLength(1);
 await act(async () => release(['one']));
 expect(await screen.findByText('Downloaded 1 new session.')).toBeVisible();
 expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

 claim = () => { throw new Error('boom'); };
 fireEvent.click(screen.getByRole('button', { name: /\.ics/ }));
 expect(await screen.findByText(/Nothing was downloaded/)).toHaveAttribute('role', 'alert');
 expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});
