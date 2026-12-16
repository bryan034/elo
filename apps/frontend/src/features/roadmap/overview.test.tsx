import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Overview } from './overview';
import { RoadmapPlanner } from './roadmap-planner';
import { addDays } from './roadmap-calendar';
import type { FirstWeek, PlanOverview, Planner } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
const openPremium = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/premium', async original => ({ ...await original<typeof import('@/lib/api/premium')>(), openPremium }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const sub = (name: string, changes: Partial<PlanOverview['expectations'][number]['sub_skills'][number]> = {}): PlanOverview['expectations'][number]['sub_skills'][number] => ({ name, canonical_skill_id: null, importance: 'important', weight: 0.4, baseline: 1, target: 4, projected: 2, coverage: 0.5, needed_minutes: 120, status: 'at_risk', ...changes });
const week = (start: string, changes: Partial<PlanOverview['weeks'][number]> = {}): PlanOverview['weeks'][number] => ({ week_start: start, start_date: start, end_date: addDays(start, 6), objective: `Objective ${start}`, expected_outcome: `Outcome ${start}`, topic: `Topic ${start.slice(5)}`, minutes: 120, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: 'Build a Python API', gap_names: ['Python'], covers: [], locked: false, tasks_total: 0, tasks_completed: 0, ...changes });
const milestone = (key: string, start: string, changes: Partial<PlanOverview['milestones'][number]> = {}): PlanOverview['milestones'][number] => ({ key, name: `Complete ${key}`, start_date: start, target_date: addDays(start, 6), outcome: `Demonstrate ${key}`, gap_names: [], estimated_minutes: 120, status: 'upcoming', tasks_total: 1, tasks_completed: 0, ...changes });
const expectation = (name: string, changes: Partial<PlanOverview['expectations'][number]> = {}): PlanOverview['expectations'][number] => ({ gap_id: name.toLowerCase(), name, priority: 1, baseline: 2, projected: 4, target: 4, baseline_summary: '', target_summary: '', coverage: 1, closes: true, needed_minutes: 600, beyond_minutes: 0, planned_minutes: 600, status: 'on_track', kind: 'job_skill', importance: null, sub_skills: [], ...changes });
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

beforeEach(() => { api.mockReset(); openPremium.mockReset(); window.history.replaceState({}, '', '/roadmap'); window.localStorage.clear(); });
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
 expect(within(box).getByText('Adding about 1h 20m a day would reach your target by 6 Feb.')).toBeVisible();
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
 expect(within(box).getByText('Your current plan reaches about 72% of the target by 6 Feb.')).toBeVisible();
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

it.each([[0.95, 'good'], [0.895, 'good'], [0.89, 'warn'], [0.6, 'warn'], [0.59, 'bad'], [0, 'bad']])('colours the readiness ring for %s as %s', (readiness, tier) => {
 show$({ readiness });
 const box = screen.getByRole('region', { name: 'More study time would help' });
 expect(box).toHaveClass(tier);
 expect(box.querySelector('.ov-ring')).toHaveClass(tier);
 expect(box.querySelector('.ov-ring text')?.textContent).toBe(`${Math.round(readiness * 100)}%`);
});

it('shows the covered ring in the green tier', () => {
 show$({ ...noShortfall(), readiness: 1 });
 const box = screen.getByRole('region', { name: 'Your study time covers the plan' });
 expect(box).toHaveClass('ok', 'good');
 expect(box.querySelector('.ov-ring-fill')).toHaveAttribute('stroke-dasharray', '100 0');
});

it('lists milestones in order with their outcomes and marks the current step', () => {
 show$({ milestones: [milestone('a Python API', '2030-01-07'), milestone('a SQL report', '2030-01-14')] });
 const card = screen.getByRole('region', { name: 'Milestones' });
 expect(card).toHaveTextContent('2 milestones · ready by 6 Feb');
 expect(card.previousElementSibling).toHaveTextContent('More study time would help');
 expect(card.nextElementSibling).toHaveTextContent('Task breakdown');
 const steps = within(card).getAllByRole('listitem');
 expect(steps[0]).toHaveTextContent('7 Jan – 13 Jan · You are here');
 expect(steps[0]).toHaveTextContent('Complete a Python APIDemonstrate a Python API');
 expect(steps[0]).toHaveAttribute('aria-current', 'step');
 expect(steps[1]).toHaveTextContent('Complete a SQL reportDemonstrate a SQL report');
 expect(steps[1]).not.toHaveAttribute('aria-current');
});

