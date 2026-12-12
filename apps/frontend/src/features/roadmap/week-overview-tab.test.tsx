import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import { RoadmapViews } from './roadmap-views';
import type { RoadmapActions } from './day-list';
import type { FirstWeek, Planner, WeekSummary } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const summary = (blockId = 'block-1'): WeekSummary => ({
 block_id: blockId, week_start: '2030-01-07', start_date: '2030-01-07', end_date: '2030-01-13', focus: 'Ship a tested Python endpoint.', skills: ['Python'],
 planned_minutes: 120, budget_minutes: 300, tasks_total: 2, study_days: 2, rest_days: 5, last_week: null,
 skills_projection: [], priorities: [], carried: { minutes: 0, tasks: [] }, added: { tasks: 2, minutes: 120, categories: [{ category: 'practice', tasks: 2 }] },
 daily_limit_minutes: null, days: [{ date: '2030-01-07', new_minutes: 60, carried_minutes: 0 }],
 trackers: { longest_session_minutes: { value: 60, previous: null }, days_over_limit: { value: 0, previous: null }, new_tasks: { value: 2, previous: null } },
 history: [{ week_start: '2030-01-07', tasks: 2, completed: 0, rescheduled: 0, not_done: 0, to_do: 1, current: true }],
});
const firstWeek: FirstWeek = { week_start: '2030-01-07', status: 'planned', attempts: 1, outline_id: 'outline-1' };
const seen = (blockId: string) => window.localStorage.getItem(`elo:week-overview-shown:${blockId}`);
const nav = () => screen.findByRole('navigation', { name: 'Roadmap views' });
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Roadmap views' })).getByRole('button', { name });
const show = (overrides: Partial<Planner> = {}) => {
 const plan = roadmap();
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), week_summary: summary(), ...overrides }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 return render(<RoadmapPlanner />);
};

beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('places Week overview between Month and Progress', async () => {
 show();
 const labels = within(await nav()).getAllByRole('button').map(button => button.textContent);
 expect(labels).toEqual(['Today', 'Week', 'Month', 'Week overview', 'Progress', 'Backlog0', 'Overview']);
});

it('opens the Week overview once for a block and remembers it', async () => {
 const first = show();
 expect(await screen.findByRole('heading', { name: 'Ship a tested Python endpoint.' })).toBeVisible();
 expect(tab('Week overview')).toHaveAttribute('aria-current', 'page');
 await waitFor(() => expect(seen('block-1')).toBe('1'));
 first.unmount();
 window.history.replaceState({}, '', '/roadmap');
 show();
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('shows the Week overview from its tab and puts it in the address', async () => {
 window.localStorage.setItem('elo:week-overview-shown:block-1', '1');
 show();
 fireEvent.click(within(await nav()).getByRole('button', { name: 'Week overview' }));
 expect(await screen.findByRole('heading', { name: 'Week of 7–13 Jan' })).toBeVisible();
 expect(window.location.search).toContain('view=week-overview');
});

it('opens from the address and leaves an explicit view alone', async () => {
 window.history.replaceState({}, '', '/roadmap?view=week-overview');
 show();
 expect(await screen.findByRole('heading', { name: 'Week of 7–13 Jan' })).toBeVisible();
 cleanup();
 window.history.replaceState({}, '', '/roadmap?view=month');
 show();
 await nav();
 expect(tab('Month')).toHaveAttribute('aria-current', 'page');
 expect(seen('block-1')).toBeNull();
});

it('shows an empty state and stays on Today when no week is summarised', async () => {
 show({ week_summary: null });
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
 fireEvent.click(tab('Week overview'));
 expect(await screen.findByText('Your week overview appears once a week is planned.')).toBeVisible();
});

it('lets the first-landing Overview win and still marks the block as shown', async () => {
 show({ first_week: firstWeek, overview: { target_date: '2030-02-06', summary: '', achievable_by_target: [], beyond_deadline: [], readiness: 0.5, interview_date: null, milestones: [], expectations: [], syllabus: [], time: { budget_minutes_per_week: 300, budget_minutes_per_day: 60, recommended_minutes_per_day: null, needed_minutes: 0, available_minutes: 0, blocked_minutes: 0, shortfall_minutes: 0, extra_minutes_per_week: null, recommended_minutes_per_week: null, short_gap_names: [], recommendation: null }, weeks: [] } });
 await nav();
 await waitFor(() => expect(tab('Overview')).toHaveAttribute('aria-current', 'page'));
 await waitFor(() => expect(seen('block-1')).toBe('1'));
 expect(tab('Week overview')).not.toHaveAttribute('aria-current');
});

it('opens again when a new week is accepted while the page is open, even after another tab was chosen', async () => {
 const plan = roadmap();
 const props = (week: WeekSummary | null) => ({ plan, review: review(plan), planner: planner({ active: plan, active_review: review(plan), week_summary: week }), goal: 'Backend developer', version: 1, frozen: false, updates: 0, buyWeek: vi.fn(), openSettings: vi.fn(), actions: {} as RoadmapActions });
 window.localStorage.setItem('elo:week-overview-shown:block-1', '1');
 const view = render(<RoadmapViews {...props(summary('block-1'))} />);
 fireEvent.click(tab('Month'));
 expect(tab('Month')).toHaveAttribute('aria-current', 'page');
 view.rerender(<RoadmapViews {...props(summary('block-1'))} />);
 expect(tab('Month')).toHaveAttribute('aria-current', 'page');
 view.rerender(<RoadmapViews {...props(summary('block-2'))} />);
 await waitFor(() => expect(tab('Week overview')).toHaveAttribute('aria-current', 'page'));
 expect(seen('block-2')).toBe('1');
 fireEvent.click(tab('Today'));
 view.rerender(<RoadmapViews {...props(summary('block-2'))} />);
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('never auto-opens when browser storage cannot be read', async () => {
 vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
 vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
 show();
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});
