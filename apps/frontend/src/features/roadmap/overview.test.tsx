import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Overview } from './overview';
import { RoadmapPlanner } from './roadmap-planner';
import { addDays } from './roadmap-calendar';
import type { FirstWeek, PlanOverview, Planner } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const week = (start: string, changes: Partial<PlanOverview['weeks'][number]> = {}): PlanOverview['weeks'][number] => ({ week_start: start, start_date: start, end_date: addDays(start, 6), objective: `Objective ${start}`, expected_outcome: `Outcome ${start}`, topic: `Topic ${start.slice(5)}`, minutes: 120, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: 'Build a Python API', gap_names: ['Python'], tasks_total: 0, tasks_completed: 0, ...changes });
const expectation = (name: string, changes: Partial<PlanOverview['expectations'][number]> = {}): PlanOverview['expectations'][number] => ({ gap_id: name.toLowerCase(), name, priority: 1, baseline: 2, projected: 4, target: 4, baseline_summary: '', target_summary: '', coverage: 1, closes: true, needed_minutes: 600, beyond_minutes: 0, planned_minutes: 600, status: 'on_track', kind: 'job_skill', ...changes });
const overview = (changes: Partial<PlanOverview> = {}): PlanOverview => ({
 target_date: '2030-02-06', summary: '', achievable_by_target: [], beyond_deadline: [], readiness: 0.72, interview_date: null,
 milestones: [],
 expectations: [
  expectation('Python', { priority: 1, baseline: 3, projected: 6, target: 6, planned_minutes: 2280, needed_minutes: 360 }),
  expectation('SQL', { priority: 2, baseline: 2, projected: 3.5, target: 5, coverage: 0.63, closes: false, status: 'at_risk', planned_minutes: 1200, needed_minutes: 840 }),
  expectation('Mock interviews', { priority: 3, baseline: null, projected: null, target: null, coverage: 0.9, kind: 'interview_preparation', planned_minutes: 600, needed_minutes: 120 }),
  expectation('JavaScript', { priority: 4, baseline: 1, projected: 2, target: 4, coverage: 0.41, closes: false, status: 'behind', planned_minutes: 300, needed_minutes: 1560 }),
 ],
 syllabus: [
  { gap_id: 'python', name: 'Python', kind: 'job_skill', first_week: 0, last_week: 1, status: 'on_track' },
  { gap_id: 'sql', name: 'SQL', kind: 'job_skill', first_week: 1, last_week: 2, status: 'at_risk' },
  { gap_id: 'mock interviews', name: 'Mock interviews', kind: 'interview_preparation', first_week: 2, last_week: 2, status: 'on_track' },
  { gap_id: 'javascript', name: 'JavaScript', kind: 'job_skill', first_week: 2, last_week: 2, status: 'behind' },
 ],
 time: { budget_minutes_per_week: 1470, budget_minutes_per_day: 210, recommended_minutes_per_day: 290, needed_minutes: 600, available_minutes: 480, blocked_minutes: 0, shortfall_minutes: 120, extra_minutes_per_week: 560, recommended_minutes_per_week: 2030, short_gap_names: ['SQL'], recommendation: null },
 weeks: [week('2030-01-07', { planned: true, status: 'planned', minutes: 90, tasks_total: 2, tasks_completed: 1 }), week('2030-01-14'), week('2030-01-21', { minutes: 0 })],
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
 expect(await screen.findByRole('heading', { name: 'More study time would help' })).toBeVisible();
 expect(tab('Overview')).toHaveAttribute('aria-current', 'page');
 await waitFor(() => expect(window.localStorage.length).toBe(1));
 first.unmount();
 window.history.replaceState({}, '', '/roadmap');
 show();
 await nav();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
 expect(screen.queryByRole('heading', { name: 'More study time would help' })).toBeNull();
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
 expect(await screen.findByRole('region', { name: 'More study time would help' })).toBeVisible();
 expect(window.location.search).toContain('view=overview');
});

const show$ = (changes: Partial<PlanOverview> = {}, openSettings = vi.fn()) => render(<Overview overview={overview(changes)} today="2030-01-09" openSettings={openSettings} />);
const noShortfall = () => ({ time: { ...overview().time, shortfall_minutes: 0, extra_minutes_per_week: null, recommended_minutes_per_week: null, recommended_minutes_per_day: null } });