it('marks the next milestone when today falls between milestones', () => {
 show$({ target_date: null, milestones: [milestone('a Python API', '2030-01-01'), milestone('a SQL report', '2030-01-14')] });
 const card = screen.getByRole('region', { name: 'Milestones' });
 expect(card).toHaveTextContent('2 milestones');
 expect(card).not.toHaveTextContent('ready by');
 const steps = within(card).getAllByRole('listitem');
 expect(steps[0]).not.toHaveAttribute('aria-current');
 expect(steps[1]).toHaveAttribute('aria-current', 'step');
});

it('groups locked milestones into one upgrade button without rendering their details', () => {
 show$({ milestones: [
  milestone('a Python API', '2030-01-07'),
  milestone('a SQL report', '2030-01-14', { locked: true, name: '', outcome: '' }),
  milestone('a dashboard', '2030-01-21', { locked: true }),
 ] });
 const card = screen.getByRole('region', { name: 'Milestones' });
 expect(within(card).getAllByRole('heading', { level: 3 })).toHaveLength(1);
 expect(card).not.toHaveTextContent('Complete a dashboard');
 expect(card).not.toHaveTextContent('Demonstrate a dashboard');
 const preview = within(card).getByRole('group', { name: '2 more milestones require Premium' });
 const button = within(preview).getByRole('button', { name: 'View Pip’s curated plan for you' });
 fireEvent.click(button);
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

it('shows one lock for later milestones and none inside a visible one', () => {
 show$({ weeks: [week('2030-01-07', { locked: true })], milestones: [
  milestone('a Python API', '2030-01-07', { outcome: '' }),
  milestone('a SQL report', '2030-01-14', { locked: true, name: '', outcome: '' }),
 ] });
 const card = screen.getByRole('region', { name: 'Milestones' });
 expect(within(card).getAllByRole('group')).toHaveLength(1);
 expect(within(card).getByRole('group', { name: 'One more milestone requires Premium' })).toBeVisible();
});

it('draws the task breakdown with a text alternative for every bar and marks this week and the interview', () => {
 const longName = 'Design and document production-ready JavaScript APIs';
 const syllabusRows = overview().syllabus.map(row => row.gap_id === 'javascript' ? { ...row, name: longName } : row);
 const { container } = show$({ interview_date: '2030-01-22', syllabus: syllabusRows });
 const syllabus = screen.getByRole('region', { name: 'Task breakdown' });
 fireEvent.click(within(syllabus).getByRole('button', { name: 'Show all 4 skills' }));
 expect(within(syllabus).getByRole('img', { name: 'Python: weeks 1–2 (7 Jan – 20 Jan). Job skill. On track.' })).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: 'SQL: weeks 2–3 (14 Jan – 27 Jan). Job skill. At risk.' })).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: 'Mock interviews: week 3 (21 Jan – 27 Jan). Interview prep. On track.' })).toBeVisible();
 expect(within(syllabus).getByText(longName)).toBeVisible();
 expect(within(syllabus).getByRole('img', { name: `${longName}: week 3 (21 Jan – 27 Jan). Job skill. Behind.` })).toBeVisible();
 expect(container.querySelector('.ov-g-head .now')).toHaveTextContent('W1');
 expect(container.querySelectorAll('.ov-g-row').length).toBe(4);
 expect(container.querySelector('.ov-g-head')).toHaveTextContent('W3 ◆');
 expect(container.querySelector('.ov-g-cell.interview')).toBeNull();
 expect(within(syllabus).getByText(/Interview 22 Jan/)).toBeVisible();
});

it('omits the interview marker when the date falls outside the weeks', () => {
 const { container } = show$({ interview_date: '2030-05-01' });
 expect(container.querySelector('.ov-g-head')).not.toHaveTextContent('◆');
 expect(screen.queryByText(/Interview 1 May/)).toBeNull();
});

it('shows three task breakdown rows until the rest are opened from a centred button', () => {
 const { container } = show$();
 const syllabus = screen.getByRole('region', { name: 'Task breakdown' });
 expect(container.querySelectorAll('.ov-g-row').length).toBe(3);
 const more = within(syllabus).getByRole('button', { name: 'Show all 4 skills' });
 expect(more.parentElement).toHaveClass('ov-more');
 fireEvent.click(more);
 expect(container.querySelectorAll('.ov-g-row').length).toBe(4);
 fireEvent.click(within(syllabus).getByRole('button', { name: 'Show fewer skills' }));
 expect(container.querySelectorAll('.ov-g-row').length).toBe(3);
});

