import { test, expect, type Page } from '@playwright/test';
import type { NewSession, Outline, PlanOverview, Session, Workspace } from '../../src/features/roadmap/types';
import { addDays, fullDate } from '../../src/features/roadmap/roadmap-calendar';
import { blankPlanner, config, review, roadmap, runway, workspace } from '../fixtures/roadmap-workspace';

function initial(): Workspace { return workspace({ planner: { ...blankPlanner(), inputs: { goal: { role: 'Backend developer', target_type: 'specific_job', skills: [{ name: 'Python' }] }, cv: { id: 'synthetic-cv', name: 'synthetic-cv.docx' }, skills: [{ ref: 'cv:skill', name: 'Git', kind: 'skill', text: 'Used Git on a synthetic project.' }], experience: [{ ref: 'cv:project', name: 'Synthetic API project', kind: 'project', text: 'Built an API.' }], skill_groups: { Git: 'Tools' } } } }); }

async function signIn(page: Page, accountType: 'free' | 'premium' = 'free') {
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' })); });
 await page.route('**/api/v1/profile**', route => { const path = new URL(route.request().url()).pathname;
  return route.fulfill({ json: path.endsWith('/auth-config') ? { mode: 'email', google_enabled: false } : path.endsWith('/auth/session') ? { id: 'synthetic-owner', name: 'Synthetic User', email_verified: true, provider: 'email', account_type: accountType } : { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } }); });
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('asks Pip about the open task using the shared sidechat', async ({ page }) => {
 await page.setViewportSize({ width: 1280, height: 800 });
 await page.clock.setFixedTime(new Date('2030-01-09T01:00:00Z'));
 await signIn(page);
 const plan = roadmap({ assignments: [] });
 const task: Session = {
  id: 'session-1', task_id: 'task-1', title: 'Write a routing test', instructions: 'Write a test for the route.',
  description: 'Start with the sample API project.', steps: [{ text: 'Assert the response status is 200.', minutes: 30 }],
  completion_criterion: 'The test passes.', date: '2030-01-09', start_time: '19:00', duration_minutes: 30,
  status: 'scheduled', missed: false, origin: 'generated', milestone_key: null, skills: [],
  skill_gains: [{ name: 'Python', canonical_skill_id: 'python', points: 0.2, level: 3, projected_level: 3.2 }],
 };
 const state = workspace({ planner: { ...initial().planner, active: plan, active_review: review(plan), active_sessions: [task] } });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.route('**/api/v1/roadmaps/planner/tasks/ask', route => {
  expect(route.request().postDataJSON()).toEqual({ task_id: task.task_id, messages: [{ role: 'user', content: 'How do I start?' }] });
  return route.fulfill({ json: { task_id: task.task_id, reply: 'Start with one route and its expected status.' } });
 });
 await page.goto('/roadmap?view=day&date=2030-01-09');
 await page.getByRole('button', { name: task.title, exact: true }).click();
 const dialog = page.getByRole('dialog', { name: task.title });
 await expect(dialog.getByText('Start with the sample API project.')).toBeVisible();
 await expect(dialog.getByText('Assert the response status is 200.')).toBeVisible();
 await expect(dialog.getByRole('button', { name: 'Copy task to clipboard' })).toHaveText('Copy task to clipboard');
 const gains = dialog.getByRole('group', { name: 'Finishing this adds' });
 await expect(gains).toContainText('Python 3 +0.2 → 3.2');
 const gain = gains.getByText('+0.2', { exact: true });
 await expect(gain).toHaveCSS('color', 'rgb(11, 90, 67)');
 await expect(gain.locator('..')).toHaveCSS('color', 'rgb(17, 24, 39)');
 const ask = dialog.getByRole('button', { name: 'Ask Pip', exact: true });
 await expect(ask).toHaveCSS('background-color', 'rgb(17, 97, 73)');
 await ask.click();
 const panel = dialog.getByRole('region', { name: 'Ask Pip about this task' });
 const input = panel.getByRole('textbox', { name: 'Your question about this task' });
 await expect(input).toBeFocused();
 await expect(input).toHaveCSS('resize', 'none');
 await expect(input).toHaveCSS('border-top-width', '0px');
 await input.fill('How do I start?');
 await input.press('Enter');
 await expect(panel.getByText('Start with one route and its expected status.')).toBeVisible();
 await page.setViewportSize({ width: 390, height: 844 });
 await expect(panel.getByRole('button', { name: 'Send message' })).toBeInViewport();
 await input.press('Escape');
 await expect(panel).toHaveCount(0);
 await expect(ask).toBeFocused();
});

for (const surface of ['Roadmap', 'Calendar']) {
 test(`${surface} adds tasks from the week grid and opens the form from the month grid`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-01-09T01:20:00Z'));
  await signIn(page);
  const plan = roadmap({ assignments: [] });
  let state = workspace({ planner: { ...initial().planner, config: plan.config, active: plan, active_review: review(plan), active_sessions: [] } });
  await page.route('**/api/v1/career/goals/current', route => route.fulfill({ json: { goal: null } }));
  await page.route('**/api/v1/roadmaps/**', route => {
   if (new URL(route.request().url()).pathname.endsWith('/planner/sessions/add')) {
    const body: { session: NewSession; expected_version: number; mutation_id: string } = route.request().postDataJSON();
    expect(body.expected_version).toBe(state.version);
    expect(body.mutation_id).toBeTruthy();
    if (body.session.date === '2030-01-09') {
     expect(body.session).toEqual({
      title: 'Untitled task', date: '2030-01-09', start_time: null, duration_minutes: 30, skills: [], completion_criterion: '',
     });
     state = { ...state, version: state.version + 1 };
     return route.fulfill({ json: state });
    }
    expect(body.session).toMatchObject({
     date: '2030-01-10', start_time: '10:00', duration_minutes: 60, title: 'Review API tests',
     skills: ['Python'], steps: ['List missing cases'], materials: [{ name: 'API test guide', url: 'https://example.com/tests' }],
     completion_criterion: 'Every endpoint has a test',
    });
    const { title, date, start_time, duration_minutes, completion_criterion } = body.session;
    const saved: Session = { id: 'manual', task_id: 'manual', date, start_time, duration_minutes, title, instructions: title, completion_criterion, status: 'scheduled', missed: false, origin: 'user', milestone_key: null, skills: [] };
    state = { ...state, version: state.version + 1, planner: { ...state.planner, active_sessions: [saved] } };
   }
   return route.fulfill({ json: state });
  });
  const roadmapPage = surface === 'Roadmap';
  await page.goto(roadmapPage ? '/roadmap?view=week&date=2030-01-09' : '/calendar');
  const add = page.getByRole('button', { name: 'Add task', exact: true });
  if (!roadmapPage) {
   await page.getByRole('button', { name: 'Day', exact: true }).click();
   await add.click();
   await expect(page.getByRole('dialog', { name: 'New task' }).getByRole('button', { name: /^Date: Wed, 9 Jan/ })).toBeVisible();
   await page.keyboard.press('Escape');
   await page.getByRole('button', { name: 'Week', exact: true }).click();
  }
  await expect(add).toBeEnabled();
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByRole('button', { name: /^Date: Wed, 9 Jan/ })).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Add task', exact: true });
  await expect(submit).toBeEnabled();
  await dialog.getByRole('textbox', { name: 'Start hour', exact: true }).fill('8');
  const period = dialog.getByRole('button', { name: 'Start AM or PM', exact: true });
  await period.press('a');
  await expect(dialog.getByText('Choose a later time or Anytime')).toBeVisible();
  await expect(submit).toBeDisabled();
  await period.press('p');
  await expect(dialog.getByRole('group', { name: /^Time: 8:\d\d PM/ })).toBeVisible();
  await expect(submit).toBeEnabled();
  const anytime = dialog.getByRole('button', { name: 'Anytime', exact: true });
  await anytime.click();
  await expect(anytime).toHaveAttribute('aria-pressed', 'true');
  await submit.click();
  await expect(dialog).toHaveCount(0);

  const grid = page.locator(roadmapPage ? '.rv-week-scroll' : '.cal-week-scroll');
  const todayColumn = grid.locator('[data-date="2030-01-09"]');
  await grid.evaluate(element => { element.scrollTop = 6 * 52; });
  const todayBounds = await todayColumn.boundingBox();
  if (!todayBounds) throw new Error('Today’s time column is missing');
  await page.mouse.move(todayBounds.x + todayBounds.width / 2, todayBounds.y + 8 * 52 + 2);
  await page.mouse.down();
  await page.mouse.move(todayBounds.x + todayBounds.width / 2, todayBounds.y + 9 * 52 + 2, { steps: 6 });
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);

  const day = grid.locator('[data-date="2030-01-10"]');
  await grid.evaluate(element => { element.scrollTop = 8 * 52; });
  const bounds = await day.boundingBox();
  if (!bounds) throw new Error('The time column is missing');
  const x = bounds.x + bounds.width / 2;
  const y = (hour: number) => bounds.y + bounds.height * hour / 24 + 2;
  await page.mouse.move(x, y(10));
  await page.mouse.down();
  await page.mouse.move(x, y(11), { steps: 6 });
  await expect(day.getByText('New task')).toBeVisible();
  await page.mouse.up();
  await expect(dialog.getByRole('button', { name: /^Date: Thu, 10 Jan/ })).toBeVisible();
  await expect(dialog.getByRole('group', { name: /^Time: 10:00 AM/ })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Task name' }).fill('Review API tests');
  const skill = dialog.getByRole('combobox', { name: 'Skills it works on' });
  await skill.fill('Python');
  await skill.press('Enter');
  await dialog.getByRole('textbox', { name: 'Step 1' }).fill('List missing cases');
  await dialog.getByRole('button', { name: '+ Add resource' }).click();
  await dialog.getByRole('textbox', { name: 'Resource name 1' }).fill('API test guide');
  await dialog.getByRole('textbox', { name: 'Resource link 1' }).fill('https://example.com/tests');
  await dialog.getByRole('textbox', { name: /Done when/ }).fill('Every endpoint has a test');
  await dialog.getByRole('button', { name: 'Add task', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(day.getByRole('button', { name: /Review API tests/ })).toBeVisible();

  await page.getByRole(roadmapPage ? 'navigation' : 'group', { name: roadmapPage ? 'Roadmap views' : 'Calendar view' }).getByRole('button', { name: 'Month', exact: true }).click();
  await add.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  const date = roadmapPage ? '2030-01-12' : '2030-02-02';
  const blank = roadmapPage ? page.getByRole('button', { name: new RegExp('^' + fullDate(date)) }) : page.locator('.rv-month-days .rv-cell').filter({ has: page.getByRole('button', { name: new RegExp(fullDate(date)) }) });
  await blank.dblclick(roadmapPage ? {} : { position: { x: 25, y: 65 } });
  await expect(dialog.getByRole('button', { name: roadmapPage ? /^Date: Sat, 12 Jan/ : /^Date: Sat, 2 Feb/ })).toBeVisible();
  if (roadmapPage) await expect(dialog.getByRole('button', { name: 'Anytime', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: '+ Add resource' })).toBeVisible();
 });
}

const curatedPlan = 'View Pip’s curated plan for you';
const overviewWeeks = (weeks: { start: string; locked: boolean }[]): PlanOverview => ({
 target_date: '2030-03-12', interview_date: null, readiness: 1, summary: '', achievable_by_target: [], beyond_deadline: [],
 milestones: [], expectations: [], syllabus: [],
 time: { budget_minutes_per_week: 300, budget_minutes_per_day: 45, recommended_minutes_per_day: null, needed_minutes: 0, available_minutes: 0, blocked_minutes: 0, shortfall_minutes: 0, extra_minutes_per_week: null, recommended_minutes_per_week: null, short_gap_names: [], recommendation: null },
 weeks: weeks.map(({ start, locked }) => ({ week_start: start, start_date: start, end_date: addDays(start, 6), locked, objective: '', expected_outcome: '', topic: '', minutes: 0, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: null, gap_names: [], covers: [], tasks_total: 0, tasks_completed: 0 })),
});


for (const accountType of ['free', 'premium'] satisfies Array<'free' | 'premium'>) {
 test(`Home opens the checkpoint day in Today for ${accountType} accounts`, async ({ page }) => {
  await signIn(page, accountType);
  const base = roadmap();
  const plan = roadmap({
   config: config({ target_date: '2030-02-07' }),
   milestones: [{ ...base.milestones[0], projected_end: '2030-02-07', checkpoints: [
    { key: 'demo', title: 'Record the API demo', date: '2030-01-31', reached_at: null },
    { key: 'review', title: 'Review the API demo', date: '2030-02-01', reached_at: null },
   ] }],
  });
  const overview = overviewWeeks([{ start: '2030-01-25', locked: false }, { start: '2030-02-01', locked: accountType === 'free' }]);
  const state = workspace({ planner: { ...initial().planner, config: plan.config, runway: runway(), active: plan, active_review: review(plan), overview } });
  await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
  await page.route('**/api/v1/career/goals/current', route => route.fulfill({ json: { selection_version: 1, dependent_results_need_review: false, goal: {
   _id: 'synthetic-goal', version: 1, target_type: 'specific_job', role: 'Backend developer', field: 'Software', company: null, location: null,
   seniority_level: null, job_url: null, skills: [], interests: [], preferences: [], readiness: 'ready', exploration_draft_id: null, exploration_draft_version: null,
  } } }));
  await page.route('**/api/v1/profile/skills-profile', route => route.fulfill({ json: { version: 0, status: 'empty', saved_at: null, areas: {}, entries: [] } }));
  await page.route('**/api/v1/cv/skills', route => route.fulfill({ json: {
   cv_id: null, cv_version: null, profile_version: 0, declarations_version: 1, skills: [{ key: 'python', name: 'Python', basis: 'declared', sources: [] }],
  } }));
  await page.goto('/dashboard');

  await page.getByRole('link', { name: /Next checkpoint 1: Record the API demo/ }).click();
  await expect(page).toHaveURL(/\/roadmap\?view=day&date=2030-01-31$/);
  await expect(page.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('list', { name: 'Checkpoints' })).toContainText('Record the API demo');

  await page.goto('/dashboard');
  const hero = page.getByRole('region', { name: 'Welcome back, Synthetic.' });
  if (accountType === 'free') {
   const locked = hero.getByRole('group', { name: 'Roadmap checkpoint details require Premium' });
   await expect(locked.getByRole('button', { name: curatedPlan })).toBeVisible();
   await expect(hero.getByRole('link', { name: /Review the API demo/ })).toHaveCount(0);
  } else {
   await hero.getByRole('link', { name: /Review the API demo/ }).click();
   await expect(page).toHaveURL(/\/roadmap\?view=day&date=2030-02-01$/);
   await expect(page.getByRole('list', { name: 'Checkpoints' })).toContainText('Review the API demo');
  }
 });
}

for (const accountType of ['free', 'premium'] satisfies Array<'free' | 'premium'>) {
 test(`shows the right monthly calendar access for ${accountType} accounts`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, accountType);
  const base = roadmap();
  const plan = roadmap({
   config: config({ start_date: '2029-12-20', target_date: '2030-03-12' }),
   assignments: [...base.assignments, { ...base.assignments[0], id: 'future', key: 'future', date: '2030-02-01', task: 'Build the February demo.' }],
  });
  const weeks = ['2030-01-07', '2030-01-14', '2030-01-21', '2030-01-28', '2030-02-04', '2030-02-11', '2030-02-18', '2030-02-25', '2030-03-04'].map((start, index) => ({ start, locked: accountType === 'free' && index > 1 }));
  const activeSessions: Session[] = plan.assignments.filter(item => accountType === 'premium' || item.id !== 'future').map(item => ({
   id: item.id, task_id: item.id, title: item.task, instructions: item.task, completion_criterion: item.completion_criterion,
   date: item.date, start_time: item.start_time, duration_minutes: item.duration_minutes, status: item.status,
   missed: false, origin: 'generated', milestone_key: item.milestone_key, skills: [],
  }));
  const manual: Session = { ...activeSessions[0], id: 'manual', task_id: 'manual', title: 'Review my own notes.', date: '2030-02-01', start_time: '21:00', origin: 'user', milestone_key: null };
  let state = workspace({ planner: { ...initial().planner, config: plan.config, active: plan, active_review: review(plan), active_sessions: [...activeSessions, manual], overview: overviewWeeks(weeks) } });
  await page.route('**/api/v1/roadmaps/**', route => {
   if (new URL(route.request().url()).pathname.endsWith('/planner/sessions/save')) {
    const { session_id, changes } = route.request().postDataJSON();
    expect(session_id).toBe(manual.id);
    expect(changes).toMatchObject({ date: '2030-02-02' });
    state = { ...state, version: state.version + 1, planner: { ...state.planner, active_sessions: [...activeSessions, { ...manual, date: changes.date }] } };
   }
   return route.fulfill({ json: state });
  });
  await page.goto('/roadmap?view=month&date=2030-01-09');

  const banner = page.getByRole('group', { name: 'This month’s curated plan requires Premium' });
  const previous = page.getByRole('button', { name: 'Previous month' });
  const next = page.getByRole('button', { name: 'Next month' });
  const currentTask = page.getByRole('button', { name: 'Write one tested Python endpoint.', exact: true });
  const futureTask = page.getByRole('button', { name: 'Build the February demo.', exact: true });
  const grid = page.locator('.rv-month-scroll');
  await expect(page.getByRole('heading', { name: 'January 2030' })).toBeVisible();
  await expect(currentTask).toBeVisible();
  const selected = grid.getByRole('button', { name: /^Wed, 9 Jan 2030/ });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected).toHaveCSS('background-color', 'rgb(17, 24, 39)');
  await expect(selected.locator('.study-load i')).toHaveCSS('background-color', 'rgb(52, 211, 153)');
  await grid.getByRole('button', { name: /^Fri, 1 Feb 2030/ }).click();
  await expect(futureTask).toHaveCount(accountType === 'free' ? 0 : 1);
  await previous.click();
  await expect(banner).toHaveCount(0);
  await previous.click();
  await expect(page.getByRole('heading', { name: 'December 2029' })).toBeVisible();
  await expect(grid).toHaveCSS('filter', 'none');
  await expect(banner).toHaveCount(0);
  await next.click();
  await next.click();
  await expect(page.getByRole('heading', { name: 'February 2030' })).toBeVisible();

  if (accountType === 'premium') {
   await expect(banner).toHaveCount(0);
   await expect(grid).toHaveCSS('filter', 'none');
   await futureTask.click();
   await expect(page.getByRole('dialog', { name: 'Build the February demo.' })).toBeVisible();
   return;
  }

  await expect(grid).toHaveCSS('filter', 'none');
  await expect(grid).not.toHaveAttribute('inert');
  const manualTask = page.getByRole('button', { name: 'Review my own notes.', exact: true });
  await manualTask.click();
  const taskDialog = page.getByRole('dialog', { name: 'Review my own notes.' });
  await taskDialog.getByRole('button', { name: 'Start timer' }).click();
  await expect(taskDialog.getByRole('button', { name: 'Pause timer' })).toBeVisible();
  await taskDialog.getByRole('button', { name: /^Date:.*Change date/ }).click();
  await taskDialog.getByRole('button', { name: 'Sat, 2 Feb 2030' }).click();
  await Promise.all([
   page.waitForResponse(response => response.url().endsWith('/planner/sessions/save')),
   taskDialog.getByRole('button', { name: 'Close' }).click(),
  ]);
  await expect(taskDialog).toHaveCount(0);
  await grid.getByRole('button', { name: /^Sat, 2 Feb 2030/ }).click();
  await expect(manualTask).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open day' })).toBeVisible();
  await expect(page.getByText('Build the February demo.', { exact: true })).toHaveCount(0);
  const upgrade = banner.getByRole('button', { name: curatedPlan });
  await expect(upgrade).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  await upgrade.click();
  const dialog = page.getByRole('dialog', { name: /Plan your career/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(upgrade).toBeFocused();
  await next.click();
  await expect(page.getByRole('heading', { name: 'March 2030' })).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Weeks 8–9 require Premium' }).getByRole('button', { name: curatedPlan })).toBeVisible();
  await previous.click();
  await page.reload();
  await expect(banner).toBeVisible();
  await previous.click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Weeks 3–4 require Premium' }).getByRole('button', { name: curatedPlan })).toBeVisible();
  await grid.getByRole('button', { name: /^Wed, 9 Jan 2030/ }).click();
  await expect(currentTask).toBeVisible();
 });
}

