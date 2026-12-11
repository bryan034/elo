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
const manual: Session = { ...session('manual', '2030-01-23', 'Read my notes.'), origin: 'user', milestone_key: null };
const sessions = [manual, session('open', '2030-01-09', 'Write the handler.'), session('hidden', '2030-01-23', 'Ship the locked demo.'), session('planned', '2030-02-05', 'Review the planned week.')];

function show(address: string, { type = 'free', open, startDay = 0, extraSessions = [] }: { type?: string; open?: number[]; startDay?: number; extraSessions?: Session[] } = {}) {
 account.account_type = type;
 window.history.replaceState({}, '', `/roadmap?${address}`);
 const plan = roadmap({ assignments: [], config: config({ target_date: '2030-03-03', week_start_day: startDay, blackouts: [] }), milestones: [{ ...roadmap().milestones[0], projected_start: '2030-01-09', projected_end: '2030-03-03' }] });
 const projected = type === 'premium' ? sessions : sessions.filter(item => item.id !== 'hidden');
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: [...projected, ...extraSessions], overview: overview(open), weeks: [{ week_start: '2030-01-21', objective: 'Locked goal', expected_outcome: 'Locked outcome', estimated_minutes: 60, milestone_key: 'm1', gap_ids: ['python'] }] }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 return render(<RoadmapPlanner />);
}
const upgrade = (root: HTMLElement, name: string) => within(within(root).getByRole('group', { name })).getByRole('button', { name: 'View Pip’s curated plan for you' });

beforeEach(() => { api.mockReset(); openPremium.mockReset(); window.localStorage.clear(); });

it('locks only the dates inside locked weeks, and none on Premium', () => {
 const free = weekLock(overview([0, 1, 4]), false);
 expect(['2030-01-06', '2030-01-20', '2030-01-21', '2030-02-05', '2030-03-04'].map(free)).toEqual([null, null, 3, null, null]);
 expect(weekLock(overview(), true)('2030-01-21')).toBeNull();
 expect(weekRuns([null, 2, 3, null, 5])).toEqual([{ from: 1, to: 2, firstWeek: 2, lastWeek: 3 }, { from: 4, to: 4, firstWeek: 5, lastWeek: 5 }]);
});

it('draws a strongly frosted Gantt with label-only rows and no locked bar geometry', () => {
 const base = overview();
 const schedule = { ...base, syllabus: [...base.syllabus, { gap_id: 'excel', name: 'Excel', kind: 'job_skill', first_week: -1, last_week: -1, status: 'on_track' }] } satisfies PlanOverview;
 const { container } = render(<Overview overview={schedule} today="2030-01-09" openSettings={vi.fn()} />);
 const chart = screen.getByRole('region', { name: 'Task breakdown' });
 const group = within(chart).getByRole('group', { name: 'Weeks 3–8 require Premium' });
 expect(group).toHaveStyle({ gridColumn: '4 / 10' });
 expect(group).toHaveAttribute('data-frost', 'strong');
 expect(within(chart).getByRole('img', { name: 'Python: weeks 1–2 (7 Jan – 20 Jan). Job skill. On track.' })).toBeInTheDocument();
 expect(within(chart).getByText('Excel')).toBeVisible();
 expect(within(chart).queryByRole('img', { name: /Excel/ })).not.toBeInTheDocument();
 expect(chart).not.toHaveTextContent('SQL');
 expect(chart).not.toHaveTextContent('W3');
 expect(container.querySelectorAll('.ov-g-bar')).toHaveLength(1);
 fireEvent.click(upgrade(chart, 'Weeks 3–8 require Premium'));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('draws no Gantt lock when every week is open', () => {
 const { container } = render(<Overview overview={overview([0, 1, 2, 3, 4, 5, 6, 7])} today="2030-01-09" openSettings={vi.fn()} />);
 expect(container.querySelector('.pip-plan-lock')).toBeNull();
});

it('keeps manual task details, timer and creation available in Today on a locked date', async () => {
 show('view=day&date=2030-01-23&task=manual');
 const dialog = await screen.findByRole('dialog', { name: 'Read my notes.' });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Start timer' }));
 expect(within(dialog).getByRole('button', { name: /Pause timer/ })).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 expect(screen.queryByText('Ship the locked demo.')).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: /Wed 23 Jan: Pip’s plan requires Premium.*0 of 1 task done/ })).toBeVisible();
 fireEvent.click(upgrade(document.body, 'Week 3 requires Premium'));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
 fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
 expect(screen.getByRole('dialog', { name: 'New task' })).toBeVisible();
});

it('keeps an entitled generated task the service returned on a locked date', async () => {
 show('view=day&date=2030-01-23&task=carried', { extraSessions: [session('carried', '2030-01-23', 'Finish the starter task.')] });
 expect(await screen.findByRole('dialog', { name: 'Finish the starter task.' })).toBeVisible();
 expect(upgrade(document.body, 'Week 3 requires Premium')).toBeVisible();
});

it('shows a shared preview in a locked week alongside the manual task and open slots', async () => {
 const { container } = show('view=week&date=2030-01-23');
 const tile = await screen.findByRole('button', { name: /Read my notes/ });
 const button = upgrade(document.body, 'Week 3 requires Premium');
 expect(button.closest('.pip-plan-lock')).toHaveStyle({ gridColumn: '2 / 9' });
 expect(button.closest('.pip-plan-lock')).toHaveAttribute('data-frost', 'light');
 expect(screen.queryByRole('button', { name: /Ship the locked demo/ })).not.toBeInTheDocument();
 expect(screen.queryByText(/Locked outcome|Locked goal/)).not.toBeInTheDocument();
 expect(container.querySelectorAll('.rv-cal-body.open')).toHaveLength(7);
 expect(screen.getByRole('button', { name: 'Open Wed, 23 Jan 2030 in Today' })).toBeVisible();
 fireEvent.click(tile);
 expect(screen.getByRole('dialog', { name: 'Read my notes.' })).toBeVisible();
});