it('shows three milestones until the rest are opened', () => {
 show$({ milestones: ['a', 'b', 'c', 'd', 'e'].map((key, index) => milestone(key, addDays('2030-01-07', index * 7))) });
 const card = screen.getByRole('region', { name: 'Milestones' });
 expect(within(card).getAllByRole('heading', { level: 3 }).map(item => item.textContent)).toEqual(['Complete a', 'Complete b', 'Complete c']);
 const more = within(card).getByRole('button', { name: 'Show 2 more milestones' });
 expect(more.parentElement).toHaveClass('ov-more');
 fireEvent.click(more);
 expect(within(card).getAllByRole('heading', { level: 3 })).toHaveLength(5);
 fireEvent.click(within(card).getByRole('button', { name: 'Show fewer milestones' }));
 expect(within(card).getAllByRole('heading', { level: 3 })).toHaveLength(3);
});

it('lists what is likely to fall behind, worst first, and says so when nothing is', () => {
 const first = show$();
 expect(screen.queryByRole('heading', { name: 'Prioritised in this plan' })).not.toBeInTheDocument();
 const card = screen.getByRole('region', { name: 'Likely to fall behind' });
 expect(within(card).getAllByRole('listitem').map(item => item.textContent)).toEqual(['JavaScript41%Behind', 'SQL63%At risk']);
 expect(within(card).getByText('% of target reached by 6 Feb at current pace')).toBeVisible();
 expect(within(card).queryByRole('button')).toBeNull();
 first.unmount();
 show$({ expectations: overview().expectations.map(item => ({ ...item, status: 'on_track' as const })) });
 expect(screen.getByText('Nothing looks likely to fall behind at your current pace.')).toBeVisible();
});

it('shows the three worst skills first and the rest behind a Show more button', () => {
 const extra = ['Go', 'Rust'].map((name, index) => expectation(name, { priority: 5 + index, status: 'behind', coverage: 0.7 + index / 100 }));
 show$({ expectations: [...overview().expectations, ...extra] });
 const card = screen.getByRole('region', { name: 'Likely to fall behind' });
 const names = () => within(card).getAllByText(/^(JavaScript|SQL|Go|Rust)$/).map(item => item.textContent);
 expect(names()).toEqual(['JavaScript', 'SQL', 'Go']);
 fireEvent.click(within(card).getByRole('button', { name: 'Show 1 more' }));
 expect(names()).toEqual(['JavaScript', 'SQL', 'Go', 'Rust']);
 fireEvent.click(within(card).getByRole('button', { name: 'Show fewer' }));
 expect(names()).toEqual(['JavaScript', 'SQL', 'Go']);
});

it('opens the worst skill to its sub-skills, lets others be opened, and gives skills without sub-skills no toggle', () => {
 const subs = [sub('Joins', { coverage: 0.8 }), sub('Window functions', { coverage: 0.2, status: 'behind' })];
 show$({ expectations: overview().expectations.map(item => item.name === 'JavaScript' ? { ...item, sub_skills: subs } : item.name === 'SQL' ? { ...item, sub_skills: [sub('Indexes', { coverage: 0.6 })] } : item) });
 const card = screen.getByRole('region', { name: 'Likely to fall behind' });
 const worst = within(card).getByRole('button', { name: /JavaScript/ });
 expect(worst).toHaveAttribute('aria-expanded', 'true');
 expect(within(card).getAllByText(/^(Joins|Window functions)$/).map(item => item.textContent)).toEqual(['Window functions', 'Joins']);
 const next = within(card).getByRole('button', { name: /SQL/ });
 expect(next).toHaveAttribute('aria-expanded', 'false');
 expect(within(card).queryByText('Indexes')).toBeNull();
 fireEvent.click(next);
 expect(within(card).getByText('Indexes')).toBeVisible();
 fireEvent.click(worst);
 expect(within(card).queryByText('Joins')).toBeNull();
 cleanup();
 show$();
 expect(within(screen.getByRole('region', { name: 'Likely to fall behind' })).queryAllByRole('button')).toEqual([]);
});