test('frosts only the locked Gantt columns and keeps their skill labels and upgrade button clear', async ({ page }) => {
 await signIn(page);
 await page.setViewportSize({ width: 420, height: 900 });
 await page.emulateMedia({ reducedMotion: 'reduce' });
 const plan = roadmap();
 const overview = overviewWeeks([
  { start: '2030-01-07', locked: false },
  { start: '2030-01-14', locked: false },
  { start: '2030-01-21', locked: true },
 ]);
 overview.syllabus = [
  { gap_id: 'python', name: 'Python', kind: 'job_skill', first_week: 0, last_week: 1, status: 'on_track' },
  { gap_id: 'docker', name: 'Docker', kind: 'job_skill', first_week: -1, last_week: -1, status: 'on_track' },
 ];
 const state = workspace({ planner: { ...initial().planner, active: plan, active_review: review(plan), overview } });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.goto('/roadmap?view=overview');

 const chart = page.getByRole('region', { name: 'Task breakdown by week' });
 const frost = chart.getByRole('group', { name: 'Week 3 requires Premium' });
 const button = frost.getByRole('button', { name: curatedPlan });
 await expect(chart.getByText('Docker', { exact: true })).toBeVisible();
 await expect(chart.getByRole('img', { name: /Python: weeks 1–2/ })).toBeVisible();
 await expect(chart.getByRole('img', { name: /Docker/ })).toHaveCount(0);
 await expect(frost).toHaveCSS('backdrop-filter', 'blur(18px) saturate(1.4)');
 await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
 await expect.poll(() => frost.locator('img').evaluate(img => img instanceof HTMLImageElement && img.naturalWidth > 0)).toBe(true);
 await button.click();
 await expect(page.getByRole('dialog', { name: /Plan your career/ })).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
});

