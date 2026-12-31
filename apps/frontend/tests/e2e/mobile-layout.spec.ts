import { test, expect, type Page } from '@playwright/test';
import { blankPlanner, review, roadmap, workspace } from '../fixtures/roadmap-workspace';
import careerWorkspace from '../fixtures/career-workspace.json';
import { emptyDeclarations, emptySkillList, policy, savedCv } from '../fixtures/cv';
import { featureFlags } from '../../src/lib/feature-flags';

test.use({ viewport: { width: 390, height: 844 } });

async function signIn(page: Page, name = 'Synthetic User') {
 await page.clock.setFixedTime(new Date('2030-01-09T09:15:00Z'));
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-token', epoch: '1' })); });
 const plan = roadmap();
 const state = workspace();
 state.planner = { ...state.planner, active: plan, active_review: review(plan) };
 const profile = { version: 2, onboarding_complete: true, occupational_status: 'student', school_category: 'university', education_review_required: false, education: { institution: { kind: 'custom', name: 'Synthetic University' }, course: 'Computing', study_year: 3 }, current_study_year: 3 };
 const current = { goal: null, selection_version: 0, dependent_results_need_review: false };
 const mode = process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' ? 'email' : 'local_test';
 const answers: Record<string, unknown> = {
  '/api/v1/profile/auth/session': { id: 'synthetic', name, provider: mode, onboarding_complete: true, email_verified: true },
  '/api/v1/profile/auth-config': { mode },
  '/api/v1/profile/school-categories': [],
  '/api/v1/profile/planning-inputs': { profile_version: 1, planning_revision: 0, ready: false, issues: [], availability_periods: [] },
  '/api/v1/profile/skills-profile': { version: 0, status: 'empty', saved_at: null, areas: {}, entries: [] },
  '/api/v1/profile/capabilities': emptyDeclarations,
  '/api/v1/cv/policy': policy,
  '/api/v1/cv': { cvs: [], selection: { cv_id: null, version: 0 } },
  '/api/v1/career/goals/current': current,
  '/api/v1/career/workspace': { phase: 'empty', current, session_id: null, revision: 0, kind: null, research_id: null, research_version: null, coverage: [], error: null, expires_at: null, exploration_id: null },
  '/api/v1/career/workspace/progress': { phase: 'empty', session_id: null, revision: 0, goal_id: null, selection_version: 0, result_version: null, research_id: null, activities: [], error: null },
  '/api/v1/career/discoveries/current': { session: null },
  '/api/v1/roadmaps/calendars': { available: [], connections: [], busy: [], workspace_version: 0 },
  '/api/v1/roadmaps/dashboard-source': { version: 1, active: plan, active_review: review(plan), task_readiness: {} },
  '/api/v1/roadmaps/learning': { has_roadmap: false, roadmap_id: null, skills_total: 0, skills_started: 0, skills_done: 0, steps: [] },
  '/api/v1/roadmaps/workspace': state,
  '/api/v1/socials/agenda': [],
 };
 await page.route('**/api/**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.startsWith('/api/v1/assessments/')) return route.fulfill({ json: { version: 0, stale: false, ready: false, model_available: true, result: null, operation: null, issues: [] } });
  if (path in answers) return route.fulfill({ json: answers[path] });
  if (path === '/api/v1/profile') return route.fulfill({ json: profile });
  return route.fulfill({ status: 404, json: { detail: 'not mocked' } });
 });
}

const tabbar = (page: Page) => page.getByRole('navigation', { name: 'Main sections' });
const moreTab = (page: Page) => tabbar(page).getByRole('button', { name: 'More' });