it('shows the three highest-coverage skills in a table and the rest behind a toggle', () => {
 const extra = ['Go', 'Rust', 'Kotlin'].map((name, index) => expectation(name, { priority: 5 + index, coverage: 0.95 + index / 100 }));
 show$({ expectations: [...overview().expectations, ...extra] });
 const skills = screen.getByRole('region', { name: 'What you can reach by 6 Feb' });
 expect(within(skills).queryByRole('columnheader', { name: 'Hours left' })).not.toBeInTheDocument();
 const names = () => within(skills).getAllByRole('rowheader').map(cell => cell.textContent);
 expect(names()).toEqual(['Python', 'Kotlin', 'Rust']);
 fireEvent.click(within(skills).getByRole('button', { name: 'Show all 7 skills' }));
 expect(names()).toEqual(['Python', 'Kotlin', 'Rust', 'Go', 'Mock interviews', 'SQL', 'JavaScript']);
 const sql = within(skills).getByRole('row', { name: /SQL/ });
 expect(within(sql).getAllByRole('cell').map(cell => cell.textContent?.trim())).toEqual(['–', '2', '5', '3.5', 'At risk']);
 const prep = within(skills).getByRole('row', { name: /Mock interviews/ });
 expect(within(prep).getAllByRole('cell').map(cell => cell.textContent?.trim())).toEqual(['–', '–', '–', '90%', 'On track']);
 fireEvent.click(within(skills).getByRole('button', { name: 'Show fewer skills' }));
 expect(names().length).toBe(3);
});

it('shows importance with the sub-skill weight, and a dash when there is none', () => {
 const subs = [sub('Indexes', { weight: 0.15, importance: 'supporting', coverage: 0.3 }), sub('Joins', { weight: 0.45, importance: 'essential' })];
 show$({ expectations: [
  expectation('Python', { importance: 'supporting' }),
  expectation('SQL', { importance: 'essential', coverage: 0.4, sub_skills: subs }),
  expectation('Mock interviews'),
  expectation('JavaScript', { importance: 'important', coverage: 0.2 }),
 ] });
 const skills = screen.getByRole('region', { name: 'What you can reach by 6 Feb' });
 expect(within(skills).getByRole('columnheader', { name: 'Importance to goal' })).toBeVisible();
 const names = () => within(skills).getAllByRole('rowheader').map(cell => cell.textContent);
 expect(names()).toEqual(['SQL', 'JavaScript', 'Python']);
 fireEvent.click(within(skills).getByRole('button', { name: 'Show all 4 skills' }));
 expect(names()).toEqual(['SQL', 'JavaScript', 'Python', 'Mock interviews']);
 const cell = (name: RegExp) => within(within(skills).getByRole('row', { name })).getAllByRole('cell')[0];
 expect(cell(/^Mock interviews/)).toHaveTextContent('–');
 expect(cell(/SQL/)).toHaveTextContent('Essential');
 expect(screen.queryByText('Joins')).toBeNull();
 fireEvent.click(within(skills).getByRole('button', { name: 'SQL, show sub-skills' }));
 expect(names().slice(0, 3)).toEqual(['SQL', 'Joins', 'Indexes']);
 expect(cell(/Joins/)).toHaveTextContent('Essential · 45%');
 expect(within(within(skills).getByRole('row', { name: /Joins/ })).getAllByRole('cell')).toHaveLength(5);
 expect(cell(/Indexes/)).toHaveTextContent('Supporting · 15%');
 fireEvent.click(within(skills).getByRole('button', { name: 'SQL, hide sub-skills' }));
 expect(screen.queryByText('Joins')).toBeNull();
});