test('edits and removes planner blocks on a narrow screen', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await signIn(page);
 let state = workspace({ planner: { ...initial().planner, config: config({ blackouts: [] }), config_saved: true, runway: runway() } });
 await page.route('**/api/v1/assessments/**', route => route.fulfill({ json: { version: 0, ready: true, model_available: true, issues: [], evaluation: { freshness: 'current', processing: 'idle' } } }));
 await page.route('**/api/v1/roadmaps/**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/planner/runway')) return route.fulfill({ json: runway() });
  if (path.endsWith('/planner/config')) {
   const { config: saved, expected_version } = route.request().postDataJSON();
   expect(expected_version).toBe(state.version);
   state = { ...state, version: state.version + 1, planner: { ...state.planner, config: saved } };
  }
  return route.fulfill({ json: state });
 });
 await page.goto('/roadmap');
 const study = page.getByRole('button', { name: /Edit Monday block/ });
 await study.click();
 await expect(study).toBeFocused();
 expect(await noOverflow(page)).toBe(true);
 await page.keyboard.press('Delete');
 const undo = page.getByRole('button', { name: 'Undo', exact: true });
 await expect(study).toHaveCount(0);
 await expect(undo).toBeInViewport();
 await expect(undo).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(study).toBeVisible();

 await page.getByRole('button', { name: 'Add blocked-out time' }).click();
 const rule = page.getByRole('group', { name: 'Blackout 1' });
 await expect(rule.getByLabel('Blackout 1 end date')).toHaveValue('2030-01-27');
 await rule.getByRole('radio', { name: 'All day' }).check();
 await expect(rule.getByText('Entire day will be blocked out.')).toBeVisible();
 await expect(rule.getByLabel('Blackout 1 start time')).toHaveCount(0);
 expect(await noOverflow(page)).toBe(true);
 await rule.getByRole('button', { name: 'Remove blackout 1' }).click();
 await expect(page.getByText('Blocked-out time removed')).toBeVisible();
 await expect(undo).toHaveCount(0, { timeout: 4000 });
});

