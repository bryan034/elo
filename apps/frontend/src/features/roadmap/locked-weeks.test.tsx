import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Overview } from './overview';
import { addDays } from './roadmap-calendar';
import { weekLock, weekRuns } from './roadmap-day';
import { RoadmapPlanner } from './roadmap-planner';
import type { PlanOverview, Session } from './types';
import { config, planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
const openPremium = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ id: 'owner', account_type: 'free' }));
vi.mock('@/lib/api/premium', async original => ({ ...await original<typeof import('@/lib/api/premium')>(), openPremium }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const week = (start: string, locked: boolean): PlanOverview['weeks'][number] => ({ week_start: start, start_date: start, end_date: addDays(start, 6), objective: locked ? '' : 'Build an endpoint', expected_outcome: '', topic: '', minutes: 120, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: null, gap_names: [], covers: [], locked, tasks_total: 0, tasks_completed: 0 });
const starts = ['2030-01-07', '2030-01-14', '2030-01-21', '2030-01-28', '2030-02-04', '2030-02-11', '2030-02-18', '2030-02-25'];
const overview = (open: number[] = [0, 1]): PlanOverview => ({
 target_date: '2030-03-03', interview_date: null, readiness: 1, summary: '', achievable_by_target: [], beyond_deadline: [], milestones: [], expectations: [],
 time: { budget_minutes_per_week: 300, budget_minutes_per_day: 45, recommended_minutes_per_day: null, needed_minutes: 0, available_minutes: 0, blocked_minutes: 0, shortfall_minutes: 0, extra_minutes_per_week: null, recommended_minutes_per_week: null, short_gap_names: [], recommendation: null },
 weeks: starts.map((start, index) => week(start, !open.includes(index))),
 syllabus: [
  { gap_id: 'python', name: 'Python', kind: 'job_skill', first_week: 0, last_week: 3, status: 'on_track' },
  { gap_id: 'sql', name: 'SQL', kind: 'job_skill', first_week: 2, last_week: 3, status: 'behind' },
 ],
});
const session = (id: string, date: string, title: string): Session => ({ id, task_id: `t-${id}`, title, instructions: title, completion_criterion: 'Done.', date, start_time: '09:00', duration_minutes: 60, status: 'scheduled', missed: false, origin: 'generated', kind: 'study', milestone_key: 'm1', skills: [] });
const sessions = [session('open', '2030-01-09', 'Write the handler.'), session('hidden', '2030-01-23', 'Ship the locked demo.'), session('planned', '2030-02-05', 'Review the planned week.')];

function show(address: string, { type = 'free', open, startDay = 0 }: { type?: string; open?: number[]; startDay?: number } = {}) {
 account.account_type = type;
 window.history.replaceState({}, '', `/roadmap?${address}`);
 const plan = roadmap({ assignments: [], config: config({ target_date: '2030-03-03', week_start_day: startDay, blackouts: [] }), milestones: [{ ...roadmap().milestones[0], projected_start: '2030-01-09', projected_end: '2030-03-03' }] });
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: sessions, overview: overview(open), weeks: [{ week_start: '2030-01-21', objective: 'Locked goal', expected_outcome: 'Locked outcome', estimated_minutes: 60, milestone_key: 'm1', gap_ids: ['python'] }] }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 return render(<RoadmapPlanner />);
}
const upgrade = (weeks: string) => `${weeks} a Premium feature. Upgrade to Premium`;

beforeEach(() => { api.mockReset(); openPremium.mockReset(); window.localStorage.clear(); });

it('locks only the dates inside locked weeks, and none on Premium', () => {
 const free = weekLock(overview([0, 1, 4]), false);
 expect(['2030-01-06', '2030-01-20', '2030-01-21', '2030-02-05', '2030-03-04'].map(free)).toEqual([null, null, 3, null, null]);
 expect(weekLock(overview(), true)('2030-01-21')).toBeNull();
 expect(weekRuns([null, 2, 3, null, 5])).toEqual([{ from: 1, to: 2, firstWeek: 2, lastWeek: 3 }, { from: 4, to: 4, firstWeek: 5, lastWeek: 5 }]);
});

it('blurs the locked Gantt columns under one upgrade overlay and keeps locked weeks out of bar labels', () => {
 const { container } = render(<Overview overview={overview()} today="2030-01-09" openSettings={vi.fn()} />);
 const chart = screen.getByRole('region', { name: 'Task breakdown' });
 const overlay = within(chart).getByRole('button', { name: upgrade('Weeks 3–8 are') });
 expect(overlay).toHaveTextContent('Upgrade to Premium');
 expect(overlay.style.gridColumn).toBe('4 / 10');
 expect([...container.querySelectorAll('.ov-g-head .locked')].map(cell => cell.textContent)).toEqual(['W3', 'W4', 'W5', 'W6', 'W7', 'W8']);
 expect(container.querySelectorAll('.ov-g-cell.locked')).toHaveLength(12);
 expect(container.querySelectorAll('.ov-g-bar.locked')).toHaveLength(2);
 expect(within(chart).getByRole('img', { name: 'Python: weeks 1–2 (7 Jan – 20 Jan). Job skill. On track. Other weeks are Premium.' })).toBeInTheDocument();
 expect(within(chart).getByRole('img', { name: 'SQL: Premium weeks only.' })).toBeInTheDocument();
 fireEvent.click(overlay);
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('draws no Gantt lock when every week is open', () => {
 const { container } = render(<Overview overview={overview([0, 1, 2, 3, 4, 5, 6, 7])} today="2030-01-09" openSettings={vi.fn()} />);
 expect(container.querySelector('.rv-lock, .ov-gantt .locked')).toBeNull();
});

it('replaces a locked day in Today with the upgrade preview and offers no task or add action', async () => {
 show('view=day&date=2030-01-23');
 const preview = await screen.findByRole('button', { name: upgrade('Week 3 is') });
 expect(screen.queryByText('Ship the locked demo.')).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Add a task' })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Wed 23 Jan: Premium. Show this day’s to-do list.' })).toBeVisible();
 fireEvent.click(preview);
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
 fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
 expect(screen.queryByRole('button', { name: /a Premium feature/ })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Add a task' })).toBeVisible();
});

it('locks a whole week in the Week view without its brief, tasks or slot creation', async () => {
 const { container } = show('view=week&date=2030-01-23');
 const overlay = await screen.findByRole('button', { name: upgrade('Week 3 is') });
 expect(overlay.parentElement!.style.gridColumn).toBe('2 / 9');
 expect(screen.queryByRole('button', { name: /Ship the locked demo/ })).not.toBeInTheDocument();
 expect(screen.queryByText('Locked outcome')).not.toBeInTheDocument();
 expect(screen.queryByText(/Locked goal/)).not.toBeInTheDocument();
 expect(container.querySelector('.rv-cal-body.open')).toBeNull();
 expect(screen.getByRole('button', { name: 'Open Wed, 23 Jan 2030 in Today' })).toBeVisible();
 fireEvent.click(overlay);
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('locks only the locked day columns when a week straddles the lock', async () => {
 const { container } = show('view=week&date=2030-01-17', { startDay: 3 });
 const overlay = await screen.findByRole('button', { name: upgrade('Week 3 is') });
 expect(overlay.parentElement!.style.gridColumn).toBe('6 / 9');
 expect(container.querySelectorAll('.rv-cal-body.open')).toHaveLength(4);
 expect([...container.querySelectorAll('.rv-cal-blur')]).toHaveLength(3);
});

it('blurs locked days in the Month view and still opens tasks on open days', async () => {
 const { container } = show('view=month&date=2030-01-09');
 const overlay = await screen.findByRole('button', { name: upgrade('Weeks 3–4 are') });
 expect(screen.queryByRole('region', { name: 'This month requires Premium' })).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: /Ship the locked demo/ })).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Open Wed, 23 Jan 2030 in Today' })).not.toBeInTheDocument();
 expect(container.querySelectorAll('.rv-cell.locked')).toHaveLength(14);
 fireEvent.click(overlay);
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
 fireEvent.click(screen.getByRole('button', { name: /Details: Write the handler/ }));
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
});