async function plannedHome(page: Page, options: { restDay?: boolean; name?: string } = {}) {
 await signIn(page, options.name);
 const plan = roadmap();
 plan.milestones[0].title = 'SQL for analysis';
 plan.assignments = ['Review table keys', 'Practise SQL joins', 'Compare query results', 'Rehearse your answer'].map((title, i) => ({
  ...plan.assignments[0], id: `session-${i}`, key: `session-${i}`, task_id: `task-${i}`, title,
  date: options.restDay ? '2030-01-10' : '2030-01-09',
  start_time: ['09:00', '10:00', '13:00', '17:30'][i], duration_minutes: [10, 25, 15, 20][i],
  status: i || options.restDay ? 'scheduled' : 'completed',
 }));
 const state = workspace();
 state.planner = { ...state.planner, active: plan, active_review: review(plan) };
 await page.route('**/career/goals/current', route => route.fulfill({ json: careerWorkspace.current }));
 await page.route('**/cv/skills', route => route.fulfill({ json: { ...emptySkillList, skills: [{ key: 'sql', name: 'SQL', basis: 'declared', sources: [] }] } }));
 await page.route('**/roadmaps/workspace*', route => route.fulfill({ json: state }));
 await page.goto('/dashboard');
 await expect(page.locator('.ws-tl-card')).toHaveCount(1);
 await page.evaluate(() => document.fonts.ready);
 return state;
}

test('desktop Home keeps the milestone timeline above today’s tasks', async ({ page }, testInfo) => {
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await page.setViewportSize({ width: 1440, height: 960 });
 await plannedHome(page);
 for (const width of [1440, 1024, 601]) {
  await page.setViewportSize({ width, height: 960 });
  const hero = page.getByRole('region', { name: 'Welcome back, Synthetic.' });
  await expect(hero.getByText('SQL for analysis')).toBeVisible();
  const tasks = page.getByRole('list', { name: 'Today’s tasks' });
  const start = tasks.getByRole('link', { name: 'Start session' });
  await expect(start).toBeVisible();
  await expect(start).toHaveAttribute('href', '/roadmap?view=day&date=2030-01-09&task=session-1');
  await expect(tasks.getByRole('link', { name: /Compare query results/ })).toHaveAttribute('href', '/roadmap?view=day&date=2030-01-09&task=session-2');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await hero.boundingBox())!.y).toBeLessThan((await tasks.boundingBox())!.y);
  await page.screenshot({ path: testInfo.outputPath(`home-${width}.png`), fullPage: true, animations: 'disabled' });
 }
});

test('phone Home puts the next session and today’s tasks before milestones', async ({ page }, testInfo) => {
 await plannedHome(page, { name: 'Maya Tan' });
 const start = page.getByRole('link', { name: 'Start session' });
 const tasks = page.getByRole('list', { name: 'Today’s tasks' });
 const pip = page.getByRole('button', { name: 'Open Pip' });
 await expect(start).toHaveAttribute('href', '/roadmap?view=day&date=2030-01-09&task=session-1');
 await expect(tasks.getByRole('checkbox').first()).toBeChecked();
 await expect(page.getByText('Practise SQL joins', { exact: true })).toHaveCount(1);
 await expect(tasks.getByRole('checkbox')).toHaveCount(3);
 for (const [width, height] of [[360, 800], [375, 667], [390, 844], [430, 932]]) {
  await page.setViewportSize({ width, height });
  await expect(start).toBeInViewport({ ratio: 1 });
  const last = (await tasks.getByRole('link').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual((await tabbar(page).boundingBox())!.y);
  expect((await pip.boundingBox())!.y).toBeLessThan((await tasks.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`home-${width}.png`) });
 }
 await pip.click();
 await page.getByRole('button', { name: 'Close chat with Pip' }).click();
 await expect(pip).toBeFocused();
 await start.click();
 const dialog = page.getByRole('dialog', { name: 'Practise SQL joins' });
 await expect(dialog.getByRole('button', { name: 'Pause timer' })).toBeVisible();
 await page.clock.setFixedTime(new Date('2030-01-09T09:17:00Z'));
 await dialog.getByRole('button', { name: 'Pause timer' }).click();
 await expect(dialog.getByRole('button', { name: 'Resume timer' })).toBeVisible();
 await page.goto('/dashboard');
 await start.click();
 await expect(dialog.getByRole('button', { name: 'Pause timer' })).toContainText('23:00');
});

