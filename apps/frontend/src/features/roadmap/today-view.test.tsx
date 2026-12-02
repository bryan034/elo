import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { PlannedRoadmap, Planner } from './types';
import { config, planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, evaluation: { freshness: 'current', processing: 'idle', reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const show = (plan: PlannedRoadmap = roadmap(), overrides: Partial<Planner> = {}) => {
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), ...overrides }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 render(<RoadmapPlanner />);
};
const withMissed = (overrides: Partial<PlannedRoadmap> = {}) => { const base = roadmap(); const first = base.assignments[0]; return roadmap({ assignments: [first, { ...first, id: 'a0', key: 'a0', date: '2030-01-08', task: 'Read the request docs.' }], ...overrides }); };
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Roadmap views' })).getByRole('button', { name });
const objective = { week_start: '2030-01-07', objective: 'Build an endpoint', expected_outcome: 'A test passes', estimated_minutes: 60, milestone_key: 'm1', gap_ids: ['python'] };
beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); });

it('offers Today, Week, Month, Progress and Backlog as tabs', async () => {
 show();
 const nav = await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(within(nav).getAllByRole('button').map(button => button.textContent)).toEqual(['Today', 'Week', 'Month', 'Progress', 'Backlog']);
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('shows the backlog as its own view from the Backlog tab', async () => {
 show(withMissed());
 fireEvent.click(await screen.findByRole('button', { name: 'Backlog' }));
 const backlog = screen.getByRole('region', { name: 'Backlog' });
 expect(within(backlog).getByRole('heading', { name: 'Backlog · 1' })).toBeVisible();
 expect(within(backlog).getByText('Read the request docs.')).toBeVisible();
 expect(tab('Backlog')).toHaveAttribute('aria-current', 'page');
 expect(window.location.search).toContain('view=backlog');
});

it('opens milestones from the address with Progress marked as the current tab', async () => {
 window.history.replaceState({}, '', '/roadmap?view=milestones');
 show();
 expect(await screen.findByRole('region', { name: 'Your route to Backend developer' })).toBeVisible();
 expect(tab('Progress')).toHaveAttribute('aria-current', 'page');
 expect(tab('Today')).not.toHaveAttribute('aria-current');
});

it('shows this week’s objective with its task, hour and done counts', async () => {
 show(roadmap(), { weeks: [objective, { ...objective, week_start: '2030-01-14', objective: 'Test edge cases' }] });
 const goal = await screen.findByRole('region', { name: 'This week’s goal' });
 expect(within(goal).getByText('Build an endpoint')).toBeVisible();
 expect(within(goal).queryByText('Test edge cases')).not.toBeInTheDocument();
 expect(goal).toHaveTextContent('Tasks1');
 expect(goal).toHaveTextContent('Hours1');
 expect(goal).toHaveTextContent('Done0');
 expect(within(goal).getByRole('progressbar', { name: 'Tasks done this week' })).toHaveAttribute('aria-valuenow', '0');
});

it('falls back to the current milestone when no week objective is set', async () => {
 show();
 const goal = await screen.findByRole('region', { name: 'This week’s goal' });
 expect(within(goal).getByText('Build a Python API')).toBeVisible();
});

it('shows the next checkpoint with its date and a link to all milestones', async () => {
 const base = roadmap();
 show(roadmap({ milestones: [{ ...base.milestones[0], checkpoints: [{ key: 'runs', title: 'The API runs locally', date: '2030-01-12', reached_at: null }] }] }));
 const card = await screen.findByRole('region', { name: 'Next checkpoint' });
 expect(within(card).getByText('The API runs locally')).toBeVisible();
 expect(within(card).getByText('By Sat, 12 Jan 2030')).toBeVisible();
 fireEvent.click(within(card).getByRole('button', { name: 'All milestones' }));
 expect(screen.getByRole('region', { name: 'Your route to Backend developer' })).toBeVisible();
 expect(tab('Progress')).toHaveAttribute('aria-current', 'page');
});

it('says one hour of room in the singular and hides the backlog button without missed sessions', async () => {
 show(roadmap({ config: config({ weekly_minutes: 120 }) }));
 const room = await screen.findByRole('region', { name: 'Room this week' });
 expect(room).toHaveTextContent('1 hour left of your 2-hour budget');
 expect(within(room).queryByRole('button', { name: 'Fill the gap with backlog' })).not.toBeInTheDocument();
});

it('says hours of room in the plural and offers to fill the gap from the backlog', async () => {
 show(withMissed());
 const room = await screen.findByRole('region', { name: 'Room this week' });
 expect(room).toHaveTextContent('3 hours left of your 5-hour budget');
 expect(within(room).getByRole('button', { name: 'Fill the gap with backlog' })).toBeVisible();
});

it('asks for a weekly budget when none is set', async () => {
 show(roadmap({ config: config({ weekly_minutes: null }) }));
 const room = await screen.findByRole('region', { name: 'Room this week' });
 expect(room).toHaveTextContent('Set a weekly study budget in Plan settings to see how much room is left.');
});
