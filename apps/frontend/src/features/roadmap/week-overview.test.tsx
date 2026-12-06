import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WeekOverview } from './week-overview';
import type { WeekSummary } from './types';

const summary = (changes: Partial<WeekSummary> = {}): WeekSummary => ({
 block_id: 'block-1', week_start: '2030-12-16', start_date: '2030-12-16', end_date: '2030-12-22',
 focus: 'Turn raw survey data into a clean dataset you can query.',
 skills: ['SQL', 'Data cleaning', 'Dashboard design', 'Case interviews', 'Statistics'],
 planned_minutes: 725, budget_minutes: 750, tasks_total: 14, study_days: 6, rest_days: 1,
 last_week: {
  tasks_completed_rate: { value: 0.86, previous: 0.77 },
  minutes_completed: { value: 580, previous: 517 },
  skill_points: { value: 1.2, previous: 0.8 },
  rescheduled_rate: { value: 0.14, previous: 0.2 },
 },
 skills_projection: [
  { name: 'SQL', canonical_skill_id: 'sql', gap_id: 'g1', level: 5, gain: 0.8, target: 7, sub_skills: [
   { name: 'Joins', canonical_skill_id: 'joins', level: 5, gain: 0.4, target: 7 },
   { name: 'Window functions', canonical_skill_id: 'window', level: 4, gain: 0.3, target: 7 },
  ] },
  { name: 'Data cleaning', canonical_skill_id: 'cleaning', gap_id: 'g2', level: 4, gain: 0.5, target: 6, sub_skills: [] },
 ],
 priorities: [
  { name: 'SQL', kind: 'job_skill', priority: 1, new_minutes: 190, carried_minutes: 60 },
  { name: 'Case interviews', kind: 'interview_preparation', priority: 3, new_minutes: 90, carried_minutes: 0 },
 ],
 carried: { minutes: 220, tasks: [{ task_id: 't2', title: 'Write a LEFT JOIN query on orders' }, { task_id: 't1', title: 'Fix date formats in the survey file' }, { task_id: 't3', title: 'Read: choosing a chart type' }] },
 added: { tasks: 10, minutes: 505, categories: [{ category: 'practice', tasks: 5 }, { category: 'learn', tasks: 2 }, { category: 'project', tasks: 2 }, { category: 'review', tasks: 1 }, { category: 'other', tasks: 0 }] },
 daily_limit_minutes: 150,
 days: [
  { date: '2030-12-16', new_minutes: 90, carried_minutes: 40 },
  { date: '2030-12-17', new_minutes: 60, carried_minutes: 30 },
  { date: '2030-12-18', new_minutes: 60, carried_minutes: 60 },
  { date: '2030-12-19', new_minutes: 150, carried_minutes: 70 },
  { date: '2030-12-20', new_minutes: 105, carried_minutes: 0 },
  { date: '2030-12-21', new_minutes: 40, carried_minutes: 20 },
  { date: '2030-12-22', new_minutes: 0, carried_minutes: 0 },
 ],
 trackers: { longest_session_minutes: { value: 90, previous: 75 }, days_over_limit: { value: 1, previous: 2 }, new_tasks: { value: 10, previous: 12 } },
 history: [
  { week_start: '2030-12-03', tasks: 14, completed: 0.62, rescheduled: 0.27, not_done: 0.11, to_do: 0, current: false },
  { week_start: '2030-12-09', tasks: 12, completed: 0.86, rescheduled: 0.14, not_done: 0, to_do: 0, current: false },
  { week_start: '2030-12-16', tasks: 14, completed: 0.31, rescheduled: 0, not_done: 0, to_do: 0.69, current: true },
 ],
 ...changes,
});
const show = (changes: Partial<WeekSummary> = {}) => render(<WeekOverview summary={summary(changes)} />);
const card = (name: string) => screen.getByRole('region', { name });
const pill = (text: string) => screen.getByText(text).closest('.wo-pill') as HTMLElement;

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('shows a plain heading with the week dates and no week switcher', () => {
 show();
 expect(screen.getByRole('heading', { name: 'Week of 16–22 Dec' })).toBeVisible();
 expect(screen.queryByRole('button', { name: /previous week|next week/i })).toBeNull();
});

