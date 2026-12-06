import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { Session, WeekPreview, Workspace } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
const evaluationApi = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => profile }));
const profile = { account: { id: 'owner' }, token: 'synthetic' };
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: evaluationApi }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const gains = [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python', points: 0.2 }, { name: 'FastAPI', points: 0.15 }];
const session = (fields: Partial<Session> = {}): Session => ({ id: 's1', task_id: 't1', title: 'Build an expense tracker.', instructions: 'Build it.', completion_criterion: 'The tests pass.', date: '2030-01-09', start_time: '19:00', duration_minutes: 60, status: 'scheduled', missed: false, origin: 'generated', kind: 'study', milestone_key: 'm1', skills: [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python' }, { name: 'Git' }], skill_gains: gains, ...fields });
const withSessions = (...sessions: Session[]) => { const plan = roadmap({ assignments: [] }); return workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: sessions }) }); };
function serve(state: Workspace, status: () => Promise<Workspace> = async () => state) {
 api.mockImplementation((path: string) => path === '/planner/tasks/status' ? status() : path === '/planner/runway' ? Promise.resolve(state.planner.runway) : Promise.resolve(state));
}
const row = () => document.getElementById('row-s1')!;
const contextReads = () => evaluationApi.mock.calls.filter(call => call[0] === '/context').length;
const workspaceReads = () => api.mock.calls.filter(call => String(call[0]).startsWith('/workspace')).length;
beforeEach(() => {
 api.mockReset(); evaluationApi.mockReset(); window.history.replaceState({}, '', '/roadmap');
 evaluationApi.mockImplementation(async (path: string) => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } });
});

it('shows on the task row what finishing it adds to each skill, once per skill', async () => {
 serve(withSessions(session())); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: 'Mark done: Build an expense tracker.' });
 expect(within(row()).getByText('Python +0.2')).toBeVisible();
 expect(within(row()).getByText('FastAPI +0.15')).toBeVisible();
 expect(within(row()).getByText('adds 0.2 to Python when done')).toBeInTheDocument();
 expect(within(row()).getByText('adds 0.15 to FastAPI when done')).toBeInTheDocument();
 expect(within(row()).getByText('Git')).toBeVisible();
 expect(within(row()).queryByText('Python')).not.toBeInTheDocument();
});

it('keeps plain skill tags for a task the service sends no points for', async () => {
 serve(withSessions(session({ skill_gains: undefined }))); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: 'Mark done: Build an expense tracker.' });
 expect(within(row()).getByText('Python')).toBeVisible();
 expect(within(row()).queryByText(/when done/)).not.toBeInTheDocument();
});

it('shows the points beside Mark done in the task dialog, with the level they build on', async () => {
 serve(withSessions(session())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Build an expense tracker.' }));
 const gains = within(screen.getByRole('dialog', { name: 'Build an expense tracker.' })).getByRole('group', { name: 'Finishing this adds' });
 expect(gains).toHaveTextContent('Python +0.2');
 expect(gains).toHaveTextContent('FastAPI +0.15');
});

it('shows the points in the month and week details and in the backlog', async () => {
 serve(withSessions(session(), session({ id: 's2', task_id: 't2', title: 'Write the README.', date: '2030-01-08', missed: true, skills: [], skill_gains: [{ name: 'Technical writing', points: 0.05 }] }))); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 fireEvent.click(screen.getByRole('button', { name: /^Details: Build an expense tracker\./ }));
 const monthTask = screen.getByRole('dialog', { name: 'Build an expense tracker.' });
 expect(within(monthTask).getByRole('group', { name: 'Finishing this adds' })).toHaveTextContent('FastAPI +0.15');
 fireEvent.keyDown(monthTask, { key: 'Escape' });
 fireEvent.click(screen.getByRole('button', { name: 'Week' }));
 fireEvent.click(screen.getByRole('button', { name: /^Build an expense tracker\./ }));
 expect(within(screen.getByRole('dialog', { name: 'Build an expense tracker.' })).getByRole('group', { name: 'Finishing this adds' })).toHaveTextContent('FastAPI +0.15');
 fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 fireEvent.click(within(screen.getByRole('navigation', { name: 'Roadmap views' })).getByRole('button', { name: 'Backlog' }));
 expect(within(screen.getByRole('region', { name: 'Backlog' })).getByText('Technical writing +0.05')).toBeVisible();
});

it('shows the points of each task in the week preview before accepting', async () => {
 const week: WeekPreview = { id: 'week', week_start: '2030-01-07', start_date: '2030-01-09', end_exclusive: '2030-01-14', summary: 'Start with one API.', target: { weekly_minutes: 300, target_minutes: 60, shortfall_minutes: 0, reasons: [] }, carryover: [], objective_changes: [],
  tasks: [{ id: 't1', title: 'Build an expense tracker.', instructions: 'Build it.', completion_outcome: 'It runs.', skill_gains: gains, schedule: [{ date: '2030-01-09', start_time: '19:00', duration_minutes: 60 }] }, { id: 't2', title: 'Take a short check.', instructions: 'Answer.', completion_outcome: 'Answered.', skill_gains: null, schedule: [] }] };
 const plan = roadmap();
 serve(workspace({ planner: planner({ active: plan, active_review: review(plan), week_candidate: week }) })); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'View week' }));
 const preview = await screen.findByRole('region', { name: 'Review roadmap preview' });
 const [build, check] = preview.querySelectorAll<HTMLElement>('details.weekly-task > summary');
 expect(within(build).getByText('Python +0.2')).toBeVisible();
 expect(within(build).getByText('adds 0.15 to FastAPI when done')).toBeInTheDocument();
 expect(check).toHaveTextContent(/^Take a short check\.$/);
});

it.each([['ticking', 'scheduled', 'Mark done'], ['unticking', 'completed', 'Mark not done']] as const)('refreshes open comparisons after %s a task, without reading the roadmap again', async (_, status, action) => {
 serve(withSessions(session({ status })), async () => withSessions(session({ status: status === 'completed' ? 'scheduled' : 'completed' }))); render(<RoadmapPlanner />);
 const tick = await screen.findByRole('button', { name: `${action}: Build an expense tracker.` });
 await waitFor(() => expect(contextReads()).toBeGreaterThan(0));
 const before = contextReads(), reads = workspaceReads();
 fireEvent.click(tick);
 await waitFor(() => expect(contextReads()).toBe(before + 1));
 expect(workspaceReads()).toBe(reads);
});

it('refreshes comparisons only once a failed tick has been recovered', async () => {
 const status = vi.fn<() => Promise<Workspace>>()
  .mockRejectedValueOnce(new Error('Your plan could not be saved.'))
  .mockResolvedValueOnce(withSessions(session({ status: 'completed' })));
 serve(withSessions(session()), status); render(<RoadmapPlanner />);
 const tick = await screen.findByRole('button', { name: 'Mark done: Build an expense tracker.' });
 await waitFor(() => expect(contextReads()).toBeGreaterThan(0));
 const before = contextReads();
 fireEvent.click(tick);
 const alert = await screen.findByRole('alert');
 expect(contextReads()).toBe(before);
 fireEvent.click(within(alert).getByRole('button', { name: 'Recover saved change' }));
 await waitFor(() => expect(contextReads()).toBe(before + 1));
});