test.describe('phone Home with a touch screen', () => {
 test.use({ hasTouch: true, isMobile: true });

 test('Pip keeps keyboard focus in the sheet and returns it to the real opener', async ({ page }) => {
  await plannedHome(page);
  const trigger = page.getByRole('button', { name: 'Open Pip' });
  const dialog = page.getByRole('dialog', { name: 'Ask Pip for help' });
  const close = dialog.getByRole('button', { name: 'Close chat with Pip' });
  await trigger.press('Enter');
  await expect(close).toBeFocused();
  await page.locator('.ws-check').first().evaluate(button => button.focus());
  await expect(close).toBeFocused();
  for (const key of ['Tab', 'Shift+Tab']) {
   for (let i = 0; i < 12; i++) {
    await page.keyboard.press(key);
    expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
   }
  }
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.tap();
  await close.tap();
  await expect(trigger).toBeFocused();
  await trigger.tap();
  await page.setViewportSize({ width: 601, height: 844 });
  await expect(page.getByRole('region', { name: 'Ask Pip for help' })).toBeVisible();
  const task = page.getByRole('checkbox', { name: 'Practise SQL joins' });
  await task.focus();
  await expect(task).toBeFocused();
  await page.setViewportSize({ width: 600, height: 844 });
  await expect(close).toBeFocused();
  await close.tap();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('checkbox', { name: 'Practise SQL joins' })).toBeEnabled();
 });

 for (const action of ['What can I do here?', 'Send message', 'Enter in the composer']) {
  test(`Pip keeps focus in the sheet while “${action}” is pending and after a failure`, async ({ page }) => {
   await plannedHome(page);
   const pending = Promise.withResolvers<void>();
   await page.route('**/career/pip/route', async route => {
    await pending.promise;
    await route.fulfill({ status: 503, json: {} });
   });
   await page.getByRole('button', { name: 'Open Pip' }).press('Enter');
   const dialog = page.getByRole('dialog', { name: 'Ask Pip for help' });
   const composer = dialog.getByRole('textbox');
   if (action !== 'What can I do here?') await composer.fill('Help me get started');
   const trigger = action === 'Enter in the composer' ? composer : dialog.getByRole('button', { name: action });
   await trigger.press('Enter');
   await expect(dialog.getByRole('status', { name: 'Pip is thinking' })).toBeVisible();
   expect.soft(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
   pending.resolve();
   await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
   expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
   if (trigger === composer) await expect(composer).toBeFocused();
  });
 }

 test('a save failure stays by its task above the tabs and Retry repeats the same update', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const state = await plannedHome(page, { name: 'Maya Tan' });
  const items = state.planner.active!.assignments;
  items.push(...['Review notes', 'Write summary'].map((title, i) => ({
   ...items[3], title, id: 'extra-' + i, key: 'extra-' + i, task_id: 'extra-' + i, start_time: i ? '19:00' : '18:00',
  })));
  await page.reload();
  const requests: { session_id: string; mutation_id: string }[] = [];
  await page.route('**/roadmaps/planner/tasks/status', route => {
   requests.push(route.request().postDataJSON());
   if (requests.length === 1) return route.fulfill({ status: 503, json: {} });
   items[1].status = 'completed';
   state.version++;
   return route.fulfill({ json: state });
  });
  const task = page.getByRole('checkbox', { name: 'Practise SQL joins' });
  await task.tap();
  const retry = page.getByRole('button', { name: 'Retry saving Practise SQL joins' });
  await expect(task).not.toBeChecked();
  await expect(task).toHaveAccessibleDescription('Couldn’t save this change.');
  await expect(retry).toBeInViewport({ ratio: 1 });
  const box = (await retry.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y + box.height).toBeLessThanOrEqual((await tabbar(page).boundingBox())!.y);
  await retry.tap();
  await expect(task).toBeChecked();
  await expect(retry).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[0].session_id).toBe(items[1].id);
  expect(requests[1]).toEqual(requests[0]);
 });
});

