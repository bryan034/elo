import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CalendarPreview, sessionsIcs } from './calendar-preview';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { addDays, monthTitle, weekDates } from '@/features/roadmap/roadmap-calendar';
import type { Session } from '@/features/roadmap/types';

const today = new Date();
const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const day = iso(today);
const target = addDays(day, 30);
const blackout = { frequency: 'daily', start_date: day, end_date: day, interval: 1, weekdays: [], start_time: null, end_time: null };

const data = (url: string): any => {
 if (url.endsWith('/auth/session')) return { id: 'synthetic', name: 'Synthetic Person', provider: 'local_test', onboarding_complete: true };
 if (url.endsWith('/auth-config')) return { mode: 'local_test' };
 if (url.endsWith('/school-categories')) return [];
 if (url.endsWith('/career/goals/current')) return { goal: null };
 if (url.endsWith('/jobs/applications')) return { items: [] };
 if (url.includes('/roadmaps/workspace')) return { version: 0, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false, context: { ready: true, issues: [], model_available: true }, planner: { config: { blackouts: [blackout] }, runway: { windows: [], can_generate: true, issues: [], resolved: { today: day, start_date: day, target_date: target } } } };
 return { version: 1, occupational_status: 'student', school_category: 'university', current_study_year: 3, education_review_required: false, education: { course: 'Synthetic Course' } };
};
const windows = ['preferred', 'backup'].map((kind, index) => ({ date: day, start_time: `${9 + index}:00`.padStart(5, '0'), end_time: `${10 + index}:00`, kind, minutes: 60 }));
const session = (id: string, title: string, start_time: string | null, extra: Partial<Session> = {}) => ({ id, title, date: day, start_time, duration_minutes: 45, status: 'scheduled', missed: false, completion_criterion: 'Your notes list three joins', ...extra });
const milestone = { id: 'm1', key: 'm1', title: 'Build SQL foundations', gap_ids: [], prerequisite_keys: [], estimated_minutes: 60, projected_start: day, projected_end: addDays(day, 3), demonstrable_outcome: '', outcome: { demonstrated: false }, checkpoints: [] };
const withPlan = (sessions: unknown[], milestones: unknown[] = []) => (url: string) => {
 const body = data(url);
 if (url.includes('/roadmaps/workspace')) { body.planner.runway.windows = windows; body.planner.active = { milestones, assignments: [], config: { time_zone: 'Asia/Singapore', week_start_day: 0 } }; body.planner.active_sessions = sessions; }
 return body;
};
const renderWith = (respond: (url: string) => unknown) => {
 vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(respond(url)))));
 return render(<ProfileProvider><CalendarPreview /></ProfileProvider>);
};
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
afterEach(() => vi.unstubAllGlobals());

test('Calendar hatches a blocked-out day', async () => {
 const { container } = renderWith(data);
 await screen.findByText(/You blocked this day out for study/);
 expect(container.querySelectorAll('.cal-column.is-blocked')).toHaveLength(1);
 expect(screen.getByText(/You blocked this day out for study/)).toBeVisible();
});

test('The heading names the week range, the month or the day for each view', async () => {
 renderWith(data);
 const week = weekDates(day);
 const range = await screen.findByRole('heading', { level: 2, name: new RegExp(`^${Number(week[0].slice(8))}\\D.*${week[6].slice(0, 4)}$`) });
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 expect(range).toHaveTextContent(monthTitle(day));
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 expect(range).toHaveTextContent(new RegExp(`${today.getDate()} .* ${today.getFullYear()}$`));
 fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
 expect(range).toHaveTextContent(`${new Date(`${addDays(day, 1)}T12:00:00Z`).getUTCDate()} `);
});

test('Calendar shows scheduled sessions at their real times and never the availability windows', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30'), session('two', 'Read the role brief', null)]));
 expect(await screen.findByTitle('19:30–20:15 Practise SQL joins')).toBeInTheDocument();
 expect(container.querySelector('.cal-allday-row')).toContainElement(screen.getAllByRole('button', { name: 'Read the role brief' })[0]);
 expect(container.querySelectorAll('.cal-session')).toHaveLength(1);
 expect(screen.queryByText(/(Preferred|Backup) study time/)).not.toBeInTheDocument();
});