it('shows daily study, the recommendation and readiness in the study time box, and passes the recommendation on', () => {
 const change = vi.fn();
 show$({}, change);
 const box = screen.getByRole('region', { name: 'More study time would help' });
 expect(within(box).getByText('Your current plan reaches about 72% of the target by 6 Feb.')).toBeVisible();
 const daily = within(box).getByRole('heading', { name: 'Daily study' }).parentElement!;
 expect(within(daily).getByText('3h 30m')).toBeVisible();
 expect(within(daily).getByText('4h 50m')).toBeVisible();
 expect(within(daily).getByText('+1h 20m')).toBeVisible();
 expect(within(daily).getByRole('img', { name: 'Studying 3h 30m a day now, 4h 50m a day recommended' })).toBeVisible();
 const ready = within(box).getByRole('heading', { name: 'Readiness by 6 Feb' }).parentElement!;
 expect(within(ready).getByText('72% of your target')).toBeVisible();
 expect(within(ready).getByText('Reaches 100% at 4h 50m a day')).toBeVisible();
 fireEvent.click(within(box).getByRole('button', { name: 'Change study time' }));
 expect(change).toHaveBeenCalledExactlyOnceWith({ dailyMinutes: 290 });
});

it('leaves out the daily recommendation when none is available', () => {
 const change = vi.fn();
 show$({ time: { ...overview().time, recommended_minutes_per_day: null } }, change);
 const box = screen.getByRole('region', { name: 'More study time would help' });
 expect(within(box).queryByText(/^\+/)).toBeNull();
 expect(within(box).queryByText(/Reaches 100%/)).toBeNull();
 fireEvent.click(within(box).getByRole('button', { name: 'Change study time' }));
 expect(change).toHaveBeenCalledExactlyOnceWith(undefined);
});

it('shows a calm study time summary without a button when the study time covers the plan', () => {
 show$(noShortfall());
 const box = screen.getByRole('region', { name: 'Your study time covers the plan' });
 expect(within(box).getByText('72%')).toBeVisible();
 expect(within(box).getByText(/3h 30m a day/)).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Change study time' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'More study time would help' })).toBeNull();
});

it('draws the syllabus with a text alternative for every bar and marks this week and the interview', () => {
 const { container } = show$({ interview_date: '2030-01-22' });
 const syllabus = screen.getByRole('region', { name: 'Syllabus' });
 expect(within(syllabus).getByRole('img', { name: 'Python: weeks 1–2 (7 Jan – 20 Jan). Job skill. On track.' })).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: 'SQL: weeks 2–3 (14 Jan – 27 Jan). Job skill. At risk.' })).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: 'Mock interviews: week 3 (21 Jan – 27 Jan). Interview prep. On track.' })).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: /JavaScript: week 3.*Behind\./ })).toBeVisible();
 expect(container.querySelector('.ov-g-head .now')).toHaveTextContent('W1');
 expect(container.querySelectorAll('.ov-g-row').length).toBe(4);
 expect(container.querySelector('.ov-g-cell.interview')).not.toBeNull();
 expect(within(syllabus).getByText(/Interview 22 Jan/)).toBeVisible();
});

it('omits the interview marker when the date falls outside the weeks', () => {
 const { container } = show$({ interview_date: '2030-05-01' });
 expect(container.querySelector('.ov-g-cell.interview')).toBeNull();
 expect(screen.queryByText(/Interview 1 May/)).toBeNull();
});

