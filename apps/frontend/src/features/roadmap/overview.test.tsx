import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Overview } from './overview';
import { RoadmapPlanner } from './roadmap-planner';
import type { FirstWeek, PlanOverview, Planner } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const week = (start: string, changes: Partial<PlanOverview['weeks'][number]> = {}): PlanOverview['weeks'][number] => ({ week_start: start, start_date: start, end_date: start, objective: `Objective ${start}`, expected_outcome: `Outcome ${start}`, minutes: 120, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: 'Build a Python API', gap_names: ['Python'], tasks_total: 0, tasks_completed: 0, ...changes });
const overview = (changes: Partial<PlanOverview> = {}): PlanOverview => ({
 target_date: '2030-02-06', summary: 'Likely to reach the target level in Python by 6 Feb 2030 on about 5 hours a week. SQL is likely to fall short.', achievable_by_target: ['A working API'], beyond_deadline: [],
 milestones: [
  { key: 'm1', name: 'Build a Python API', start_date: '2030-01-09', target_date: '2030-01-20', outcome: 'A small API running locally.', gap_names: ['Python'], estimated_minutes: 240, status: 'in_progress', tasks_total: 4, tasks_completed: 1 },
  { key: 'm2', name: 'Query data', start_date: '2030-01-21', target_date: '2030-02-03', outcome: 'A report built from SQL.', gap_names: ['SQL'], estimated_minutes: 300, status: 'upcoming', tasks_total: 0, tasks_completed: 0 },
 ],
 expectations: [
  { gap_id: 'python', name: 'Python', priority: 1, baseline: 3, projected: 6, target: 6, baseline_summary: 'Writes scripts.', target_summary: 'Builds services.', coverage: 1, closes: true, needed_minutes: 360, beyond_minutes: 0 },
  { gap_id: 'sql', name: 'SQL', priority: 2, baseline: 2, projected: 3.5, target: 5, baseline_summary: 'Basic queries.', target_summary: 'Joins and tuning.', coverage: 0.5, closes: false, needed_minutes: 240, beyond_minutes: 0 },
 ],
 time: { budget_minutes_per_week: 300, needed_minutes: 600, available_minutes: 480, blocked_minutes: 0, shortfall_minutes: 120, extra_minutes_per_week: 75, recommended_minutes_per_week: 375, short_gap_names: ['SQL'], recommendation: 'About 1 hour 15 minutes more a week, 6 hours 15 minutes in all, would let you reach the target in SQL.' },
 weeks: [week('2030-01-07', { end_date: '2030-01-13', planned: true, status: 'planned', minutes: 90, tasks_total: 2, tasks_completed: 1 }), week('2030-01-14'), week('2030-01-21')],
 ...changes,
});
const firstWeek: FirstWeek = { week_start: '2030-01-07', status: 'planned', attempts: 1, outline_id: 'outline-1' };
const show = (overrides: Partial<Planner> = {}) => {
 const plan = roadmap();
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), first_week: firstWeek, overview: overview(), ...overrides }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 return render(<RoadmapPlanner />);
};
const nav = () => screen.findByRole('navigation', { name: 'Roadmap views' });
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Roadmap views' })).getByRole('button', { name });

beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); window.localStorage.clear(); });
afterEach(() => vi.restoreAllMocks());

it('puts Overview last in the tab bar', async () => {
 show();
 const buttons = within(await nav()).getAllByRole('button').map(button => button.textContent);
 expect(buttons[buttons.length - 1]).toBe('Overview');
});

it('opens the Overview the first time a plan is seen after its first week is planned, and not again', async () => {
 const first = show();
 expect(await screen.findByRole('heading', { name: /Where you are likely to be on/ })).toBeVisible();
 expect(tab('Overview')).toHaveAttribute('aria-current', 'page');
 await waitFor(() => expect(window.localStorage.length).toBe(1));
 first.unmount();
 window.history.replaceState({}, '', '/roadmap');
 show();
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
 expect(screen.queryByRole('heading', { name: /Where you are likely to be on/ })).toBeNull();
});

it('keeps an explicit view in the address and leaves the Overview unseen', async () => {
 window.history.replaceState({}, '', '/roadmap?view=month');
 show();
 await nav();
 expect(tab('Month')).toHaveAttribute('aria-current', 'page');
 expect(window.localStorage.length).toBe(0);
});