test('creates an active roadmap without review, keeps progress and settings, and works on mobile', async ({ page }) => {
 await signIn(page);
 const plan=roadmap();
 const weeks=[{week_start:'2030-01-07',start_date:'2030-01-09',end_date:'2030-01-13',objective:'Build a tested endpoint',expected_outcome:'The endpoint test passes',estimated_minutes:60,milestone_key:'m1',gap_ids:['python']},{week_start:'2030-01-14',start_date:'2030-01-14',end_date:'2030-01-20',objective:'Handle error cases',expected_outcome:'Invalid inputs are covered',estimated_minutes:180,milestone_key:'m1',gap_ids:['python']}];
 const outline:Outline={id:'outline',revision:1,summary:plan.summary,gaps:plan.gaps,milestones:plan.milestones,routine_rules:[],deadline_outcome:plan.deadline_outcome,beyond_deadline:[],exclusions:[],config:plan.config,weeks,partial_review:{omitted_items:[],uncovered_requirements:['job:sql'],uncovered_requirement_names:['SQL']}};
 let state=workspace({planner:{...initial().planner,config:config(),config_saved:true,runway:runway()}});const requests:string[]=[];
 await page.route('**/api/v1/assessments/**',route=>route.fulfill({json:{version:0,stale:false,ready:true,model_available:true,result:null,operation:null,issues:[],evaluation:{freshness:'current',processing:'idle',completeness:'complete',evaluated_at:null,reasons:[]}}}));
 await page.route('**/api/v1/roadmaps/**',async route=>{
  const path=new URL(route.request().url()).pathname.replace('/api/v1/roadmaps','');requests.push(path);
  if(path==='/calendars')return route.fulfill({json:{available:['apple','google'],connections:[],busy:[],workspace_version:state.version}});
  if(route.request().method()==='GET')return route.fulfill({json:state});
  const body=route.request().postDataJSON();
  if(path==='/planner/runway')return route.fulfill({json:runway()});
  if(path==='/planner/sessions/free-times')return route.fulfill({json:{version:state.version,today:'2030-01-09',days:[]}});
  expect(body.expected_version).toBe(state.version);
  state={...state,version:state.version+1};
  if(path==='/planner/config')state={...state,planner:{...state.planner,config:body.config}};
  if(path==='/planner/outlines/generate'){expect(body.auto_accept).toBe(true);state={...state,planner:{...state.planner,outline_candidate:null,week_candidate:null,outline_active:outline,active:plan,active_review:review(plan),weeks:weeks.map((w,i)=>({...w,status:i===0?'planned':'projected'}))}};}
  if(path==='/planner/tasks/status'){
   const active={...state.planner.active!,assignments:state.planner.active!.assignments.map(a=>({...a,status:'completed' as const,completed_at:'2030-01-09T12:00:00Z'}))};
   state={...state,planner:{...state.planner,active,active_review:review(active)}};
  }
  return route.fulfill({json:state});
 });
 await page.goto('/roadmap');await expect(page.getByRole('radiogroup',{name:'Break minutes each hour'}).getByRole('radio',{name:'10'})).toBeChecked();await expect(page.getByText('Backup blocks',{exact:true})).toHaveCount(0);
 const returnButton = page.getByRole('button', { name: 'Return to roadmap' });
 await expect(returnButton).toHaveCount(0);
 await page.getByRole('button',{name:'Create roadmap'}).click();await expect(page.getByRole('navigation',{name:'Roadmap views'})).toBeVisible();
 const confirmation=page.getByRole('dialog',{name:'Roadmap planned!'});
 await expect(confirmation).toHaveAccessibleDescription('Open Overview to see your full plan, week overview and milestones.');
 await expect(confirmation.getByRole('list')).toHaveCount(0);
 await confirmation.getByRole('button',{name:'Got it'}).click();
 await expect(confirmation).toHaveCount(0);
 await expect(page.getByRole('heading',{name:/Review your (roadmap|week)/})).toHaveCount(0);
 await expect(page.getByText('Handle error cases',{exact:true})).toHaveCount(0);
 expect(state.planner.active).not.toBeNull();
 await page.getByRole('button', { name: /^Plan settings/ }).click();
 await expect(returnButton).toHaveCount(2);
 await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
 const runwayPanel = page.getByRole('region', { name: 'Your runway' });
 const ink = await page.locator('h1').first().evaluate(node => getComputedStyle(node).color);
 for (const label of ['h2', '.start .runway-month', '.target .runway-month', '.runway-stats div:last-child dd']) {
  await expect(runwayPanel.locator(label)).toHaveCSS('color', ink);
 }
 await page.locator('.roadmap-heading').getByRole('button', { name: 'Return to roadmap' }).click();
 await expect(page.getByRole('navigation', { name: 'Roadmap views' })).toBeVisible();
 await page.reload();
 await expect(page.getByRole('navigation', { name: 'Roadmap views' })).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await noOverflow(page)).toBe(true);
 await expect(page.locator('.rv-tabs > button')).toHaveText(['Schedule', 'Backlog0', 'Overview', 'Progress']);
 const badge = page.getByRole('button',{name:'Backlog, 0 items'}).getByText('0',{exact:true});
 await expect(badge).toHaveCSS('background-color','rgb(0, 0, 0)');
 await expect(badge).toHaveCSS('border-radius','50%');
 const badgeBounds = await badge.boundingBox();
 expect(badgeBounds?.width).toBe(badgeBounds?.height);
 await page.keyboard.press('Escape');
 const views = page.getByRole('navigation', { name: 'Roadmap views' });
 for (const view of ['Day', 'Week', 'Month', 'Progress', 'Backlog, 0 items', 'Schedule']) {
  await views.getByRole('button',{name:view,exact:true}).click();
  expect(await noOverflow(page)).toBe(true);
  await expect(page.getByText('Handle error cases',{exact:true})).toHaveCount(0);
 }
 await views.getByRole('button',{name:'Day',exact:true}).click();
 await expect(page.getByRole('region',{name:'Done today'})).toContainText('0 / 1 task');
 await page.getByRole('button',{name:'Write one tested Python endpoint.',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Write one tested Python endpoint.'})).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.getByRole('group',{name:'Days this week'}).getByRole('button')).toHaveCount(7);
 await views.getByRole('button',{name:'Week',exact:true}).click();
 await expect(page.getByRole('region',{name:'Week of Mon, 7 Jan 2030'}).locator('.rv-cal').getByRole('group')).toHaveCount(7);
 await page.getByRole('button',{name:/^Write one tested Python endpoint\., 19:00/}).click();
 await expect(page.getByRole('dialog',{name:'Write one tested Python endpoint.'})).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await views.getByRole('button',{name:'Month',exact:true}).click();
 await page.getByRole('button',{name:'Open milestones'}).click();
 expect(await noOverflow(page)).toBe(true);
 await expect(views.getByRole('button',{name:'Overview',exact:true})).toHaveAttribute('aria-current','page');
 await expect(views.getByRole('button',{name:'Milestones',exact:true})).toHaveAttribute('aria-current','page');
 await views.getByRole('button',{name:'Schedule',exact:true}).click();
 await expect(views.getByRole('button',{name:'Month',exact:true})).toHaveAttribute('aria-current','page');
 await views.getByRole('button',{name:'Day',exact:true}).click();
 await page.getByRole('button',{name:'Mark done: Write one tested Python endpoint.'}).click();
 await page.reload();
 await expect(page.getByRole('button',{name:'Mark not done: Write one tested Python endpoint.'})).toBeVisible();
 await page.goto('/roadmap');
 await expect(page.getByRole('link',{name:'Settings',exact:true})).toHaveCount(0);
 await page.goto('/settings/general');
 await expect(page.getByRole('heading',{name:'General',exact:true})).toBeVisible();
 await expect(page.getByRole('radio',{name:/Light/})).toBeChecked();
 expect(await noOverflow(page)).toBe(true);
 await page.goto('/settings/study');
 await expect(page.getByLabel('Break minutes per hour')).toBeVisible();
 await expect(page.getByRole('button',{name:'Connect Google Calendar'})).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
 expect(requests.some(p=>p.includes('/months')||p==='/planner/generate'||p==='/planner/roll-forward')).toBe(false);
});

test('keeps long task notes intact and refuses oversized drafts', async ({ page }) => {
 await page.clock.setFixedTime(new Date('2030-01-09T01:00:00Z'));
 await signIn(page);
 const plan = roadmap({ assignments: [] });
 const task: Session = {
  id: 'session-1', task_id: 'task-1', title: 'Review API tests', instructions: 'Check the routes.',
  completion_criterion: 'The tests pass.', date: '2030-01-09', start_time: '19:00', duration_minutes: 30,
  status: 'scheduled', missed: false, origin: 'generated', milestone_key: null, skills: [],
 };
 const state = workspace({ planner: { ...initial().planner, active: plan, active_review: review(plan), active_sessions: [task] } });
 let saves = 0;
 await page.route('**/api/v1/roadmaps/**', route => {
  if (route.request().url().endsWith('/planner/sessions/save')) {
   saves++;
   state.version++;
   task.notes = route.request().postDataJSON().changes.notes;
  }
  return route.fulfill({ json: state });
 });
 await page.goto('/roadmap?view=day&date=2030-01-09');
 const open = page.getByRole('button', { name: task.title, exact: true });
 await open.click();
 const dialog = page.getByRole('dialog', { name: task.title });
 const notes = dialog.getByRole('textbox', { name: 'Notes for ' + task.title });
 const close = dialog.getByRole('button', { name: 'Close' });
 await notes.fill('word '.repeat(4000) + 'x');
 await expect(notes).toHaveAttribute('aria-invalid', 'true');
 await close.click();
 await expect(dialog.getByText(/20,000 characters/)).toBeVisible();
 expect(saves).toBe(0);
 const corrected = 'word '.repeat(500) + 'end';
 await notes.fill(corrected);
 await expect(notes).toHaveAttribute('aria-invalid', 'false');
 await close.click();
 await expect(dialog).toBeHidden();
 expect(saves).toBe(1);
 await open.click();
 await expect(notes).toHaveText(corrected);
});

test('opens Now on mobile and saves notes written with the bullet shortcut', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await page.clock.setFixedTime(new Date('2030-01-09T11:15:00Z'));
 await signIn(page);
 const plan = roadmap();
 const state = workspace({ planner: { ...initial().planner, active: plan, active_review: review(plan) } });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.goto('/roadmap');
 const focus = page.getByRole('region', { name: 'Focus session' });
 await expect(focus).toContainText(/Now.*45m left/);
 await focus.getByRole('button', { name: 'Write one tested Python endpoint.', exact: true }).click();
 const dialog = page.getByRole('dialog', { name: 'Write one tested Python endpoint.' });
 await dialog.getByRole('button', { name: /^Date:/ }).click();
 await expect(dialog.getByRole('button', { name: 'Wed, 9 Jan 2030' })).toHaveAttribute('aria-pressed', 'true');
 await expect(dialog.getByRole('button', { name: 'Thu, 10 Jan 2030' })).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
 await page.keyboard.press('Escape');

 const notes = dialog.getByRole('textbox', { name: 'Notes for Write one tested Python endpoint.' });
 await notes.pressSequentially('- ');
 await expect(notes.getByRole('listitem')).toHaveCount(1);
 await notes.pressSequentially('Check the status code.');
 await notes.press('Enter');
 await notes.pressSequentially('Try an invalid input.');
 await expect(notes.getByRole('listitem')).toHaveText(['Check the status code.', 'Try an invalid input.']);
 const request = page.waitForRequest(req => req.url().endsWith('/planner/sessions/save') && req.method() === 'POST');
 await dialog.getByRole('button', { name: 'Close' }).click();
 expect((await request).postDataJSON().changes.notes.blocks).toEqual([
  { type: 'bullet', runs: [{ text: 'Check the status code.' }] },
  { type: 'bullet', runs: [{ text: 'Try an invalid input.' }] },
 ]);
});