it('spells both months when the week crosses a month end', () => {
 show({ start_date: '2030-12-30', end_date: '2031-01-05' });
 expect(screen.getByRole('heading', { name: 'Week of 30 Dec – 5 Jan' })).toBeVisible();
});

it('renders every section from the summary', () => {
 show();
 for (const name of ['Last week at a glance', 'Turn raw survey data into a clean dataset you can query.', 'If you finish this week', 'Prioritised this week', 'Brought over from last week', 'Added this week', 'Trackers', 'Workload by day', 'How each week went']) expect(card(name)).toBeVisible();
 const glance = within(card('Last week at a glance'));
 expect(glance.getByText('86%')).toBeVisible();
 expect(glance.getByText('9h 40m')).toBeVisible();
 expect(glance.getByText('+1.2')).toBeVisible();
 expect(glance.getByText('was 77%')).toBeVisible();
 expect(glance.getByText('was 8h 37m')).toBeVisible();
 expect(glance.getByText('was +0.8')).toBeVisible();
 expect(glance.getByText('was 20%')).toBeVisible();
 expect(glance.getByText('+12%')).toBeVisible();
 expect(glance.getByText('+0.4')).toBeVisible();
 const banner = within(card('Turn raw survey data into a clean dataset you can query.'));
 expect(banner.getByText('12h 5m')).toBeVisible();
 expect(banner.getByText('97% of your 12h 30m weekly budget')).toBeVisible();
 expect(banner.getByText('14 tasks · 6 days · 1 rest day')).toBeVisible();
 expect(banner.getByRole('img', { name: '3h 40m brought over, 8h 25m new, of a 12h 30m weekly budget' })).toBeVisible();
 const priorities = within(card('Prioritised this week'));
 expect(priorities.getByText('4h 10m')).toBeVisible();
 expect(priorities.getByRole('img', { name: 'Case interviews: 1h 30m new, 0m brought over' })).toBeVisible();
 expect(within(card('Added this week')).getByText('10 new tasks')).toBeVisible();
 expect(within(card('Added this week')).getByRole('img', { name: 'Task types: Practice 5, Learning 2, Project 2, Review 1' })).toBeVisible();
});

it('hides the glance card when there is no last week and the pill and was-line when nothing came before', () => {
 const { unmount } = show({ last_week: null });
 expect(screen.queryByRole('region', { name: 'Last week at a glance' })).toBeNull();
 unmount();
 const base = summary().last_week!;
 show({ last_week: { ...base, skill_points: { value: 1.2, previous: null } } });
 const glance = within(card('Last week at a glance'));
 expect(glance.queryByText('was +0.8')).toBeNull();
 expect(glance.queryByText('+0.4')).toBeNull();
 expect(glance.getByText('was 77%')).toBeVisible();
});

it('colours the change pill by better or worse rather than by direction', () => {
 show();
 expect(pill('+9 pts')).toHaveClass('good');
 expect(pill('+9 pts')).toHaveAttribute('data-direction', 'up');
 expect(pill('−6 pts')).toHaveClass('good');
 expect(pill('−6 pts')).toHaveAttribute('data-direction', 'down');
 expect(pill('+15m')).toHaveClass('bad');
 expect(pill('+15m')).toHaveAttribute('data-direction', 'up');
 expect(pill('−1 day')).toHaveClass('good');
 expect(pill('−2')).toHaveClass('flat');
 expect(pill('−2')).toHaveAttribute('data-direction', 'down');
});

it('marks a worse rescheduled rate and an unchanged value', () => {
 const base = summary().last_week!;
 show({ last_week: { ...base, rescheduled_rate: { value: 0.3, previous: 0.2 }, tasks_completed_rate: { value: 0.77, previous: 0.77 } } });
 expect(pill('+10 pts')).toHaveClass('bad');
 expect(pill('No change')).toHaveClass('flat');
 expect(pill('No change')).toHaveAttribute('data-direction', 'none');
});