it('lists weeks as cards, four at first, with what each covers and no task counts', () => {
 const starts = ['2030-01-07', '2030-01-14', '2030-01-21', '2030-01-28', '2030-02-04', '2030-02-11'];
 show$({ weeks: starts.map((start, index) => week(start, { covers: index === 0 ? ['Python', 'SQL'] : [], tasks_total: 4, tasks_completed: 2 })) });
 const section = screen.getByRole('region', { name: 'Week by week' });
 expect(within(section).getByText('What each week covers.')).toBeVisible();
 const cards = () => within(section).getAllByRole('article');
 expect(cards().length).toBe(4);
 expect(cards()[0]).toHaveTextContent('W1 · 7 Jan – 13 Jan');
 expect(within(cards()[0]).getByRole('heading', { name: 'Topic 01-07' })).toBeVisible();
 expect(cards()[0]).toHaveTextContent('Objective 2030-01-07');
 expect(cards()[0]).toHaveTextContent('Covers: Python, SQL');
 expect(cards()[1]).not.toHaveTextContent('Covers');
 expect(cards()[0]).toHaveAttribute('aria-current', 'date');
 expect(section).not.toHaveTextContent(/tasks? done|hours?|\dh\b/);
 fireEvent.click(within(section).getByRole('button', { name: 'Show 2 more weeks' }));
 expect(cards().length).toBe(6);
 fireEvent.click(within(section).getByRole('button', { name: 'Show fewer weeks' }));
 expect(cards().length).toBe(4);
});

it('shows locked weeks as an upgrade button without their text and opens Premium on click', () => {
 const starts = ['2030-01-07', '2030-01-14', '2030-01-21'];
 show$({ weeks: starts.map((start, index) => week(start, index === 2 ? { locked: true, topic: '', objective: '' } : { covers: [] })) });
 const section = screen.getByRole('region', { name: 'Week by week' });
 expect(within(section).getByText('What each week covers. Free plan shows the first 2 weeks.')).toBeVisible();
 expect(within(section).getAllByRole('article').length).toBe(2);
 const preview = within(section).getByRole('group', { name: 'Week 3 requires Premium' });
 expect(preview).not.toHaveTextContent('Topic 01-21');
 fireEvent.click(within(preview).getByRole('button', { name: 'View Pip’s curated plan for you' }));
 expect(openPremium).toHaveBeenCalledExactlyOnceWith('plan');
});

const lockedAt = (total: number, locked: number[]) => Array.from({ length: total }, (_, index) => {
 const start = addDays('2030-01-07', index * 7);
 return week(start, locked.includes(index) ? { locked: true, topic: '', objective: '', covers: [] } : { topic: `Open ${index + 1}` });
});
const panelSpan = (panel: HTMLElement) => panel.closest('li')!.style.getPropertyValue('--ov-span');

it('draws each run of locked weeks as one panel filling its row, with no button when nothing else is hidden', () => {
 show$({ weeks: lockedAt(13, Array.from({ length: 11 }, (_, index) => index + 2)) });
 const section = screen.getByRole('region', { name: 'Week by week' });
 expect(within(section).getAllByRole('article')).toHaveLength(2);
 expect(within(section).getAllByRole('group')).toHaveLength(1);
 expect(panelSpan(within(section).getByRole('group', { name: 'Weeks 3–13 require Premium' }))).toBe('2');
 expect(within(section).queryByRole('button', { name: /more week|fewer weeks/ })).toBeNull();
});

it('counts only the weeks that showing more would reveal', () => {
 show$({ weeks: lockedAt(10, [2, 3, 4, 5, 8, 9]) });
 const section = screen.getByRole('region', { name: 'Week by week' });
 expect(panelSpan(within(section).getByRole('group', { name: 'Weeks 3–6 require Premium' }))).toBe('2');
 expect(within(section).getAllByRole('group')).toHaveLength(1);
 fireEvent.click(within(section).getByRole('button', { name: 'Show 4 more weeks' }));
 expect(within(section).getAllByRole('article')).toHaveLength(4);
 expect(panelSpan(within(section).getByRole('group', { name: 'Weeks 9–10 require Premium' }))).toBe('2');
 expect(within(section).getAllByRole('group')).toHaveLength(2);
});

it('explains each empty part instead of leaving it blank', () => {
 show$({ ...noShortfall(), expectations: [], syllabus: [], weeks: [] });
 expect(screen.getByText('Skill targets are not available for this roadmap.')).toBeVisible();
 expect(screen.getByText('No task breakdown is available for this roadmap.')).toBeVisible();
 expect(screen.getByText('No weekly outline is available for this roadmap.')).toBeVisible();
 expect(screen.getByText('Milestones appear once your roadmap is ready.')).toBeVisible();
});

it('waits for the roadmap when there is no overview yet', () => {
 render(<Overview overview={null} today="2030-01-09" openSettings={vi.fn()} />);
 expect(screen.getByText('Your overview appears once your roadmap and its first week are ready.')).toBeVisible();
});