test('a date field stays inside its border while editing, and a date problem shows only the field', async ({ page }) => {
 await page.setViewportSize({ width: 1280, height: 900 });
 await signIn(page);
 const state = workspace({ planner: { ...blankPlanner(), config: config({ start_date: '2030-01-09' }), runway: runway({ can_generate: false, issues: [{ code: 'start_in_past', message: 'Choose a start date from today onwards.' }] }) } });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/planner/runway') ? state.planner.runway : state }));
 await page.goto('/roadmap');
 const field = page.getByLabel('Start date');
 const token = page.locator('.date-token').first();
 await field.focus();
 await expect(token).toHaveClass(/warn/);
 const [inner, outer] = [await field.boundingBox(), await token.boundingBox()];
 expect(inner!.x).toBeGreaterThanOrEqual(outer!.x);
 expect(inner!.y).toBeGreaterThanOrEqual(outer!.y);
 expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + .5);
 expect(inner!.y + inner!.height).toBeLessThanOrEqual(outer!.y + outer!.height + .5);
 const content = page.locator('.road-stop[aria-current="step"] .road-content');
 if (await content.count()) await expect(content).toHaveCSS('box-shadow', 'none');
 await page.screenshot({ path: test.info().outputPath('date-focus.png') });
 await expect(page.getByRole('region', { name: 'Roadmap inputs' }).getByRole('link', { name: 'Change active CV' })).toHaveAttribute('href', '/cv');
 await page.setViewportSize({ width: 390, height: 844 });
 await page.getByRole('radiogroup', { name: 'Preferred session in minutes' }).getByRole('radio', { name: 'Custom' }).check();
 await expect(page.getByRole('spinbutton', { name: 'Custom session minutes' })).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
});