it('keeps a planned week in a future month open', async () => {
 show('view=month&date=2030-02-01', { open: [0, 1, 4] });
 const task = await screen.findByRole('button', { name: /Details: Review the planned week/ });
 expect(screen.queryByRole('region', { name: 'This month requires Premium' })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: upgrade('Weeks 6–8 are') })).toBeVisible();
 fireEvent.click(task);
 expect(screen.getByRole('dialog', { name: 'Review the planned week.' })).toBeVisible();
});

it('shows the month upgrade panel when every day of the month is locked', async () => {
 const { container } = show('view=month&date=2030-02-01');
 const panel = await screen.findByRole('region', { name: 'This month requires Premium' });
 expect(container.querySelector('.rv-month-scroll')).toHaveAttribute('inert');
 expect(container.querySelector('.rv-lock')).toBeNull();
 fireEvent.click(within(panel).getByRole('button', { name: 'Upgrade to Premium' }));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('locks nothing for Premium accounts in any calendar view', async () => {
 for (const [address, task] of [['view=day&date=2030-01-23', 'Ship the locked demo.'], ['view=week&date=2030-01-23', /Ship the locked demo/], ['view=month&date=2030-01-09', /Details: Ship the locked demo/]] as const) {
  const { container } = show(address, { type: 'premium' });
  expect(await screen.findByRole('button', { name: task })).toBeVisible();
  expect(container.querySelector('.rv-lock, .ov-wk.locked, .rv-cell.locked')).toBeNull();
  cleanup();
 }
});