it('places a preview over the locked date range when a week straddles the lock', async () => {
 const { container } = show('view=week&date=2030-01-17', { startDay: 3 });
 await screen.findByRole('group', { name: 'Week 3 requires Premium' });
 const button = upgrade(document.body, 'Week 3 requires Premium');
 expect(button.closest('.pip-plan-lock')).toHaveStyle({ gridColumn: '6 / 9' });
 expect(container.querySelectorAll('.rv-cal-body.open')).toHaveLength(7);
});

it('keeps manual tasks and the date link in a locked Month cell', async () => {
 const { container } = show('view=month&date=2030-01-09');
 await screen.findByRole('group', { name: 'Weeks 3–4 require Premium' });
 expect(screen.queryByRole('button', { name: /Ship the locked demo/ })).not.toBeInTheDocument();
 expect(container.querySelectorAll('.rv-cell.locked')).toHaveLength(14);
 fireEvent.click(upgrade(document.body, 'Weeks 3–4 require Premium'));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
 fireEvent.click(screen.getByRole('button', { name: /Details: Read my notes/ }));
 expect(screen.getByRole('dialog', { name: 'Read my notes.' })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Close' }));
 fireEvent.click(screen.getByRole('button', { name: 'Open Wed, 23 Jan 2030 in Today' }));
 expect(screen.getByRole('button', { name: 'Read my notes.' })).toBeVisible();
});

it('gives a locked range that starts mid-row one Month lock', async () => {
 show('view=month&date=2030-01-09', { startDay: 3 });
 const lock = await screen.findByRole('group', { name: 'Weeks 3–5 require Premium' });
 expect(lock).toHaveStyle({ gridColumn: '1 / -1' });
 expect(screen.getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(1);
});

it('keeps a planned week in a future month open', async () => {
 show('view=month&date=2030-02-01', { open: [0, 1, 4] });
 const task = await screen.findByRole('button', { name: /Details: Review the planned week/ });
 expect(screen.queryByRole('group', { name: 'This month’s curated plan requires Premium' })).not.toBeInTheDocument();
 expect(upgrade(document.body, 'Weeks 6–8 require Premium')).toBeVisible();
 fireEvent.click(task);
 expect(screen.getByRole('dialog', { name: 'Review the planned week.' })).toBeVisible();
});

it('shows the month upgrade panel when every day of the month is locked', async () => {
 const { container } = show('view=month&date=2030-02-01');
 await screen.findByRole('group', { name: 'This month’s curated plan requires Premium' });
 expect(container.querySelector('.rv-month-scroll')).not.toHaveAttribute('inert');
 expect(screen.getByRole('button', { name: 'Open Tue, 5 Feb 2030 in Today' })).toBeEnabled();
 fireEvent.click(upgrade(document.body, 'This month’s curated plan requires Premium'));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('locks nothing for Premium accounts in any calendar view', async () => {
 for (const [address, task] of [['view=day&date=2030-01-23', 'Ship the locked demo.'], ['view=week&date=2030-01-23', /Ship the locked demo/], ['view=month&date=2030-01-09', /Details: Ship the locked demo/]] as const) {
  const { container } = show(address, { type: 'premium' });
  expect(await screen.findByRole('button', { name: task })).toBeVisible();
  expect(container.querySelector('.pip-plan-lock, .rv-cell.locked')).toBeNull();
  cleanup();
 }
});

const stage = (id: string, title: string, projected_start: string, projected_end: string, checkpointDate: string) => ({ ...roadmap().milestones[0], id, key: id, title, demonstrable_outcome: title && `Show ${title}`, projected_start, projected_end, checkpoints: [{ key: `${id}-check`, title: '', date: checkpointDate, reached_at: null }] });
function showMilestones(milestones: ReturnType<typeof stage>[]) {
 account.account_type = 'free';
 window.history.replaceState({}, '', '/roadmap?view=milestones');
 const plan = roadmap({ assignments: [], config: config({ target_date: '2030-03-03' }), milestones });
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), overview: overview() }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 return render(<RoadmapPlanner />);
}

it('merges consecutive locked milestones into one card and drops the locks inside visible ones', async () => {
 const { container } = showMilestones([
  stage('m1', 'Build a Python API', '2030-01-07', '2030-01-27', '2030-01-25'),
  stage('m2', '', '2030-01-28', '2030-02-10', '2030-02-08'),
  stage('m3', '', '2030-02-11', '2030-02-24', '2030-02-22'),
  stage('m4', '', '2030-02-25', '2030-03-03', '2030-03-01'),
 ]);
 const list = (await screen.findByRole('region', { name: 'Milestones 2–4' })).parentElement!;
 expect(within(list).getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(1);
 expect(upgrade(list, 'Milestones 2–4 require Premium')).toBeVisible();
 expect(container.querySelectorAll('.rv-ms')).toHaveLength(2);
 expect(within(list).queryByText('Checkpoints')).toBeNull();
 expect(container.querySelectorAll('.rv-route li.stop')).toHaveLength(5);
});

it('keeps exactly one checkpoint lock when every milestone is visible', async () => {
 showMilestones([
  stage('m1', 'Build a Python API', '2030-01-07', '2030-01-27', '2030-01-25'),
  stage('m2', 'Write a SQL report', '2030-01-28', '2030-03-03', '2030-02-08'),
 ]);
 const list = (await screen.findByRole('group', { name: 'More checkpoints require Premium' })).parentElement!;
 expect(list).toHaveClass('rv-ms-list');
 expect(within(list).getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(1);
});