test('shows Pip’s portrait beside his message in the mobile Roadmap side chat and keeps one chat open', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await signIn(page);
 const state = workspace({
  messages: [
   { id: 'person', role: 'user', content: 'Six hours a week.', created_at: '2030-01-09T12:00:00Z' },
   { id: 'pip', role: 'assistant', content: 'Let’s plan around those six hours.', created_at: '2030-01-09T12:00:02Z' },
  ],
 });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/planner/runway') ? state.planner.runway : state }));
 await page.goto('/roadmap');
 await expect(page.getByRole('button', { name: 'Chat with Pip' })).toHaveCount(0);
 await page.evaluate(() => window.history.pushState(null, '', '/roadmap?chat=1'));
 const chat = page.getByRole('region', { name: 'Chat with Pip' });
 await expect(chat.getByRole('heading', { name: 'Pip', exact: true })).toBeVisible();
 const thread = chat.getByRole('log');
 const pip = thread.getByRole('article').filter({ hasText: 'Let’s plan around those six hours.' });
 const person = thread.getByRole('article').filter({ hasText: 'Six hours a week.' });
 const portrait = pip.locator('img');
 await expect(portrait).toHaveAttribute('src', '/brand/pip-avatar.webp');
 const portraitWidth = (await portrait.boundingBox())?.width ?? 0;
 expect(portraitWidth).toBeGreaterThanOrEqual(34);
 expect(portraitWidth).toBeLessThan(48);
 await expect.poll(() => portrait.evaluate(img => img instanceof HTMLImageElement && img.naturalWidth)).toBe(300);
 const [incoming, outgoing] = await Promise.all([pip.boundingBox(), person.boundingBox()]);
 expect(incoming?.x).toBeLessThan(outgoing?.x ?? 0);
 await expect(chat.getByRole('textbox')).toBeFocused();
 await expect(chat.getByRole('button', { name: 'Send message' })).toBeDisabled();
 expect(await noOverflow(page)).toBe(true);
 await page.keyboard.press('Escape');
 await expect(chat).toHaveCount(0);

 await page.setViewportSize({ width: 1280, height: 900 });
 await page.goto('/roadmap');
 await expect(page.getByRole('heading', { name: 'Roadmap', exact: true })).toBeVisible();
 await expect(chat).toHaveCount(0);
 await page.goto('/roadmap?chat=1');
 await expect(chat).toBeVisible();
 await page.getByRole('button', { name: 'Open Pip' }).click();
 const pipPanel = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(chat).toHaveCount(0);
 await pipPanel.getByRole('button', { name: 'Plan my roadmap' }).click();
 await expect(pipPanel.getByText('Let’s plan your roadmap together.')).toBeVisible();
 await expect(chat).toHaveCount(0);
 await pipPanel.getByRole('button', { name: 'Close chat with Pip' }).click();
 await expect(pipPanel).toHaveCount(0);
 await expect(chat).toHaveCount(0);
});

test('moves and resizes the full-body Pip launcher and remembers it after reload', async ({ page }) => {
 await page.setViewportSize({ width: 1280, height: 900 });
 await signIn(page);
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: workspace() }));
 await page.goto('/roadmap');
 const pip = page.getByRole('button', { name: 'Open Pip' });
 const panel = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(pip.locator('img')).toHaveAttribute('src', '/brand/pip-the-sprout.svg?pose=idle#idle');
 await page.getByRole('region', { name: 'Chat with Pip' }).getByRole('button', { name: 'Close chat with Pip' }).click();
 await expect.poll(async () => (await pip.boundingBox())?.x).toBeGreaterThan(1100);
 await pip.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
 await pip.hover();
 await expect(pip.locator('img')).toHaveAttribute('src', '/brand/pip-the-sprout.svg?pose=wave#wave');
 await page.mouse.move(0, 0);
 await expect(pip.locator('img')).toHaveAttribute('src', '/brand/pip-the-sprout.svg?pose=idle#idle');
 const start = await pip.boundingBox();
 if (!start) throw new Error('Pip launcher is missing');
 const x = start.x + start.width / 2, y = start.y + start.height / 2;
 await page.mouse.move(x, y);
 await page.mouse.down();
 await page.mouse.move(x - 130, y - 210, { steps: 8 });
 await page.mouse.up();
 await expect(panel).toBeHidden();
 const moved = await pip.boundingBox();
 if (!moved) throw new Error('Pip disappeared after dragging');
 expect(moved.x).toBeCloseTo(start.x - 130, 0);
 expect(moved.y).toBeCloseTo(start.y - 210, 0);
 await pip.click();
 await panel.getByRole('button', { name: 'Chat settings' }).click();
 await panel.getByRole('group', { name: 'Mascot size' }).getByRole('radio', { name: 'Large' }).check();
 await page.keyboard.press('Escape');
 await expect(panel.getByRole('group', { name: 'Mascot size' })).toBeHidden();
 await expect(panel).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(panel).toBeHidden();
 await expect(pip).toHaveCSS('width', '152px');
 await page.reload();
 await expect(pip).toHaveCSS('width', '152px');
 const restored = await pip.boundingBox();
 if (!restored) throw new Error('Pip launcher was not restored');
 expect(restored.x).toBeLessThan(start.x);
 expect(restored.y).toBeLessThan(start.y);
 await pip.focus();
 await page.keyboard.press('ArrowLeft');
 await expect.poll(async () => (await pip.boundingBox())?.x ?? Infinity).toBeLessThan(restored.x);
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await pip.hover();
 await expect.poll(() => pip.locator('img').evaluate(img => img instanceof HTMLImageElement && new URL(img.currentSrc).hash)).toBe('');
});