test('phone Home opens a session with room to tap the time, navigation and timer controls', async ({ page }) => {
 await plannedHome(page, { name: 'Maya Tan' });
 await page.getByRole('link', { name: 'Start session' }).click();
 const dialog = page.getByRole('dialog', { name: 'Practise SQL joins' });
 const pause = dialog.getByRole('button', { name: 'Pause timer' });
 await expect(pause).toBeVisible();
 for (const width of [320, 360, 390, 430, 600]) {
  await page.setViewportSize({ width, height: 800 });
  const sizes = await dialog.locator('.tm-seg, .tm-nav button, .tm-timer button, .notes-toolbar button').evaluateAll(nodes =>
   nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    return { name: node.getAttribute('aria-label'), width, height };
   }));
  expect(sizes.length).toBeGreaterThanOrEqual(10);
  expect(sizes.filter(size => size.width < 44 || size.height < 44), String(width)).toEqual([]);
  expect(await dialog.locator('.tm-head').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
 }
 await pause.click();
 await expect(dialog.getByRole('button', { name: 'Resume timer' })).toBeVisible();
 await dialog.getByRole('button', { name: 'Reset timer' }).click();
 await expect(dialog.getByRole('button', { name: 'Start timer' })).toBeVisible();
});

test('phone Home respects the saved dark theme and opens task details without starting a timer', async ({ page, baseURL }, testInfo) => {
 await page.context().addCookies([{ name: 'elo-theme', value: 'dark', url: baseURL! }]);
 await plannedHome(page);
 await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
 await expect(page.getByRole('link', { name: 'Start session' })).toBeVisible();
 await page.screenshot({ path: testInfo.outputPath('home-dark.png'), animations: 'disabled' });
 await page.getByRole('link', { name: /Compare query results/ }).click();
 const dialog = page.getByRole('dialog', { name: 'Compare query results' });
 await expect(dialog.getByRole('button', { name: 'Start timer' })).toBeVisible();
});

test('phone Home shows the next planned day and honours a hidden Pip', async ({ page }, testInfo) => {
 await page.addInitScript(() => localStorage.setItem('elo.pip.hidden', '1'));
 await plannedHome(page, { restDay: true });
 await expect(page.getByRole('heading', { name: 'Rest day' })).toBeVisible();
 await expect(page.getByRole('link', { name: /Next on 10 Jan/ })).toHaveAttribute('href', '/roadmap?view=day&date=2030-01-10&task=session-0');
 await expect(page.getByRole('link', { name: 'Start session' })).toHaveCount(0);
 await expect(page.getByRole('button', { name: 'Open Pip' })).toHaveCount(0);
 await page.screenshot({ path: testInfo.outputPath('rest-day.png'), animations: 'disabled' });
});

test('phone Home advances after completion and allows undo on a finished day', async ({ page }) => {
 const state = await plannedHome(page);
 const assignments = state.planner.active!.assignments;
 await page.route('**/roadmaps/planner/tasks/status', route => {
  const change = route.request().postDataJSON();
  const item = assignments.find(row => row.id === change.session_id && row.task_id === change.task_id)!;
  item.status = change.status === 'completed' ? 'completed' : 'scheduled';
  state.version++;
  return route.fulfill({ json: state });
 });
 const start = page.getByRole('link', { name: 'Start session' });
 const task = (name: string) => page.getByRole('checkbox', { name });
 await task('Practise SQL joins').click();
 await expect(start).toHaveAttribute('href', /task=session-2$/);
 await task('Compare query results').click();
 await expect(start).toHaveAttribute('href', /task=session-3$/);
 await task('Rehearse your answer').click();
 await expect(page.getByRole('heading', { name: 'You’re done for today' })).toBeVisible();
 await expect(start).toHaveCount(0);
 await task('Review table keys').press('Space');
 await expect(start).toHaveAttribute('href', /task=session-0$/);
});