test('Choosing a session opens it in the day panel with a link to that day in Roadmap', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30')]));
 fireEvent.click(await screen.findByTitle('19:30–20:15 Practise SQL joins'));
 const panel = container.querySelector<HTMLElement>('.cal-panel')!;
 expect(within(panel).getByRole('button', { name: /Practise SQL joins/ })).toHaveAttribute('aria-expanded', 'true');
 expect(within(panel).getByText('Done when your notes list three joins')).toBeVisible();
 expect(within(panel).getByRole('link', { name: 'Open in Roadmap' })).toHaveAttribute('href', `/roadmap?view=day&date=${day}&task=one`);
});

test('Month view lists every date once from a Monday, leaves out milestones and folds a busy day', async () => {
 const { container } = renderWith(withPlan([1, 2, 3, 4].map(index => session(`s${index}`, `Session ${index}`, `1${index}:00`)), [milestone]));
 await screen.findByTitle('11:00–11:45 Session 1');
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 const dates = [...container.querySelectorAll('.rv-month-days time')].map(node => Date.parse(node.getAttribute('datetime')!));
 expect(new Date(dates[0]).getUTCDay()).toBe(1);
 expect(dates.length % 7).toBe(0);
 expect(dates.every((date, index) => !index || date - dates[index - 1] === 86400000)).toBe(true);
 expect(screen.queryByText(/Build SQL foundations/)).not.toBeInTheDocument();
 const cell = container.querySelector<HTMLElement>('.rv-cell.today')!;
 expect(cell).toHaveAttribute('aria-current', 'date');
 expect(within(cell).getByText('+2 more')).toBeInTheDocument();
 expect(within(cell).getByText('3h')).toBeInTheDocument();
});

test('Day view links each task to its popup and lists the next day that has tasks', async () => {
 const later = addDays(day, 3);
 renderWith(withPlan([session('one', 'Practise SQL joins', '19:30'), session('done', 'Already finished', '09:00', { date: addDays(day, 1), status: 'completed' }), session('two', 'Review window functions', '10:00', { date: later })]));
 await screen.findByTitle('19:30–20:15 Practise SQL joins');
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 expect(screen.getByRole('link', { name: /Practise SQL joins/ })).toHaveAttribute('href', `/roadmap?view=day&date=${day}&task=one`);
 expect(screen.getByRole('link', { name: 'Open in Roadmap' })).toHaveAttribute('href', `/roadmap?view=day&date=${day}`);
 const next = within(screen.getByRole('region', { name: 'Next study day' }));
 expect(next.queryByText('Already finished')).not.toBeInTheDocument();
 fireEvent.click(next.getByRole('button', { name: /Review window functions/ }));
 expect(push).toHaveBeenCalledWith(`/roadmap?view=day&date=${later}&task=two`);
});

test('Calendar shows the empty study state while the first week is still being planned', async () => {
 const { container } = renderWith(withPlan([]));
 expect(await screen.findByText(/once your first week is planned/)).toBeVisible();
 expect(container.querySelectorAll('.cal-session')).toHaveLength(0);
 expect(screen.queryByRole('button', { name: /\.ics/ })).not.toBeInTheDocument();
});

test('The calendar file holds only upcoming timed sessions in the roadmap time zone', () => {
 const sessions = [session('a', 'Joins, part 1', '23:30', { duration_minutes: 60 }), session('b', 'Untimed', null), session('c', 'Finished', '10:00', { status: 'completed' }), session('d', 'Old', '10:00', { date: '2000-01-01' })] as Session[];
 const file = sessionsIcs(sessions, day, 'Asia/Singapore');
 expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(1);
 expect(file).toContain(`DTSTART;TZID=Asia/Singapore:${day.replace(/-/g, '')}T233000`);
 expect(file).toContain(`DTEND;TZID=Asia/Singapore:${addDays(day, 1).replace(/-/g, '')}T003000`);
 expect(file).toContain('SUMMARY:Joins\\, part 1');
});