it('lists the brought-over task titles in the given order and nothing else', () => {
 show();
 const items = within(within(card('Brought over from last week')).getByRole('list')).getAllByRole('listitem').map(item => item.textContent);
 expect(items).toEqual(['Write a LEFT JOIN query on orders', 'Fix date formats in the survey file', 'Read: choosing a chart type']);
 expect(within(card('Brought over from last week')).getByText('3 tasks')).toBeVisible();
 expect(within(card('Brought over from last week')).getByText('3h 40m')).toBeVisible();
});

it('keeps sub-skills collapsed until their chevron is used', () => {
 show();
 const projection = within(card('If you finish this week'));
 expect(projection.getByText('SQL').parentElement).toHaveTextContent('SQL 5 +0.8 / 7 role target');
 expect(projection.queryByText('Joins')).toBeNull();
 expect(projection.queryByRole('button', { name: /Data cleaning sub-skills/ })).toBeNull();
 const chevron = projection.getByRole('button', { name: 'Show SQL sub-skills' });
 expect(chevron).toHaveAttribute('aria-expanded', 'false');
 fireEvent.click(chevron);
 expect(projection.getByText('Joins').parentElement).toHaveTextContent('Joins 5 +0.4 / 7');
 expect(projection.getByText('Window functions')).toBeVisible();
 expect(projection.getByRole('button', { name: 'Hide SQL sub-skills' })).toHaveAttribute('aria-expanded', 'true');
 fireEvent.click(projection.getByRole('button', { name: 'Hide SQL sub-skills' }));
 expect(projection.queryByText('Joins')).toBeNull();
});

it('collapses skill chips to one line with a count and expands them', () => {
 const rows: Record<string, number> = { 'Case interviews': 30, Statistics: 30 };
 vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return rows[this.textContent ?? ''] ?? 0; });
 show();
 const toggle = screen.getByRole('button', { name: 'Show 2 more' });
 expect(toggle).toHaveAttribute('aria-expanded', 'false');
 fireEvent.click(toggle);
 expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
 expect(screen.getByRole('list', { name: 'Skills worked on this week' })).toHaveClass('open');
 fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
 expect(screen.getByRole('button', { name: 'Show 2 more' })).toBeVisible();
});

it('has no Show more button when every chip fits on one line', () => {
 show();
 expect(screen.queryByRole('button', { name: /Show \d+ more/ })).toBeNull();
});

it('tags the heaviest day, marks rest days and shows the daily limit', () => {
 show();
 const workload = card('Workload by day');
 expect(within(workload).getAllByText('Heaviest')).toHaveLength(1);
 expect(within(workload).getByText('Heaviest').closest('.wo-day')).toHaveClass('heavy');
 expect(within(workload).getByText('3h 40m')).toBeVisible();
 expect(within(workload).getByText('Thursday is heaviest at 3h 40m, 1h 10m over your limit.')).toBeVisible();
 expect(within(workload).getByText('Rest')).toBeVisible();
 expect(within(workload).getByText('Daily limit 2h 30m')).toBeVisible();
 expect(within(workload).getByText('Thu')).toBeVisible();
 expect(within(workload).getByRole('img', { name: /Thu 19: 3h 40m \(heaviest\)/ })).toBeVisible();
});

it('leaves out the limit line when no daily limit is set', () => {
 show({ daily_limit_minutes: null });
 expect(screen.queryByText(/Daily limit/)).toBeNull();
 expect(within(card('Workload by day')).getByText('Thursday is heaviest at 3h 40m.')).toBeVisible();
 expect(within(card('Trackers')).getByText('No daily limit set')).toBeVisible();
});

it('labels weeks relatively and marks the current week as now, with To do in the legend', () => {
 show();
 const history = card('How each week went');
 const labels = history.querySelectorAll('.wo-hx span');
 expect([...labels].map(label => label.textContent)).toEqual(['W1', 'W2', 'W3now']);
 expect(labels[2]).toHaveClass('cur');
 expect(within(history).getByText('To do')).toBeVisible();
 expect(within(history).getByText('69%')).toBeVisible();
});

it('omits To do from the history legend when no current week exists', () => {
 show({ history: summary().history.slice(0, 2) });
 expect(screen.queryByText('To do')).toBeNull();
});

it('shows an empty state without a summary', () => {
 render(<WeekOverview summary={null} />);
 expect(screen.getByText('Your week overview appears once a week is planned.')).toBeVisible();
});