for (const path of ['/dashboard', '/career-goal', '/cv', '/roadmap', '/calendar', '/profile', '/settings']) {
 test(`${path} fits a phone screen under the tab bar`, async ({ page }) => {
  await signIn(page);
  await page.goto(path);
  await expect(page.locator('main h1').first()).toBeVisible();
  for (const name of ['Home', 'Goal', 'Skills', 'Roadmap']) await expect(tabbar(page).getByRole('link', { name })).toBeVisible();
  await expect(moreTab(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 });
}

test('phone calendar changes days and keeps the selection on resize', async ({ page }) => {
 await signIn(page);
 await page.goto('/calendar');
 const days = page.getByRole('group', { name: 'Days this week' });
 await expect(days.getByRole('button')).toHaveCount(7);
 const next = days.getByRole('button').nth(1);
 await next.click();
 await expect(next).toHaveAttribute('aria-pressed', 'true');
 await page.setViewportSize({ width: 601, height: 844 });
 await expect(days).toBeHidden();
 await page.setViewportSize({ width: 600, height: 844 });
 await expect(next).toHaveAttribute('aria-pressed', 'true');
});

test('Home keeps an unreviewed CV with skills ahead of evaluation and planning', async ({ page }, testInfo) => {
 await signIn(page);
 const cv = savedCv();
 await page.route('**/career/goals/current', route => route.fulfill({ json: careerWorkspace.current }));
 await page.route('**/cv/skills', route => route.fulfill({ json: { ...emptySkillList, cv_id: cv.id, cv_version: cv.version, skills: [{ key: 'python', name: 'Python', basis: 'declared', sources: [] }] } }));
 await page.route('**/cv/' + cv.id, route => route.fulfill({ json: cv }));
 await page.route('**/roadmaps/workspace*', route => route.fulfill({ json: workspace({ planner: blankPlanner() }) }));
 await page.goto('/dashboard');
 const hero = page.getByRole('region', { name: /Welcome back/ });
 await expect(hero.getByRole('link', { name: 'Continue CV review' })).toHaveAttribute('href', '/cv');
 await expect(hero.locator('[aria-current=step]')).toContainText('Skills Profile');
 await expect(page.getByRole('link', { name: 'Compare my skills' })).toHaveCount(0);
 for (const width of [320, 390, 820, 960, 1280]) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
  const action = hero.getByRole('link', { name: 'Continue CV review' });
  await expect(action).toBeInViewport({ ratio: 1 });
  if (width <= 820) {
   const box = (await action.boundingBox())!;
   expect(box.y + box.height).toBeLessThanOrEqual((await tabbar(page).boundingBox())!.y);
  }
  await expect.poll(() => hero.evaluate(el => {
   const bounds = el.getBoundingClientRect();
   return Array.from(el.querySelectorAll('a')).every(link => link.getBoundingClientRect().right <= bounds.right);
  })).toBe(true);
  if (width === 390 || width === 1280) await page.screenshot({ path: testInfo.outputPath(`setup-${width}.png`), animations: 'disabled' });
 }
});

test('More closes when switching to the sidebar and stays closed on return', async ({ page }) => {
 await signIn(page);
 await page.goto('/calendar');
 await moreTab(page).click();
 const sheet = page.getByRole('dialog', { name: 'More' });
 await expect(sheet.getByRole('button', {name:'Close'})).toBeFocused();
 await page.keyboard.press('Shift+Tab');
 await expect(sheet.getByRole('button', {name:'Sign out'})).toBeFocused();
 await page.setViewportSize({ width: 1024, height: 768 });
 await expect(page.getByRole('complementary', {name:'Workspace'}).getByRole('link', {name:'Calendar', exact:true})).toBeFocused();
 await page.setViewportSize({ width: 390, height: 844 });
 await expect(moreTab(page)).toHaveAttribute('aria-expanded', 'false');
 await expect(sheet).toHaveCount(0);
});

test('More opens a sheet with the remaining pages and returns focus when closed', async ({ page }, testInfo) => {
 await signIn(page);
 await page.goto('/dashboard');
 await moreTab(page).click();
 const sheet = page.getByRole('dialog', { name: 'More' });
 for (const name of ['Network', 'Calendar', ...(featureFlags.jobs ? ['Search Jobs'] : []), ...(featureFlags.settings ? ['Settings'] : [])]) await expect(sheet.getByRole('link', { name, exact: true })).toBeVisible();
 await expect(sheet.getByRole('button', { name: 'Pip chats' })).toBeVisible();
 await expect(sheet.getByRole('link', { name: 'Open profile for Synthetic User' })).toBeVisible();
 await expect(sheet.getByRole('button', { name: 'Sign out' })).toBeInViewport();
 await page.screenshot({ path: testInfo.outputPath('more-sheet.png') });
 await page.keyboard.press('Escape');
 await expect(sheet).toHaveCount(0);
 await expect(moreTab(page)).toBeFocused();
 await moreTab(page).click();
 await sheet.getByRole('link', { name: 'Calendar', exact: true }).click();
 await expect(page).toHaveURL(/\/calendar$/);
 await expect(sheet).toHaveCount(0);
 await expect(moreTab(page)).toHaveAttribute('aria-current', 'true');
});

test('Events and Jobs respect development switches on mobile, desktop and direct visits', async ({ page }) => {
 await signIn(page);
 const requests: string[] = [];
 page.on('request', request => requests.push(new URL(request.url()).pathname));
 await page.goto('/calendar');
 await expect(page.getByRole('group', { name: 'Days this week' })).toBeVisible();
 await moreTab(page).click();
 const sheet = page.getByRole('dialog', { name: 'More' });
 await expect(sheet.getByRole('link', { name: 'Calendar', exact: true })).toBeVisible();
 const events = featureFlags.eventDiscovery || featureFlags.eventHosting;
 await expect(sheet.locator('a[href^="/events"]')).toHaveCount(events ? 1 : 0);
 await expect(sheet.locator('a[href="/jobs"]')).toHaveCount(featureFlags.jobs ? 1 : 0);
 await page.keyboard.press('Escape');
 await page.setViewportSize({ width: 1280, height: 720 });
 const sidebar = page.getByRole('complementary', { name: 'Workspace' });
 await expect(sidebar.getByRole('link', { name: 'Calendar', exact: true })).toBeVisible();
 await expect(sidebar.locator('a[href^="/events"]')).toHaveCount(events ? 1 : 0);
 await expect(sidebar.locator('a[href="/jobs"]')).toHaveCount(featureFlags.jobs ? 1 : 0);
 const chats = sidebar.getByRole('button', { name: 'Pip chats' });
 const bell = sidebar.getByRole('button', { name: /Notifications/ });
 await expect(bell).toBeVisible();
 await expect.poll(async () => {
  const toggle = await chats.boundingBox();
  const notifications = await bell.boundingBox();
  return !!toggle && !!notifications && toggle.y + toggle.height <= notifications.y;
 }).toBe(true);
 const blocked = [
  ...(!events ? ['/events'] : []),
  ...(!featureFlags.eventDiscovery ? ['/events/explore', '/events/saved'] : []),
  ...(!featureFlags.eventHosting ? ['/events/going', '/events/hosting', '/events/hosting/new', '/events/hosting/example/edit', '/events/community/example'] : []),
  ...(!featureFlags.jobs ? ['/jobs'] : []),
 ];
 for (const path of blocked) {
  const response = await page.goto(path);
  expect.soft(response?.status(), path).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: '404' }), path).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This page could not be found.' }), path).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first(), path).toBeAttached();
 }
 const active = [
  ...(events ? [{ path: '/events', selector: '.events-workspace' }] : []),
  ...(featureFlags.jobs ? [{ path: '/jobs', selector: '.jobs' }] : []),
 ];
 for (const area of active) {
  await page.goto(area.path);
  const content = page.locator(area.selector);
  const pip = page.getByRole('button', { name: 'Open Pip', exact: true });
  await expect(content).toBeVisible();
  for (const width of [1280, 821, 820]) {
   await page.setViewportSize({ width, height: 720 });
   await expect(pip).toBeVisible();
   if (width === 1280) {
    await pip.click();
    const panel = page.getByRole('region', { name: 'Ask Pip for help' });
    await expect(panel).toBeVisible();
    await expect(pip).toBeHidden();
    await expect.poll(async () => {
     const section = await content.boundingBox();
     const chat = await panel.boundingBox();
     return !!section && !!chat && section.x + section.width <= chat.x;
    }).toBe(true);
    await page.getByRole('button', { name: 'Close chat with Pip' }).click();
    await expect(pip).toBeFocused();
   }
   await expect.poll(async () => {
    const section = await content.boundingBox();
    const launcher = await pip.boundingBox();
    return !!section && !!launcher && section.x + section.width <= launcher.x;
   }, { message: 'Pip should leave the controls on ' + area.path + ' clear at ' + width + 'px' }).toBe(true);
  }
 }
 if (!featureFlags.eventDiscovery) expect(requests.filter(path => path.startsWith('/api/v1/socials/events/external'))).toEqual([]);
 if (!featureFlags.eventHosting) expect(requests.filter(path => path.startsWith('/api/v1/socials/events/community'))).toEqual([]);
 if (!featureFlags.jobs) expect(requests.filter(path => path.startsWith('/api/v1/jobs'))).toEqual([]);
});

