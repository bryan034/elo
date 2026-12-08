import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CalendarPreview } from './calendar-preview';
import { ProfileProvider } from '@/features/profile/profile-provider';

const today = new Date();
const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
const blackout = { frequency: 'daily', start_date: iso(today), end_date: iso(today), interval: 1, weekdays: [], start_time: null, end_time: null };

const data = (url: string): any => {
 if (url.endsWith('/auth/session')) return { id: 'synthetic', name: 'Synthetic Person', provider: 'local_test', onboarding_complete: true };
 if (url.endsWith('/auth-config')) return { mode: 'local_test' };
 if (url.endsWith('/school-categories')) return [];
 if (url.endsWith('/career/goals/current')) return { goal: null };
 if (url.endsWith('/jobs/applications')) return { items: [] };
 if (url.includes('/roadmaps/workspace')) return { version: 0, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false, context: { ready: true, issues: [], model_available: true }, planner: { config: { blackouts: [blackout] }, runway: { windows: [], can_generate: true, issues: [], resolved: { today: iso(today), start_date: iso(today), target_date: iso(target) } } } };
 return { version: 1, occupational_status: 'student', school_category: 'university', current_study_year: 3, education_review_required: false, education: { course: 'Synthetic Course' } };
};
const windows = ['preferred', 'backup'].map((kind, index) => ({ date: iso(today), start_time: `${9 + index}:00`.padStart(5, '0'), end_time: `${10 + index}:00`, kind, minutes: 60 }));
const session = (id: string, title: string, start_time: string | null) => ({ id, title, date: iso(today), start_time, duration_minutes: 45, status: 'scheduled', missed: false });
const withPlan = (sessions: unknown[]) => (url: string) => {
 const body = data(url);
 if (url.includes('/roadmaps/workspace')) { body.planner.runway.windows = windows; body.planner.active = { milestones: [], assignments: [] }; body.planner.active_sessions = sessions; }
 return body;
};
const renderWith = (respond: (url: string) => unknown) => {
 vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(respond(url)))));
 return render(<ProfileProvider><CalendarPreview /></ProfileProvider>);
};
afterEach(() => vi.unstubAllGlobals());

test('Calendar explains its colours, shows the target date and hatches a blocked-out day', async () => {
 vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(data(url)))));
 const { container } = render(<ProfileProvider><CalendarPreview /></ProfileProvider>);
 expect(await screen.findByText('Study sessions from your roadmap, saved-job deadlines and interviews.')).toBeVisible();
 const key = screen.getByRole('region', { name: 'Key' });
 for (const name of ['Study session', 'Interview', 'Application deadline', 'Blocked out']) expect(within(key).getByText(name)).toBeVisible();
 expect(within(key).getByRole('link', { name: 'Change study times in Roadmap' })).toHaveAttribute('href', '/roadmap');
 expect(await screen.findByText('30 days away')).toBeVisible();
 expect(container.querySelectorAll('.cal-column.is-blocked')).toHaveLength(1);
});

test('Calendar shows scheduled sessions at their real times and never the availability windows', async () => {
 const { container } = renderWith(withPlan([session('one', 'Practise SQL joins', '19:30'), session('two', 'Read the role brief', null)]));
 expect(await screen.findByTitle('19:30–20:15 Practise SQL joins')).toBeInTheDocument();
 expect(screen.getByRole('link', { name: 'Read the role brief' })).toHaveAttribute('href', '/roadmap');
 expect(container.querySelectorAll('.cal-session')).toHaveLength(1);
 expect(screen.queryByText(/(Preferred|Backup) study time/)).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 const cell = container.querySelector<HTMLElement>('.cal-day.is-today')!;
 expect(cell).toHaveAttribute('aria-current', 'date');
 expect(within(cell).getByTitle('19:30 Practise SQL joins')).toBeInTheDocument();
 expect(within(cell).getByTitle('Read the role brief')).toBeInTheDocument();
 expect(screen.queryByText(/(Preferred|Backup) study time/)).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Today' })).toBeVisible();
});

test('Month view lists every date once, in order from a Monday', async () => {
 const { container } = renderWith(data);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 const dates = [...container.querySelectorAll('.cal-day time')].map(node => Date.parse(node.getAttribute('datetime')!));
 expect(new Date(dates[0]).getUTCDay()).toBe(1);
 expect(dates.length % 7).toBe(0);
 expect(dates.every((date, index) => !index || date - dates[index - 1] === 86400000)).toBe(true);
});

test('Month view folds a busy day into a "more" line', async () => {
 const { container } = renderWith(withPlan([1, 2, 3, 4, 5].map(index => session(`s${index}`, `Session ${index}`, `1${index}:00`))));
 await screen.findByTitle('11:00–11:45 Session 1');
 fireEvent.click(screen.getByRole('button', { name: 'Month' }));
 const cell = container.querySelector<HTMLElement>('.cal-day.is-today')!;
 expect(within(cell).getAllByRole('listitem')).toHaveLength(3);
 expect(cell.querySelector('p')).toHaveTextContent('+2 more');
});

test('Calendar shows the empty study state while the first week is still being planned', async () => {
 const { container } = renderWith(withPlan([]));
 expect(await screen.findByText(/once your first week is planned/)).toBeVisible();
 expect(container.querySelectorAll('.cal-session')).toHaveLength(0);
 expect(screen.getByText('Roadmap tasks appear here.')).toBeVisible();
});
