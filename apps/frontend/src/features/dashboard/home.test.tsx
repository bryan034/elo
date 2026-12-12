import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { HomeDashboard, journeyStates } from './home';
import { ProfileProvider } from '@/features/profile/profile-provider';

const session = (id: string, date: string, status: 'scheduled' | 'completed', extra: object = {}) => ({ id, task_id: `task-${id}`, title: `Task ${id}`, instructions: `Do task ${id} carefully.`, completion_criterion: `${id} works`, date, start_time: '19:00', duration_minutes: 30, status, completed_at: status === 'completed' ? `${date}T20:00:00Z` : null, missed: false, origin: 'generated', milestone_key: 'm1', skills: [{ name: 'SQL' }], ...extra });
const milestones = [
 { id: 'id-m1', key: 'm1', title: 'Foundations', estimated_minutes: 600, projected_start: '2026-11-06', projected_end: '2026-11-29', checkpoints: [{ key: 'c1', title: 'Flow recorded', date: '2026-11-26', reached_at: null }] },
 { id: 'id-m2', key: 'm2', title: 'Workflow', estimated_minutes: 3000, projected_start: '2026-11-30', projected_end: '2027-04-30', checkpoints: [] },
];
const active = { id: 'plan', milestones, assignments: [], gaps: [], first_planning_week: '2026-11-02' };
const planner = (extra: object = {}) => ({ config: { target_date: '2027-05-04', preferred_session_minutes: 60 }, config_saved: true, runway: { can_generate: true, issues: [], resolved: { today: '2026-11-06', start_date: '2026-11-06', target_date: '2027-05-04', matched_duration: null }, calendar: { days: 179, weeks: 25, extra_days: 4, label: '', partial_first_week: false }, study: {}, weeks: [], first_planning_week: null }, inputs: {}, candidate: null, candidate_review: null, candidate_blockers: [], active: null, active_review: null, confirmations: {}, signals: [], ...extra });
const goal = (skills: object[]) => ({ goal: { _id: 'g', version: 1, target_type: 'career_exploration', role: 'Synthetic Analyst', field: 'Data', employment_type: 'internship', company: 'Example', location: null, seniority_level: null, job_url: null, skills, interests: [], preferences: [], readiness: 'ready', exploration_draft_id: null, exploration_draft_version: null }, selection_version: 1, dependent_results_need_review: false, skill_groups: {} });
const skills = [{ item_id: 'a', name: 'SQL', category: 'x', priority: 'required', origin: 'employer' }, { item_id: 'b', name: 'Testing', category: 'x', priority: 'required', origin: 'employer' }, { item_id: 'c', name: 'Excel', category: 'x', priority: 'preferred', origin: 'employer' }];
type Overrides = Record<string, unknown>;
const liveData = (url: string, o: Overrides = {}): any => {
 for (const [key, value] of Object.entries(o)) if (url.includes(key)) return value;
 if (url.endsWith('/auth/session')) return { id: 'synthetic', name: 'Synthetic Person', provider: 'local_test', onboarding_complete: true };
 if (url.endsWith('/auth-config')) return { mode: 'local_test' };
 if (url.endsWith('/school-categories')) return [];
 if (url.endsWith('/career/goals/current')) return goal(skills);
 if (url.includes('opportunity-research')) return { available: true, status: 'completed', categories: {}, sources: [], error_code: null };
 if (url.endsWith('/assessments/current')) return { version: 0, stale: false, ready: true, model_available: true, result: null, operation: null, issues: [] };
 if (url.includes('/assessments/')) return { version: 0, stale: false, ready: true, model_available: true, result: null, operation: null, issues: [] };
 if (url.endsWith('/profile/skills-profile')) return { version: 0, status: 'empty', saved_at: null, areas: {}, entries: [] };
 if (url.endsWith('/profile/capabilities')) return { version: 1, declarations: [{ id: 'd1', name: 'Python', description: 'Synthetic.', skill_id: 'python', provenance: 'user_declared', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }], limits: { name: 120, description: 2000 }, skill_groups: { Python: 'Technical coding' } };
 if (url.endsWith('/cv/skills')) return { cv_id:null, cv_version:null, profile_version:0, declarations_version:1,
  skills:[{key:'python',name:'Python',basis:'declared',sources:[]}], skill_groups:{Python:'Technical coding'}, skill_subgroups:{} };
 if (url.endsWith('/api/v1/cv')) return { cvs: [], selection: { cv_id: null, version: 0 } };
 if (url.includes('/roadmaps/workspace')) return { version: 4, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false, context: { ready: true, issues: [], model_available: true }, planner: planner() };
 if (url.endsWith('/jobs/applications')) return { items: [] };
 return { version: 1, occupational_status: 'student', school_category: 'university', current_study_year: 3, education_review_required: false, education: { course: 'Synthetic Course' } };
};
const stub = (o: Overrides = {}, calls: { url: string; init?: RequestInit }[] = []) => vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(liveData(url, o))); }));
const withRoadmap = (sessions: object[], missed: string[] = []) => ({ '/roadmaps/workspace': { version: 4, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false, context: { ready: true, issues: [], model_available: true }, planner: planner({ active, active_sessions: sessions, active_review: { next_assignment_id: null, missed_assignment_ids: missed, remaining: {}, milestones: {} } }) } });
const skillsReady = { '/profile/skills-profile': { version: 1, status: 'saved', saved_at: null, areas: {}, entries: [{ id: 'e1', kind: 'work', title: 'Intern', fields: {}, skills: [] }] } };
afterEach(() => vi.unstubAllGlobals());