test('the top bar names the page only once its heading has scrolled away', async ({ page }) => {
 await signIn(page);
 await page.goto('/dashboard');
 const heading = page.getByRole('heading', { level: 1, name: /Welcome back/ });
 await expect(heading).toBeInViewport();
 await expect(page.locator('[data-tour-pending]')).toHaveCount(0);
 const title = page.locator('.workspace-topbar > strong');
 await expect(title).toHaveText('Home');
 await expect(title).toHaveCSS('opacity', '0');
 await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
 await expect(heading).not.toBeInViewport();
 await expect(title).toHaveCSS('opacity', '1');
 await expect(page.locator('.workspace-topbar')).toBeInViewport();
});

test('Pip rests above the tab bar, can be dragged, and opens as a sheet with its composer on screen', async ({ page }) => {
 await signIn(page);
 await page.goto('/roadmap');
 const pip = page.getByRole('button', { name: 'Open Pip' });
 await expect(pip).toHaveCSS('width', '56px');
 const start = (await pip.boundingBox())!;
 const bar = (await tabbar(page).boundingBox())!;
 expect(start.y + start.height).toBeLessThanOrEqual(bar.y);
 expect(start.x + start.width).toBe(390 - 16);
 const clearance = await page.locator('#main-content').evaluate(main => parseFloat(getComputedStyle(main).paddingBottom));
 expect(clearance).toBeGreaterThanOrEqual(844 - start.y);
 await page.mouse.move(start.x + 28, start.y + 28);
 await page.mouse.down();
 await page.mouse.move(start.x - 100, start.y - 200, { steps: 4 });
 await page.mouse.up();
 const moved = (await pip.boundingBox())!;
 expect(moved.x).toBeLessThan(start.x - 50);
 expect(moved.y).toBeLessThan(start.y - 100);
 expect(moved.y + moved.height).toBeLessThanOrEqual(bar.y);
 await page.keyboard.press('Escape');
 await pip.click();
 const panel = page.getByRole('dialog', { name: 'Ask Pip for help' });
 await expect(panel.getByRole('textbox', { name: 'Tell Pip what you need' })).toBeInViewport();
 await expect.poll(async () => { const box = (await panel.boundingBox())!; return [box.width, Math.round(box.y + box.height)]; }).toEqual([390, 844]);
 await expect(pip).toBeHidden();
});