test('moves Pip beside the open side chat and grows the message box up to five lines', async ({ page }) => {
 await page.setViewportSize({ width: 1440, height: 900 });
 await signIn(page);
 const state = workspace();
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/planner/runway') ? state.planner.runway : state }));
 await page.route('**/api/v1/assessments/**', route => route.fulfill({ json: { version: 0, stale: false, ready: true, model_available: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } } }));
 await page.goto('/roadmap');
 const pip = page.getByRole('button', { name: 'Open Pip' });
 const chat = page.getByRole('region', { name: 'Chat with Pip' });
 const close = chat.getByRole('button', { name: 'Close chat with Pip' });
 await expect(close).toBeVisible();
 await close.click();
 await expect.poll(async () => (await pip.boundingBox())?.x).toBeGreaterThan(1300);
 await pip.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
 const home = await pip.boundingBox();
 if (!home) throw new Error('Pip launcher is missing');
 await page.evaluate(() => window.history.pushState(null, '', '/roadmap?chat=1'));
 const box = chat.getByRole('textbox');
 await expect(box).toHaveAttribute('placeholder', 'Ask Pip anything');
 await chat.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
 const edge = await chat.boundingBox();
 if (!edge) throw new Error('Side chat is missing');
 const content = await page.locator('.roadmap-main').boundingBox();
 expect((content?.x ?? 0) + (content?.width ?? Infinity)).toBeLessThanOrEqual(edge.x);
 await expect.poll(async () => { const at = await pip.boundingBox(); return at ? Math.round(at.x + at.width) : 0; }).toBe(Math.round(edge.x - 12));
 expect((await pip.boundingBox())?.y).toBeCloseTo(home.y, 0);

 const oneLine = (await box.boundingBox())?.height ?? 0;
 await box.fill('one\ntwo\nthree');
 const threeLines = (await box.boundingBox())?.height ?? 0;
 expect(threeLines).toBeGreaterThan(oneLine);
 await box.fill('1\n2\n3\n4\n5\n6\n7\n8');
 const capped = (await box.boundingBox())?.height ?? 0;
 expect(capped).toBeGreaterThan(threeLines);
 expect(await box.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
 await box.fill('1\n2\n3\n4\n5\n6\n7\n8\n9\n10');
 expect((await box.boundingBox())?.height).toBeCloseTo(capped, 0);
 await box.fill('');
 expect((await box.boundingBox())?.height).toBeCloseTo(oneLine, 0);

 const start = await pip.boundingBox();
 if (!start) throw new Error('Pip launcher is missing');
 await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
 await page.mouse.down();
 await page.mouse.move(start.x + start.width / 2 + 200, start.y + start.height / 2 - 150, { steps: 8 });
 await page.mouse.up();
 await expect.poll(async () => { const at = await pip.boundingBox(); return at ? Math.round(at.y) : 0; }).toBe(Math.round(start.y - 150));
 const moved = await pip.boundingBox();
 if (!moved) throw new Error('Pip launcher is missing');
 expect(Math.round(moved.x + moved.width)).toBe(Math.round(edge.x - 12));

 await close.click();
 await expect.poll(async () => { const at = await pip.boundingBox(); return at ? [Math.round(at.x), Math.round(at.y)] : []; }).toEqual([Math.round(home.x), Math.round(moved.y)]);
 await page.reload();
 await expect.poll(async () => { const at = await pip.boundingBox(); return at ? Math.round(at.y) : 0; }).toBe(Math.round(moved.y));
});

test('keeps a roadmap for the previous goal visible and read-only', async ({ page }) => {
 await signIn(page);
 let evaluating = false;
 let complete = false;
 await page.route('**/api/v1/assessments**', route => {
  if (route.request().method() === 'POST') evaluating = true;
  const running = evaluating && !complete;
  return route.fulfill({ json: {
   version: 1, stale: !complete, ready: true, model_available: true, cv_reviewed: true, result: null, issues: [],
   operation: running ? { id: 'evaluation', status: 'running', tasks: [] } : null,
   evaluation: { freshness: complete ? 'current' : 'outdated', processing: running ? 'evaluating' : 'idle', reasons: complete ? [] : ['goal_changed'] },
  } });
 });
 const plan = roadmap();
 const state = workspace({ planner: {
  ...blankPlanner(), active: plan, active_review: review(plan), outdated: 'goal',
 } });
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.goto('/roadmap');
 const banner = page.locator('.ws-ready');
 await expect(banner).toHaveCount(1);
 await expect(banner).toContainText('Your career goal has changed');
 await expect(banner.locator('img')).toHaveAttribute('src', /#outdated$/);
 await expect(page.getByRole('button', { name: 'Regenerate roadmap' })).toHaveCount(0);
 await banner.getByRole('button', { name: 'Update evaluation' }).click();
 await expect(banner).toContainText('Pip is evaluating your skills');
 await expect(banner.locator('img')).toHaveAttribute('src', /#thinking$/);
 await expect(banner.getByRole('button')).toHaveCount(0);
 complete = true;
 await expect(page.getByRole('region', {name: 'Roadmap out of date'})).toContainText('This roadmap was designed for a different career goal.');
 await expect(page.getByRole('button', {name: 'Regenerate roadmap'})).toBeVisible();
 await expect(page.getByRole('button', {name: 'Mark done: Write one tested Python endpoint.'})).toBeDisabled();
});

test('Profile settings persist dark mode and connect a calendar through the consent popup', async ({ page }) => {
 await signIn(page);
 const status = { available: ['google', 'apple'], connections: [], busy: [], workspace_version: 0 };
 await page.route('**/api/v1/roadmaps/calendars**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/google')) {
   expect(route.request().postDataJSON()).toEqual({ edit: true });
   return route.fulfill({ json: { url: 'https://accounts.google.com/test-consent', state: 'test-state' } });
  }
  if (path.endsWith('/discover')) {
   expect(route.request().postDataJSON()).toEqual({ provider: 'google', code: 'synthetic', state: 'test-state' });
   return route.fulfill({ json: { ticket: 'ticket', calendars: [{ id: 'one', name: 'Study', writable: true, selected: false, destination: false }] } });
  }
  if (path.endsWith('/connect')) {
   expect(route.request().postDataJSON()).toEqual({ ticket: 'ticket', selected: ['one'], destination: 'one' });
   return route.fulfill({ json: { ...status, connections: [{ provider: 'google', calendars: [{ id: 'study', name: 'Study' }], destination: 'Study', synced_at: null, error: null }] } });
  }
  return route.fulfill({ json: status });
 });
 await page.context().route('https://accounts.google.com/test-consent', route => route.fulfill({
  status: 302, headers: { location: 'http://127.0.0.1:3000/calendar-oauth.html?code=synthetic&state=test-state' }
 }));
 await page.goto('/profile');
 await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Settings' }).click();
 const sections = page.getByRole('complementary', { name: 'Workspace' }).getByRole('navigation', { name: 'Settings sections' });
 await sections.getByRole('link', { name: 'General' }).click();
 await page.getByRole('radio', { name: /Dark/ }).check();
 await page.reload();
 await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
 await expect(page.getByRole('radio', { name: /Dark/ })).toBeChecked();
 await sections.getByRole('link', { name: 'Study & calendar' }).click();
 await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
 await page.getByRole('radio', { name: /Read and add study sessions/ }).check();
 await page.getByRole('button', { name: 'Continue to Google' }).click();
 await page.getByLabel('Add elo sessions to').selectOption('one');
 await page.getByRole('button', { name: 'Connect', exact: true }).click();
 await expect(page.getByText('Adding study sessions to Study')).toBeVisible();
 await page.setViewportSize({ width: 390, height: 844 });
 await page.getByRole('button', { name: 'Connect Apple iCloud Calendar' }).click();
 await expect(page.getByLabel('iCloud calendar link')).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
});