test('while set-up is unfinished the hero names the one open step and counts the steps done', async () => {
 stub();
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 expect(await screen.findByRole('heading', { level: 1, name: 'Welcome back, Synthetic.' })).toBeVisible();
 expect(await screen.findByText('3 of 4 steps done')).toBeVisible();
 expect(screen.getByText('Step 4 of 4', { selector: '.when' })).toBeVisible();
 expect(screen.getByRole('heading', { name: 'Compare your skills with your career goal' })).toBeVisible();
 expect(screen.getAllByRole('link', { name: 'Compare my skills' })[0]).toHaveAttribute('href', '/career-goal');
 expect(screen.getByText('Once your roadmap is accepted, your daily tasks will appear here.')).toBeVisible();
});

test('a failed service is reported where it belongs and never counted as done or as next', async () => {
 vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/career/goals/current') ? new Response(JSON.stringify({ detail: 'Career service unavailable.' }), { status: 503 }) : new Response(JSON.stringify(liveData(url)))));
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 expect(await screen.findByText(/Some of your information could not be loaded/)).toBeVisible();
 expect(within(document.querySelector('.ws-hero-error') as HTMLElement).getByRole('button', { name: 'Retry career goal' })).toBeVisible();
 expect(screen.queryByText(/steps done/)).not.toBeInTheDocument();
});

test('journey states wait for every stop before naming the next one', () => {
 expect(journeyStates([true, 'loading', false])).toEqual(['done', 'checking', 'checking']);
 expect(journeyStates([true, 'error', false, false])).toEqual(['done', 'unavailable', 'next', 'later']);
 expect(journeyStates([true, true])).toEqual(['done', 'done']);
});

test('with a roadmap, the hero shows only the timeline and the cards show today, this week and the roadmap', async () => {
 stub({ ...skillsReady, ...withRoadmap([session('a', '2026-11-03', 'completed'), session('b', '2026-11-06', 'scheduled', { start_time: '20:00' }), session('c', '2026-11-06', 'completed', { start_time: '08:00' }), session('d', '2026-11-10', 'scheduled')]) });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const today = await screen.findByRole('article', { name: /Today · 6 Nov/ });
 expect(screen.getByRole('img', { name: /Timeline of 2 milestones/ })).toBeInTheDocument();
 expect(screen.queryByText('Your next step')).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Mark as done' })).not.toBeInTheDocument();
 expect(within(today).getAllByRole('checkbox').map(box => [box.getAttribute('aria-label'), box.getAttribute('aria-checked')])).toEqual([['Task c', 'true'], ['Task b', 'false']]);
 expect(within(today).getByRole('progressbar', { name: 'Today’s tasks done' })).toHaveAttribute('aria-valuenow', '1');
 expect(within(today).getByText('1h planned')).toBeVisible();
 const week = screen.getByRole('article', { name: /This week/ });
 expect(within(week).getByText('On target')).toBeVisible();
 expect(within(week).getByText(/of 3 sessions done/).parentElement).toHaveTextContent('2of 3 sessions done');
 expect(within(week).getByText('Nothing to catch up on.')).toBeVisible();
 const roadmap = screen.getByRole('article', { name: /Roadmap/ });
 expect(within(roadmap).getByText(/days to 4 May 2027/).parentElement).toHaveTextContent('179days to 4 May 2027');
 expect(within(roadmap).getByRole('link', { name: 'Next checkpoint 1: Flow recorded, 26 Nov' })).toHaveAttribute('href', '/roadmap?view=day&date=2026-11-26');
 expect(within(roadmap).getByRole('link', { name: 'Checkpoint 1: Flow recorded, 26 Nov' })).toHaveAttribute('href', '/roadmap?view=day&date=2026-11-26');
 expect(screen.getByRole('link', { name: 'Foundations: open checkpoint on 26 Nov in Today' })).toHaveAttribute('href', '/roadmap?view=day&date=2026-11-26');
 expect(screen.queryByRole('article', { name: /Goal match|Your progress|Coming up/ })).not.toBeInTheDocument();
});