it('lists the four highest priorities with their planned hours', () => {
 show$();
 const card = screen.getByRole('region', { name: 'Prioritised in this plan' });
 expect(within(card).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Python38h', 'SQL20h', 'Mock interviews10h', 'JavaScript5h']);
});

it('lists what is likely to fall behind, worst first, and says so when nothing is', () => {
 const first = show$();
 const card = screen.getByRole('region', { name: 'Likely to fall behind' });
 expect(within(card).getAllByRole('listitem').map(item => item.textContent)).toEqual(['JavaScriptBehind41%', 'SQLAt risk63%']);
 expect(within(card).getByText('% of target reached by 6 Feb at current pace')).toBeVisible();
 first.unmount();
 show$({ expectations: overview().expectations.map(item => ({ ...item, status: 'on_track' as const })) });
 expect(screen.getByText('Nothing looks likely to fall behind at your current pace.')).toBeVisible();
});

it('shows the five lowest-coverage skills in a table and the rest behind a toggle', () => {
 const extra = ['Go', 'Rust', 'Kotlin'].map((name, index) => expectation(name, { priority: 5 + index, coverage: 0.95 + index / 100 }));
 show$({ expectations: [...overview().expectations, ...extra] });
 const skills = screen.getByRole('region', { name: 'What you can reach by 6 Feb' });
 const names = () => within(skills).getAllByRole('rowheader').map(cell => cell.textContent);
 expect(names()).toEqual(['JavaScript', 'SQL', 'Mock interviews', 'Go', 'Rust']);
 const sql = within(skills).getByRole('row', { name: /SQL/ });
 expect(within(sql).getAllByRole('cell').map(cell => cell.textContent?.trim())).toEqual(['2', '5', '3.5', '14h', 'At risk']);
 const prep = within(skills).getByRole('row', { name: /Mock interviews/ });
 expect(within(prep).getAllByRole('cell').map(cell => cell.textContent?.trim())).toEqual(['–', '–', '90%', '2h', 'On track']);
 fireEvent.click(within(skills).getByRole('button', { name: 'Show all 7 skills' }));
 expect(names().length).toBe(7);
 fireEvent.click(within(skills).getByRole('button', { name: 'Show fewer skills' }));
 expect(names().length).toBe(5);
});

it('shows a bar for each week and a detail popover on focus, hover or tap', () => {
 const { container } = show$();
 const chart = screen.getByRole('region', { name: 'Week by week' });
 const bars = within(chart).getAllByRole('button');
 expect(bars.map(bar => bar.getAttribute('aria-label'))).toEqual([
  'Week 1, 7 Jan to 13 Jan: Topic 01-07. 1.5h, this week',
  'Week 2, 14 Jan to 20 Jan: Topic 01-14. 2h, outline only',
  'Week 3, 21 Jan to 27 Jan: Topic 01-21. No study time, outline only',
 ]);
 expect(bars[0]).toHaveAttribute('aria-current', 'date');
 expect(container.querySelectorAll('.ov-col.outline').length).toBe(2);
 expect(screen.queryByRole('tooltip')).toBeNull();
 fireEvent.focus(bars[0]);
 let popover = screen.getByRole('tooltip');
 expect(popover).toHaveTextContent('7 Jan – 13 Jan');
 expect(popover).toHaveTextContent('Objective 2030-01-07');
 expect(popover).toHaveTextContent('Outcome 2030-01-07');
 expect(popover).toHaveTextContent('1 of 2 tasks done');
 expect(popover).toHaveTextContent('Build a Python API');
 expect(bars[0]).toHaveAttribute('aria-describedby', popover.id);
 fireEvent.blur(bars[0]);
 expect(screen.queryByRole('tooltip')).toBeNull();
 fireEvent.mouseEnter(bars[1]);
 popover = screen.getByRole('tooltip');
 expect(popover).toHaveTextContent('Outline only');
 fireEvent.mouseLeave(bars[1]);
 expect(screen.queryByRole('tooltip')).toBeNull();
 fireEvent.click(bars[2]);
 expect(screen.getByRole('tooltip')).toHaveTextContent('Objective 2030-01-21');
 fireEvent.keyDown(bars[2], { key: 'Escape' });
 expect(screen.queryByRole('tooltip')).toBeNull();
 fireEvent.click(bars[2]);
 fireEvent.pointerDown(document.body);
 expect(screen.queryByRole('tooltip')).toBeNull();
});

it('explains each empty part instead of leaving it blank', () => {
 show$({ ...noShortfall(), expectations: [], syllabus: [], weeks: [] });
 expect(screen.getByText('Skill targets are not available for this roadmap.')).toBeVisible();
 expect(screen.getByText('No syllabus is available for this roadmap.')).toBeVisible();
 expect(screen.getByText('No weekly outline is available for this roadmap.')).toBeVisible();
 expect(screen.getByText('No skills are prioritised yet.')).toBeVisible();
});

it('waits for the roadmap when there is no overview yet', () => {
 render(<Overview overview={null} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.getByText('Your overview appears once your roadmap and its first week are ready.')).toBeVisible();
});