test('keeps the selected date, offers study times, undoes a move and splits at a real step', async ({ page }) => {
 await page.clock.setFixedTime(new Date('2030-01-09T01:00:00Z'));
 await signIn(page, 'premium');
 const plan = roadmap({ assignments: [] });
 const task: Session = {
  id: 'session-a', task_id: 'task-a', title: 'Test the route', instructions: 'Add coverage.',
  steps: [{ text: 'Write the test', minutes: 15 }, { text: 'Test error cases', minutes: 45 }],
  completion_criterion: 'The tests pass.', date: '2030-01-09', start_time: '19:00', duration_minutes: 60,
  status: 'scheduled', missed: false, origin: 'generated', milestone_key: null, skills: [],
 };
 const state = workspace({ planner: { ...initial().planner, config: plan.config, active: plan, active_review: review(plan), active_sessions: [task] } });
 const target = { date: '2030-01-14', start_time: '19:00' };
 await page.route('**/api/v1/roadmaps/**', async route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/calendars')) return route.fulfill({ json: { available: [], connections: [], busy: [], workspace_version: state.version } });
  if (path.endsWith('/free-times')) return route.fulfill({ json: { version: state.version, today: task.date, days: [
   { date: '2030-01-10', kind: 'rest_day', rest_day: true, starts: ['09:00'] },
   { date: target.date, kind: 'study', rest_day: false, starts: [target.start_time] },
  ] } });
  if (path.endsWith('/sessions/move') || path.endsWith('/sessions/save')) {
   const body = route.request().postDataJSON();
   expect(body.expected_version).toBe(state.version);
   if (body.moves) {
    expect(body.moves).toEqual([{ session_id: task.id, ...target }]);
    state.planner.active_sessions = [{ ...task, ...target }];
   } else if (body.changes.split) {
    expect(body.changes.split).toEqual({ minutes: 15, ...target });
    state.planner.active_sessions = [{ ...task, duration_minutes: 15, slots: 2, steps: task.steps!.slice(0, 1) },
     { ...task, ...target, id: 'session-b', duration_minutes: 45, slots: 2, steps: task.steps!.slice(1) }];
   } else {
    expect(body.changes).toEqual({ date: task.date, start_time: task.start_time });
    state.planner.active_sessions = [task];
   }
   state.version++;
  }
  await route.fulfill({ json: state });
 });
 await page.goto('/roadmap?view=week&date=2030-01-14');
 const navigation = page.getByRole('navigation', { name: 'Roadmap views' });
 await expect(navigation.locator('.rv-tabs button')).toHaveText(['Schedule', 'Backlog0', 'Overview', 'Progress']);
 await navigation.getByRole('button', { name: /Backlog/ }).click();
 await navigation.getByRole('button', { name: 'Schedule' }).click();
 await page.getByRole('button', { name: /Add 1h on Mon, 14 Jan 2030 at 19:00/ }).click();
 const dialog = page.getByRole('dialog', { name: 'New task' });
 const suggestions = dialog.getByRole('group', { name: 'Available study times' });
 await expect(suggestions.getByRole('button')).toHaveCount(1);
 await expect(suggestions.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
 await page.keyboard.press('Escape');
 await navigation.getByRole('button', { name: 'Today', exact: true }).click();
 await navigation.getByRole('button', { name: 'Day', exact: true }).click();
 const focus = page.getByRole('region', { name: 'Focus session' });
 await focus.getByRole('button', { name: 'Move' }).click();
 await page.getByRole('button', { name: /^Move to Mon/ }).click();
 await page.getByRole('button', { name: 'Undo', exact: true }).click();
 await focus.getByRole('button', { name: 'I have less time' }).click();
 await expect(page.getByRole('dialog')).toContainText('Continue for 45m on Mon, 14 Jan 2030 at 19:00');
 await page.getByRole('button', { name: 'Start 15m and schedule the rest' }).click();
 await expect(page.getByRole('button', { name: 'Pause timer' })).toHaveText(/15:00/);
 await expect(page.getByRole('dialog').getByRole('group', { name: /^Time:/ })).toHaveAccessibleName(/15/);
 await page.getByRole('button', { name: 'Pause timer' }).click();
 await page.keyboard.press('Escape');
 await expect(focus).toContainText('Resume focus');
 await expect(focus).toContainText('15:00');
 await page.reload();
 await expect(focus).toContainText('Resume focus');
});

test('filters the backlog before asking Pip for times and waits for approval', async ({ page }) => {
 await page.clock.setFixedTime(new Date('2030-01-09T01:00:00Z'));
 await page.setViewportSize({ width: 320, height: 700 });
 await signIn(page);
 const plan = roadmap({ assignments: [] });
 const missed: Session = { id: 'short', task_id: 'a', title: 'Check the examples', instructions: 'Review three examples.',
  completion_criterion: 'The examples run.', date: '2030-01-08', start_time: '19:00', duration_minutes: 15,
  status: 'scheduled', missed: true, origin: 'generated', milestone_key: null, skills: [] };
 const state = workspace({ planner: { ...initial().planner, config: plan.config, active: plan, active_review: review(plan),
  active_sessions: [missed, { ...missed, id: 'long', task_id: 'b', title: 'Build a dashboard', duration_minutes: 60 }] } });
 let writes = 0;
 await page.route('**/api/v1/roadmaps/**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/backlog-plan')) {
   expect(route.request().postDataJSON()).toEqual({ session_ids: ['short'] });
   return route.fulfill({ json: { version: state.version, moves: [{ session_id: missed.id, title: missed.title, duration_minutes: 15, date: '2030-01-14', start_time: '19:00' }] } });
  }
  if (path.endsWith('/sessions/move')) writes++;
  return route.fulfill({ json: state });
 });
 await page.goto('/roadmap?view=backlog');
 await expect(page.getByRole('button', { name: 'Build a dashboard', exact: true })).toBeVisible();
 await page.getByRole('button', { name: '≤ 15m' }).click();
 await expect(page.getByText('Build a dashboard')).toHaveCount(0);
 await page.getByRole('button', { name: 'Suggest times for these tasks' }).click();
 await expect(page.getByRole('button', { name: 'Move 1 task' })).toBeVisible();
 expect(await noOverflow(page)).toBe(true);
 await page.getByRole('button', { name: 'Cancel' }).click();
 expect(writes).toBe(0);
});