test('a Free account sees the shared preview for locked dates and can open a checkpoint in an unlocked later month', async () => {
 const workspace = withRoadmap([])['/roadmaps/workspace'];
 const checkpoints = [
  { key: 'c1', title: 'Locked generated checkpoint', date: '2026-11-26', reached_at: null },
  { key: 'c2', title: 'Open December checkpoint', date: '2026-12-01', reached_at: null },
 ];
 const overview = { weeks: [
  { locked: true, start_date: '2026-11-23', end_date: '2026-11-29' },
  { locked: false, start_date: '2026-11-30', end_date: '2026-12-06' },
 ] };
 const plan = { ...active, milestones: [{ ...milestones[0], checkpoints }] };
 stub({ ...skillsReady, '/roadmaps/workspace': { ...workspace, planner: { ...workspace.planner, active: plan, overview } } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const roadmap = await screen.findByRole('article', { name: 'Roadmap' });
 const preview = await within(roadmap).findByRole('group', { name: 'Next checkpoint requires Premium' });
 expect(within(preview).getByRole('button', { name: 'View Pip’s curated plan for you' })).toBeVisible();
 expect(document.body).not.toHaveTextContent('Locked generated checkpoint');
 expect(within(roadmap).getByRole('link', { name: /Open December checkpoint/ })).toHaveAttribute('href', '/roadmap?view=day&date=2026-12-01');
 expect(within(roadmap).getByLabelText('Checkpoint 1, 26 Nov, requires Premium').tagName).toBe('SPAN');
 expect(roadmap.querySelectorAll('.ws-cptl-tick')).toHaveLength(2);
});

const lockedHero = async (plan: object) => {
 const workspace = withRoadmap([])['/roadmaps/workspace'];
 const overview = { weeks: [
  { locked: false, start_date: '2026-11-02', end_date: '2026-11-08' },
  { locked: true, start_date: '2026-11-09', end_date: '2027-05-04' },
 ] };
 stub({ ...skillsReady, '/roadmaps/workspace': { ...workspace, planner: { ...workspace.planner, active: { ...active, ...plan }, overview } } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 return (await screen.findByRole('heading', { level: 1, name: 'Welcome back, Synthetic.' })).closest<HTMLElement>('.ws-hero')!;
};
const milestone = (number: number, title: string, projected_start: string, projected_end: string, checkpoints: object[] = []) => ({ id: `id-m${number}`, key: `m${number}`, title, estimated_minutes: 600, projected_start, projected_end, checkpoints });
const lockedCheckpoint = (key: string, date: string) => ({ key, title: '', date, reached_at: null });

test('consecutive locked milestones share one lock across their timeline columns, with none inside the visible card', async () => {
 const hero = await lockedHero({ milestones: [
  milestone(1, 'Foundations', '2026-11-06', '2026-11-29', [lockedCheckpoint('c1', '2026-11-26')]),
  milestone(2, '', '2026-11-30', '2026-12-31', [lockedCheckpoint('c2', '2026-12-20')]),
  milestone(3, '', '2027-01-01', '2027-02-28'),
  milestone(4, '', '2027-03-01', '2027-04-30'),
 ] });
 const lock = await within(hero).findByRole('group', { name: 'Milestones 2–4 require Premium' });
 expect(lock.parentElement).toHaveClass('ws-tl-cards');
 expect(lock.style.getPropertyValue('--ws-tl-span')).toBe('3');
 expect(within(hero).getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(1);
 expect(hero.querySelectorAll('.ws-tl-card')).toHaveLength(1);
 expect(hero.querySelector('.ws-tl-card')).toHaveTextContent('Foundations');
});

test('hidden checkpoints with every milestone visible leave exactly one lock for the whole timeline', async () => {
 const hero = await lockedHero({ milestones: [
  milestone(1, 'Foundations', '2026-11-06', '2026-11-29', [lockedCheckpoint('c1', '2026-11-26')]),
  milestone(2, 'Workflow', '2026-11-30', '2027-04-30', [lockedCheckpoint('c2', '2026-12-20')]),
 ] });
 const lock = await within(hero).findByRole('group', { name: 'Roadmap checkpoint details require Premium' });
 expect(lock).toHaveClass('is-row');
 expect(within(hero).getAllByRole('button', { name: 'View Pip’s curated plan for you' })).toHaveLength(1);
 expect(hero.querySelectorAll('.ws-tl-card')).toHaveLength(2);
 expect(hero.querySelector('.ws-cp')).toBeNull();
});

test('ticking a task completes it, and unticking reopens it, through the Roadmap command', async () => {
 const calls: { url: string; init?: RequestInit }[] = [];
 stub({ ...skillsReady, '/planner/tasks/status': withRoadmap([])['/roadmaps/workspace'], ...withRoadmap([session('b', '2026-11-06', 'scheduled'), session('c', '2026-11-06', 'completed')]) }, calls);
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 fireEvent.click(await screen.findByRole('checkbox', { name: 'Task b' }));
 expect(await screen.findByText('Marked as done')).toBeVisible();
 await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Task c' })).toBeEnabled());
 fireEvent.click(screen.getByRole('checkbox', { name: 'Task c' }));
 await waitFor(() => expect(calls.filter(call => call.url.endsWith('/roadmaps/planner/tasks/status'))).toHaveLength(2));
 const bodies = calls.filter(call => call.url.endsWith('/planner/tasks/status')).map(call => JSON.parse(String(call.init!.body)));
 expect(bodies[0]).toMatchObject({ expected_version: 4, task_id: 'task-b', status: 'completed', mutation_id: expect.any(String) });
 expect(bodies[1]).toMatchObject({ task_id: 'task-c', status: 'not_started' });
 expect(bodies[0].mutation_id).not.toBe(bodies[1].mutation_id);
});

test('with every task for today finished the card says the day is done and names the next session', async () => {
 stub({ ...skillsReady, ...withRoadmap([session('a', '2026-11-06', 'completed'), session('n', '2026-11-09', 'scheduled')]) });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const today = await screen.findByRole('article', { name: /Today/ });
 expect(await within(today).findByRole('heading', { name: 'You’re done for today' })).toBeVisible();
 expect(within(today).getByText(/1 of 1 task/)).toHaveTextContent('1 of 1 task · 30 min studied');
 expect(within(today).getByText(/Next:/)).toHaveTextContent('Next: Task n, 9 Nov, 19:00');
 expect(within(today).queryByRole('checkbox')).not.toBeInTheDocument();
});

test('a day with nothing planned is a rest day', async () => {
 stub({ ...skillsReady, ...withRoadmap([session('n', '2026-11-09', 'scheduled')]) });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const today = await screen.findByRole('article', { name: /Today/ });
 expect(await within(today).findByRole('heading', { name: 'Rest day' })).toBeVisible();
});

test('missed sessions put the week behind and send the person to reschedule them in the roadmap', async () => {
 stub({ ...skillsReady, ...withRoadmap([session('m1', '2026-11-03', 'scheduled', { missed: true }), session('m2', '2026-11-04', 'scheduled', { missed: true, duration_minutes: 60 }), session('t', '2026-11-06', 'scheduled')]) });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const week = await screen.findByRole('article', { name: /This week/ });
 expect(await within(week).findByText('2 behind')).toBeVisible();
 expect(within(week).getByRole('heading', { name: '2 sessions in your backlog' })).toBeVisible();
 expect(within(week).getByText(/Missed since/)).toHaveTextContent('Missed since 3 Nov · 1h 30m in total');
 expect(within(week).getByRole('link', { name: 'Reschedule in roadmap' })).toHaveAttribute('href', '/roadmap?view=day');
});

test('Skills on track asks for skills while the profile is empty', async () => {
 stub({ '/cv/skills': { cv_id: null, cv_version: null, profile_version: 0, declarations_version: 1, skills: [], skill_groups: {}, skill_subgroups: {} }, '/profile/capabilities': { version: 1, declarations: [], limits: { name: 120, description: 2000 }, skill_groups: {} } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = (await screen.findByRole('heading', { name: 'Upload your skills' })).closest('article') as HTMLElement;
 expect(within(card).getByText('Skills on track')).toBeVisible();
 expect(within(card).getByRole('link', { name: 'Build Skills Profile' })).toHaveAttribute('href', '/cv');
});

test('Skills on track points to the comparison when skills exist but were not compared', async () => {
 stub();
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = (await screen.findByText('Skills on track')).closest('article') as HTMLElement;
 expect(await within(card).findByText('Your skills have not been compared with this role yet.')).toBeVisible();
});

test('Skills on track keeps showing the saved comparison while a new one runs', async () => {
 const gap = (id: string, status: string, level: number, target: number) => ({ ref: `job:${id}`, name: id, match_status: status, demonstrated_score: level, required_score: target, competence_score: level });
 const operation = { id: 'op', status: 'running' };
 stub({ '/assessments/context': { ready: true, model_available: true, input_hash: 'new' }, '/assessments/current': { version: 2, stale: true, updating: true, ready: true, model_available: true, operation, tasks: [], issues: [], evaluation: { reasons: ['cv_changed'] }, result: { input_hash: 'old', groups: [], priorities: [], job_skill_gaps: [gap('a', 'supported', 8, 8), gap('b', 'confirmed_shortfall', 3, 7)] } } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = (await screen.findByText('Skills on track')).closest('article') as HTMLElement;
 expect(await within(card).findByLabelText('Level 3 of 7')).toHaveTextContent('3 / 7');
 expect(within(card).queryByText('Your skills have not been compared with this role yet.')).not.toBeInTheDocument();
 expect(screen.queryByRole('heading', { name: 'Compare your skills with your career goal' })).not.toBeInTheDocument();
});

test('Skills on track shows both ends of a short list without repeating skills', async () => {
 const gap = (id: string, status: string, level: number, target: number) => ({ ref: `job:${id}`, name: id, match_status: status, demonstrated_score: level, required_score: target, competence_score: level });
 stub({ '/assessments/context': { ready: true, model_available: true, input_hash: 'h' }, '/assessments/current': { version: 1, stale: false, ready: true, model_available: true, operation: null, tasks: [], issues: [], result: { input_hash: 'h', groups: [], priorities: [], job_skill_gaps: [gap('a', 'supported', 8, 8), gap('b', 'confirmed_shortfall', 3, 7), gap('c', 'partial', 5, 6)] } } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = await screen.findByRole('article', { name: 'Skills on track' });
 const closest = await within(card).findByRole('region', { name: 'Closest to target' });
 const furthest = within(card).getByRole('region', { name: 'Furthest behind' });
 expect(within(closest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['SQL8 / 8', 'Excel5 / 6']);
 expect(within(furthest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['Testing3 / 7']);
 const progress = within(card).getByRole('progressbar', { name: 'Goal skills on track' });
 expect(progress).toHaveAttribute('aria-valuenow', '1');
 expect(progress).toHaveAttribute('aria-valuemax', '3');
});

test('Skills on track ranks levels against their own targets and shows three per list', async () => {
 const ratings = [
  { name: 'SQL', level: 6, target: 6, canonicalId: 'sql' },
  { name: 'SQL queries', level: 7, target: 6, canonicalId: 'sql' },
  { name: 'Excel', level: 9, target: 8 },
  { name: 'Reporting', level: 4, target: 5 },
  { name: 'Data modelling', level: 7, target: 10 },
  { name: 'Spreadsheets', level: 1, target: 2 },
  { name: 'Forecasting', level: 2, target: 5 },
  { name: 'Statistics', level: 1, target: 4 },
  { name: 'Python', level: null, target: 9 },
  { name: 'Visualisation', level: 2, target: null },
 ];
 const goalSkills = ratings.map(({ name, canonicalId }, index) => ({
  ...skills[0], name, item_id: String(index), canonical_skill_id: canonicalId,
 }));
 const gaps = ratings.map(({ name, level, target }, index) => ({
  ref: `job:${index}`, name, match_status: 'partial', demonstrated_score: level, required_score: target,
 }));
 stub({
  '/career/goals/current': goal(goalSkills),
  '/assessments/context': { ready: true, model_available: true, input_hash: 'h' },
  '/assessments/current': {
   version: 1, stale: false, ready: true, model_available: true, operation: null, tasks: [], issues: [],
   result: { input_hash: 'h', groups: [], priorities: [], job_skill_gaps: gaps },
  },
 });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = await screen.findByRole('article', { name: 'Skills on track' });
 const closest = await within(card).findByRole('region', { name: 'Closest to target' });
 const furthest = within(card).getByRole('region', { name: 'Furthest behind' });
 expect(within(closest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['SQL6 / 6', 'Excel9 / 8', 'Reporting4 / 5']);
 expect(within(furthest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['Python0 / 9', 'Statistics1 / 4', 'Forecasting2 / 5']);
});

test('the hero shows one row of four milestones, starting at the first that has not ended', async () => {
 const rows = [['2026-10-01', '2026-11-05'], ['2026-10-20', '2026-11-06'], ['2026-11-07', '2026-12-01'], ['2026-12-02', '2027-01-01'], ['2027-01-02', '2027-02-01'], ['2027-02-02', '2027-03-01']]
  .map(([projected_start, projected_end], index) => ({ id: `id-${index}`, key: `k${index}`, title: `Stage ${index + 1}`, estimated_minutes: 60, projected_start, projected_end, checkpoints: [] }));
 const workspace = withRoadmap([])['/roadmaps/workspace'];
 stub({ ...skillsReady, '/roadmaps/workspace': { ...workspace, planner: { ...workspace.planner, active: { ...active, milestones: rows } } } });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 expect(await screen.findByRole('img', { name: /Timeline of 6 milestones/ })).toBeInTheDocument();
 expect([...document.querySelectorAll('.ws-tl-card b')].map(title => title.textContent)).toEqual(['Stage 2', 'Stage 3', 'Stage 4', 'Stage 5']);
});

test('Skills on track counts unrated skills as 0 and puts essential skills first among ties', async () => {
 const rows = [
  { name: 'Nice A', priority: 'suggested' }, { name: 'Nice B', priority: 'suggested' }, { name: 'Nice C', priority: 'suggested' },
  { name: 'Core A', priority: 'required' }, { name: 'Core B', priority: 'preferred' }, { name: 'Core C', priority: 'required' },
  { name: 'Core D', priority: 'required' },
 ];
 stub({
  '/career/goals/current': goal(rows.map((row, index) => ({ ...skills[0], ...row, item_id: String(index) }))),
  '/assessments/context': { ready: true, model_available: true, input_hash: 'h' },
  '/assessments/current': {
   version: 1, stale: false, ready: true, model_available: true, operation: null, tasks: [], issues: [],
   result: { input_hash: 'h', groups: [], priorities: [], job_skill_gaps: rows.map((row, index) => ({ ref: `job:${index}`, name: row.name, match_status: 'uncertain', demonstrated_score: null, required_score: 5 })) },
  },
 });
 render(<ProfileProvider><HomeDashboard /></ProfileProvider>);
 const card = await screen.findByRole('article', { name: 'Skills on track' });
 const closest = await within(card).findByRole('region', { name: 'Closest to target' });
 const furthest = within(card).getByRole('region', { name: 'Furthest behind' });
 expect(within(closest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['Core A0 / 5', 'Core B0 / 5', 'Core C0 / 5']);
 expect(within(furthest).getAllByRole('listitem').map(row => row.textContent)).toEqual(['Core D0 / 5', 'Nice A0 / 5', 'Nice B0 / 5']);
});