for (const locked of [true, false]) {
 test(`dashboard keeps daily tasks and ${locked ? 'a locked preview' : 'four milestones'} inside their cards`, async ({ page }) => {
  await signIn(page);
  const plan = roadmap();
  const first = plan.milestones[0];
  plan.milestones = [
   { ...first, title: 'Build AI and machine-learning foundations', projected_end: '2030-01-13' },
   ...[14, 18, 22].map(day => ({ ...first, id: `m${day}`, key: `m${day}`, title: locked ? '' : 'Evaluate model performance', projected_start: `2030-01-${day}`, projected_end: `2030-01-${day + 3}` })),
  ];
  const skill = 'Selecting AI approaches for a research question';
  const sessions = Array.from({ length: 30 }, (_, i) => ({
   id: `s${i}`, task_id: `t${i}`, title: 'Assess a supervised-model option', date: `2030-01-${String(9 + Math.floor(i / 6)).padStart(2, '0')}`,
   start_time: '12:00', duration_minutes: 60, status: 'scheduled', milestone_key: first.key, skills: [{ name: skill }],
  }));
  const state = workspace();
  await page.route('**/career/goals/current', route => route.fulfill({ json: careerWorkspace.current }));
  await page.route('**/cv/skills', route => route.fulfill({ json: { ...emptySkillList, skills: [{ key: 'python', name: 'Python', basis: 'declared', sources: [] }], skill_groups: { Python: 'Technical coding' }, skill_subgroups: {} } }));
  await page.route('**/roadmaps/workspace*', route => route.fulfill({ json: { ...state, planner: {
   ...state.planner, active: plan, active_review: review(plan), active_sessions: sessions,
   overview: { weeks: [{ locked, start_date: '2030-01-14', end_date: '2030-01-27' }] },
  } } }));
  await page.goto('/dashboard');
  await expect(page.locator('.ws-tl-head .meta').first()).toHaveText('0 of 30 sessions');
  await expect(page.locator('.ws-tl-card')).toHaveCount(locked ? 1 : 4);
  if (locked) await expect(page.locator('.ws-tl-lock')).toBeVisible();
  await expect(page.locator('.ws-todo-meta .ws-pill').first()).toHaveText(skill);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 390, 430, 600, 768, 820, 821, 900, 1024, 1180, 1280, 1440, 1920]) {
   await page.setViewportSize({ width, height: 1000 });
   await expect(page.locator('.phone-today')).toHaveCount(width <= 600 ? 1 : 0);
   expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Page overflow at ${width}px`).toBe(true);
   const label = page.locator('.ws-tl-head .meta').first();
   expect(await label.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))), `Session count wraps at ${width}px`).toBe(true);
   const clipped = await page.evaluate(() => {
    const out: string[] = [];
    for (const box of document.querySelectorAll<HTMLElement>('.ws-home .ws-hero, .ws-home .ws-tl-card, .ws-home .ws-card, .ws-home .ws-todo li')) {
     const edge = box.getBoundingClientRect();
     for (const item of box.querySelectorAll<HTMLElement>('*')) {
      const rect = item.getBoundingClientRect();
      if (rect.width && rect.height && getComputedStyle(item).position !== 'fixed' && (rect.right > edge.right + 1 || rect.left < edge.left - 1)) out.push(`${item.className || item.tagName} in ${box.className}`);
     }
    }
    return out;
   });
   expect(clipped, `Clipped at ${width}px`).toEqual([]);
  }
 });
}

test('profile gives names and editor fields room beside the sidebar', async ({ page }) => {
 await signIn(page);
 await page.setViewportSize({ width: 900, height: 900 });
 await page.goto('/profile');
 const identity = page.locator('.profile-hero-identity');
 await expect(identity).toBeVisible();
 expect(await identity.evaluate(el => el.clientWidth >= el.parentElement!.clientWidth - 1)).toBe(true);
 await page.getByRole('button', { name: 'Edit profile' }).click();
 const fields = page.locator('.profile-editor-fields').first();
 await expect(fields).toBeVisible();
 expect(await fields.evaluate(el => el.clientWidth > el.parentElement!.clientWidth * 0.8)).toBe(true);
});

test('calendar waits for the roadmap before declaring a day empty and recovers after failure', async ({ page }) => {
 await signIn(page);
 let release!: () => void;
 const delay = new Promise<void>(resolve => { release = resolve; });
 await page.route('**/roadmaps/workspace**', async route => {
  await delay;
  await route.fulfill({ status: 503, json: {} });
 }, { times: 1 });
 await page.goto('/calendar');
 await expect(page.getByRole('status', { name: 'Loading calendar…' })).toBeVisible();
 await expect(page.getByText('Nothing planned')).toHaveCount(0);
 release();
 await expect(page.getByText(/Your roadmap sessions could not be loaded/)).toBeVisible();
 await expect(page.getByText('Nothing planned')).toHaveCount(0);
 await page.getByRole('button', { name: 'Retry loading' }).click();
 await expect(page.getByRole('group', { name: 'Days this week' })).toBeVisible();
});
