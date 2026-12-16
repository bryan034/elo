import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CalendarPreview, focusTop, sessionsIcs } from './calendar-preview';
import { tileFit } from '@/features/roadmap/calendar-views';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { addDays, addMonths, fullDate, monthTitle, weekDates } from '@/features/roadmap/roadmap-calendar';
import type { Session } from '@/features/roadmap/types';
import { emitWorkspaceChanged } from '@/lib/workspace-events';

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

test('Day view shows an empty day before a roadmap exists', async () => {
 renderWith(data);
 await screen.findByText(/You blocked this day out for study/);
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 expect(screen.getByText('Nothing planned')).toBeVisible();
 expect(screen.getByText('No study sessions on this day.')).toBeVisible();
 expect(screen.queryByText(/You blocked this day out for study/)).not.toBeInTheDocument();
 expect(screen.queryByRole('link', { name: 'Open in Roadmap' })).not.toBeInTheDocument();
 expect(screen.queryByRole('link', { name: 'Plan your roadmap' })).not.toBeInTheDocument();
});

test('The heading names the week range, the month or the day for each view', async () => {
 renderWith(data);
 const week = weekDates(day);
 const range = await screen.findByRole('heading', { level: 2, name: new RegExp(`^${Number(week[0].slice(8))}\\D.*${week[6].slice(0, 4)}$`) });
 expect(range).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 expect(screen.getByRole('heading', { name: monthTitle(day) })).toBeVisible();
 expect(screen.queryByRole('button', { name: /^Today$/ })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
 expect(screen.getByRole('heading', { name: monthTitle(addMonths(day, 1)) })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
 fireEvent.click(screen.getByRole('button', { name: `Show ${fullDate(day)}` }));
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 expect(screen.getByRole('heading', { level: 2, name: new RegExp(`${Number(day.slice(8))} .* ${today.getFullYear()}$`) })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
 expect(screen.getByRole('heading', { level: 2, name: new RegExp(`${Number(addDays(day, 1).slice(8))} `) })).toBeVisible();
});

test('Calendar shows scheduled sessions at their real times and never the availability windows', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30'), session('two', 'Read the role brief', null)]));
 expect(await screen.findByTitle('19:30–20:15 Practise SQL joins')).toBeInTheDocument();
 expect(container.querySelector('.cal-allday-row')).toContainElement(screen.getAllByRole('button', { name: 'Read the role brief' })[0]);
 expect(container.querySelectorAll('.cal-session')).toHaveLength(1);
 expect(screen.queryByText(/(Preferred|Backup) study time/)).not.toBeInTheDocument();
});

test('Calendar reloads its sessions after a Pip roadmap action', async () => {
 let respond = withPlan([session('one', 'Practise SQL joins', '19:30')]);
 renderWith(url => respond(url));
 expect(await screen.findByTitle('19:30–20:15 Practise SQL joins')).toBeVisible();
 respond = withPlan([session('one', 'Practise SQL joins', '20:30')]);
 act(() => emitWorkspaceChanged('roadmap'));
 expect(await screen.findByTitle('20:30–21:15 Practise SQL joins')).toBeVisible();
 expect(screen.queryByTitle('19:30–20:15 Practise SQL joins')).toBeNull();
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
 expect(screen.queryByRole('link', { name: 'Open in Roadmap' })).not.toBeInTheDocument();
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

const locking = (sessions: unknown[], date: string, premium = false) => (url: string) => {
 if (url.endsWith('/career/goals/current')) return {
  selection_version: 1, dependent_results_need_review: false, goal: {
   _id: 'synthetic-goal', version: 1, role: 'Analyst', field: 'Data', target_type: 'specific_job',
   company: null, location: null, seniority_level: null, job_url: null, skills: [], interests: [], preferences: [],
   readiness: 'ready', exploration_draft_id: null, exploration_draft_version: null,
   job_dates: [{ kind: 'interview', date, text: 'Interview', evidence: 'Interview invitation' }],
  },
 };
 const body = withPlan(sessions)(url);
 if (url.endsWith('/auth/session')) return { ...body, account_type: premium ? 'premium' : 'free' };
 if (url.includes('/roadmaps/workspace')) { const first = weekDates(day)[0]; body.planner.overview = { weeks: [{ locked: false, start_date: first, end_date: addDays(first, 6) }, { locked: true, start_date: addDays(first, 7), end_date: addDays(first, 13) }] }; }
 return body;
};

test('Week view always draws the whole day and has no fold control', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30')]));
 await screen.findByTitle('19:30–20:15 Practise SQL joins');
 expect(screen.queryByRole('button', { name: /Show the full day|Show study hours/ })).not.toBeInTheDocument();
 expect([...container.querySelectorAll('.cal-hours span')].map(node => node.textContent)).toEqual(Array.from({ length: 23 }, (_, index) => `${index + 1}:00`));
});

test('Free Calendar keeps a manual session and interview visible in all three views of a locked date', async () => {
 const date = addDays(weekDates(day)[0], 8);
 const { container } = renderWith(locking([
  session('mine', 'My own study session', '20:00', { date, origin: 'user' }),
 ], date));
 fireEvent.click(await screen.findByRole('button', { name: 'Next week' }));
 fireEvent.click(await screen.findByTitle('20:00–20:45 My own study session'));
 const panel = container.querySelector<HTMLElement>('.cal-panel')!;
 expect(within(panel).getByRole('link', { name: 'Open in Roadmap' })).toHaveAttribute('href', `/roadmap?view=day&date=${date}&task=mine`);
 expect(await within(panel).findByTitle('Interview: Interview')).toBeVisible();
 expect(screen.getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(2);
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 const month = screen.getByRole('region', { name: 'Month calendar' });
 expect(within(month).getByRole('button', { name: 'View Pip’s curated plan for you' })).toBeVisible();
 expect(within(month).getByRole('button', { name: 'My own study session' })).toBeVisible();
 expect(within(month).getByTitle('Interview: Interview')).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Day' }));
 const list = screen.getByRole('region', { name: 'Day calendar' });
 expect(within(list).getByRole('button', { name: 'View Pip’s curated plan for you' })).toBeVisible();
 expect(within(list).getByRole('link', { name: /My own study session/ })).toHaveAttribute('href', `/roadmap?view=day&date=${date}&task=mine`);
 expect(within(list).getByTitle('Interview: Interview')).toBeVisible();
});

test('Premium Calendar opens generated sessions in the same date range', async () => {
 const date = addDays(weekDates(day)[0], 8);
 renderWith(locking([session('generated', 'Generated practice', '19:00', { date, origin: 'generated' })], date, true));
 fireEvent.click(await screen.findByRole('button', { name: 'Next week' }));
 expect(await screen.findByTitle('19:00–19:45 Generated practice')).toBeVisible();
 expect(screen.queryByRole('button', { name: 'View Pip’s curated plan for you' })).not.toBeInTheDocument();
});

test('The day panel lists sessions and opens the done-when text on click', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30')]));
 await screen.findByTitle('19:30–20:15 Practise SQL joins');
 const panel = container.querySelector<HTMLElement>('.cal-panel')!;
 expect(within(panel).getByText('Today')).toBeVisible();
 expect(within(panel).queryByText('Done when your notes list three joins')).not.toBeInTheDocument();
 fireEvent.click(within(panel).getByRole('button', { name: /Practise SQL joins/ }));
 expect(within(panel).getByText('Done when your notes list three joins')).toBeVisible();
});

test('The week grid opens on the hours holding the most sessions', () => {
 const timed = (start_time: string, duration_minutes = 60) => ({ ...session(start_time, start_time, start_time), duration_minutes }) as Session & { start_time: string };
 expect(focusTop([], 360)).toBe(480);
 expect(focusTop([timed('07:00'), timed('19:00'), timed('20:00'), timed('21:00')], 360)).toBe(19 * 60 - 90);
 expect(focusTop([timed('23:00')], 360)).toBe(1440 - 360);
});

test('Week tiles keep whole title lines and show the category only when it fits', () => {
 expect(tileFit(18)).toEqual({ lines: 1, tag: false });
 expect(tileFit(46)).toEqual({ lines: 2, tag: false });
 expect(tileFit(75)).toEqual({ lines: 3, tag: true });
});

const removeUrl = '/api/v1/roadmaps/planner/tasks/remove';
const selectTile = async () => {
 const tile = await screen.findByTitle('19:30–20:15 Practise SQL joins');
 fireEvent.click(tile);
 return tile;
};

test('Cmd+Backspace on a selected week session confirms, then deletes the task', async () => {
 const respond = withPlan([session('one', 'Practise SQL joins', '19:30', { task_id: 'task-one' })]);
 const fetch = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(url.endsWith('/tasks/remove') ? { ...respond('/roadmaps/workspace'), version: 1 } : respond(url))));
 vi.stubGlobal('fetch', fetch);
 render(<ProfileProvider><CalendarPreview /></ProfileProvider>);
 const tile = await selectTile();
 expect(tile).toHaveClass('is-open');
 fireEvent.keyDown(document.body, { key: 'Backspace' });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.keyDown(document.body, { key: 'Backspace', metaKey: true });
 const confirm = screen.getByRole('alertdialog', { name: 'Delete this task?' });
 expect(confirm).toHaveTextContent('Practise SQL joins');
 expect(fetch.mock.calls.some(call => String(call[0]).endsWith(removeUrl))).toBe(false);
 fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
 await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
 const call = fetch.mock.calls.find(item => String(item[0]).endsWith(removeUrl))!;
 expect(JSON.parse((call[1] as RequestInit).body as string)).toMatchObject({ task_id: 'task-one', expected_version: 0 });
});

test('Cmd+Backspace is ignored while typing, with nothing selected and in the Month view', async () => {
 const respond = withPlan([session('one', 'Practise SQL joins', '19:30', { task_id: 'task-one' })]);
 renderWith(respond);
 const tile = await screen.findByTitle('19:30–20:15 Practise SQL joins');
 fireEvent.keyDown(document.body, { key: 'Backspace', metaKey: true });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.click(tile);
 const field = document.createElement('input');
 document.body.append(field);
 fireEvent.keyDown(field, { key: 'Backspace', ctrlKey: true });
 field.remove();
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 fireEvent.keyDown(document.body, { key: 'Delete', metaKey: true });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});