it('opens normally when the browser storage cannot be read', async () => {
 vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
 vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
 show();
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('does not open the Overview without a planned first week or without an overview', async () => {
 show({ first_week: null });
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
 cleanup();
 window.localStorage.clear();
 show({ overview: null });
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('shows the Overview from its tab and records it in the address', async () => {
 window.localStorage.setItem('elo:roadmap-overview-shown:plan1', '1');
 show();
 fireEvent.click(within(await nav()).getByRole('button', { name: 'Overview' }));
 expect(await screen.findByRole('region', { name: /Where you are likely to be on/ })).toBeVisible();
 expect(window.location.search).toContain('view=overview');
});

it('shows milestones, skill expectations, the time recommendation and the weekly outline', () => {
 const open = vi.fn();
 render(<Overview overview={overview()} today="2030-01-09" openSettings={open} />);
 expect(screen.getByText(/SQL is likely to fall short/)).toBeVisible();
 const milestones = screen.getByRole('region', { name: 'Milestones' });
 expect(within(milestones).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual(['Build a Python API', 'Query data']);
 expect(within(milestones).getByText('In progress')).toBeVisible();
 expect(within(milestones).getByText(/1 of 4 tasks done/)).toBeVisible();
 const skills = screen.getByRole('region', { name: /What you can reach/ });
 expect(within(skills).getByRole('img', { name: /Python: now 3.0, likely about 6.0 by 6 Feb, target 6.0, on track/ })).toBeVisible();
 expect(within(skills).getByRole('img', { name: /SQL: now 2.0, likely about 3.5 by 6 Feb, target 5.0, likely to fall short/ })).toBeVisible();
 expect(within(skills).getByText('Likely to fall short')).toBeVisible();
 const time = screen.getByRole('region', { name: 'More study time would help' });
 expect(within(time).getByText(/About 1 hour 15 minutes more a week/)).toBeVisible();
 expect(within(time).getByText('10 hours')).toBeVisible();
 fireEvent.click(within(time).getByRole('button', { name: 'Change study time' }));
 expect(open).toHaveBeenCalledOnce();
 const weeks = screen.getByRole('region', { name: 'Week by week' });
 expect(within(weeks).getAllByRole('listitem').length).toBe(3);
 expect(within(weeks).getByText('Objective 2030-01-07')).toBeVisible();
 expect(within(weeks).getByText('Tasks planned')).toBeVisible();
 expect(within(weeks).getAllByText('Outline only').length).toBe(2);
 expect(within(weeks).getByText('This week')).toBeVisible();
});

it('shows the daily hours that blocked-out time leaves no room for, only when there are some', () => {
 const first = render(<Overview overview={overview()} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.queryByText('Blocked-out time takes')).toBeNull();
 first.unmount();
 render(<Overview overview={overview({ time: { ...overview().time, blocked_minutes: 150 } })} today="2030-01-09" openSettings={vi.fn()} />);
 const time = screen.getByRole('region', { name: 'More study time would help' });
 expect(within(time).getByText('Blocked-out time takes').nextElementSibling).toHaveTextContent('2 hours 30 minutes');
});

it('shows no time callout when the study time covers the plan', () => {
 const time = { ...overview().time, shortfall_minutes: 0, extra_minutes_per_week: null, recommended_minutes_per_week: null, recommendation: null, short_gap_names: [] };
 render(<Overview overview={overview({ time })} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.queryByRole('button', { name: 'Change study time' })).toBeNull();
 expect(screen.getByText(/covers what the plan asks for/)).toBeVisible();
});

it('offers every week of a long outline behind a toggle', () => {
 const weeks = Array.from({ length: 20 }, (_, index) => week(`2030-02-${String(index + 1).padStart(2, '0')}`));
 render(<Overview overview={overview({ weeks })} today="2030-01-09" openSettings={vi.fn()} />);
 const list = screen.getByRole('region', { name: 'Week by week' });
 expect(within(list).getAllByRole('listitem').length).toBe(12);
 fireEvent.click(within(list).getByRole('button', { name: 'Show all 20 weeks' }));
 expect(within(list).getAllByRole('listitem').length).toBe(20);
});

it('explains each empty part instead of leaving it blank', () => {
 const time = { ...overview().time, shortfall_minutes: 0 };
 render(<Overview overview={overview({ milestones: [], expectations: [], weeks: [], achievable_by_target: [], time })} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.getByText('Skill targets are not available for this roadmap.')).toBeVisible();
 expect(screen.getByText('This roadmap has no milestones.')).toBeVisible();
 expect(screen.getByText('No weekly outline is available for this roadmap.')).toBeVisible();
});

it('waits for the roadmap when there is no overview yet', () => {
 render(<Overview overview={null} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.getByText('Your overview appears once your roadmap and its first week are ready.')).toBeVisible();
});
