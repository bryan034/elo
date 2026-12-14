import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CvConversation } from '../../src/features/cv-ingestion/types';
import type { SocialsWorkspace } from '../../src/lib/api/socials';
import { clarificationState, emptyDeclarations, emptySkillList, policy, savedCv } from '../fixtures/cv';
import { mockEmptyConversation } from '../fixtures/cv-ui';
import { blankPlanner, planner, review, roadmap, workspace } from '../fixtures/roadmap-workspace';
import { careerFixture } from './career-fixture';

const viewports = [
 { width: 360, height: 800 },
 { width: 390, height: 844 },
 { width: 430, height: 932 },
 { width: 768, height: 1024 },
 { width: 1024, height: 768 },
 { width: 1280, height: 900 },
];
const [smallPhone, phone, , tablet] = viewports;
const introduction = 'Tell Pip what kind of work you enjoy.';
const expert = {
 id: 'analyst', name: 'Synthetic Analyst', role: 'Data Analyst', organisation: 'Synthetic Studio', field: 'Data',
 accepting: true, open_slots: 1, verified: true, years_experience: 5, bio: '', linkedin_url: null, skills: [],
};
const network: SocialsWorkspace = {
 access: 'enabled', credits: 2, experts: [expert], bookings: [], connections: [], incoming: [], saved_expert_ids: [],
 expert_inbox: false, operator: false, expert_application_status: 'none', goal_available: true, goal_role: expert.role,
 recommendations: [{ expert_id: expert.id, role_match: true, field_match: true, matched_skills: [] }],
 recommendation: { expert_id: expert.id, role: expert.role, matched_skills: [] },
};

test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page, baseURL }) => {
 const origin = new URL(baseURL!).origin;
 await page.route(url => url.origin !== origin, route => route.abort('blockedbyclient'));
 await page.clock.setFixedTime(new Date('2030-01-09T12:15:00Z'));
 const responses: Record<string, object> = {
  '/profile/auth-config': { mode: 'email', google_enabled: false, email_password_enabled: true },
  '/profile/auth/attempts': { nonce: 'synthetic-nonce' },
  '/profile/auth/attempts/cancel': { ok: true },
  '/profile/school-categories': [{ id: 'university', label: 'University' }],
 };
 await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;
  const json = responses[path.replace('/api/v1', '')];
  if (!json) {
   await route.abort();
   throw new Error(`Missing synthetic response for ${route.request().method()} ${path}`);
  }
  await route.fulfill({ json });
 });
});

async function openWorkspace(page: Page, viewport: typeof phone, path: string, overrides: Record<string, object> = {}) {
 await page.setViewportSize(viewport);
 await page.addInitScript(() => {
  localStorage.setItem('elo.access-epoch', '1');
  sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
 });
 await mockEmptyConversation(page);
 const profile = {
  version: 1, onboarding_complete: true, occupational_status: 'employed', school_category: 'university',
  education: { course: 'Computing' }, education_review_required: false,
 };
 const responses: Record<string, object> = {
  '/profile/auth/session': { id: 'synthetic', name: 'Synthetic Member', provider: 'email', email_verified: true, account_type: 'premium' },
  '/profile': profile,
  '/profile/companies': [],
  '/profile/industries': [],
  '/profile/billing': { enabled: true, can_manage: true, account_type: 'premium', subscription_state: 'active', week_tokens: 0, premium_acc_access: null, week_price: null, subscription: null },
  '/profile/capabilities': emptyDeclarations,
  '/profile/skills-profile': { version: 0, status: 'empty', saved_at: null, areas: {}, entries: [] },
  '/assessments/skill-ratings': { version: 0, ratings: [] },
  '/career/goals/current': { selection_version: 0, goal: null },
  '/career/workspace': { phase: 'empty' },
  '/career/workspace/progress': { phase: 'empty' },
  '/career/discoveries/current': { available: true, session: null, introduction },
  '/roadmaps/workspace': workspace({ planner: blankPlanner() }),
  '/roadmaps/calendars': { available: ['google', 'apple'], connections: [], busy: [], workspace_version: 0 },
  '/socials/workspace': network,
  '/socials/agenda': [],
  '/socials/conversations': [],
  '/socials/expert-application/status': { status: 'none' },
  '/socials/expert-application': { status: 'none', version: 0, details: null, email_verified: false, challenge: null, reason: null, skills: [] },
  ...overrides,
 };
 await page.route('**/api/v1/**', route => {
  const request = route.request();
  const key = new URL(request.url()).pathname.replace('/api/v1', '');
  if (key === '/profile' && request.method() === 'PATCH') {
   return route.fulfill({ json: { ...profile, ...request.postDataJSON(), version: profile.version + 1 } });
  }
  if (key === '/cv/conversations' && request.method() === 'GET') return route.fulfill({ json: { conversations: [] } });
  const body = responses[key];
  if (!body) return route.fallback();
  return route.fulfill({ json: key.startsWith('/career/') ? careerFixture(request.url(), body) : body });
 });
 await page.goto(path);
}

async function expectPageFits(page: Page) {
 const overflow = await page.evaluate(async () => {
  await document.fonts.ready;
  return document.documentElement.scrollWidth - window.innerWidth;
 });
 expect(overflow, `Horizontal overflow in pixels at ${page.url()}`).toBeLessThanOrEqual(0);
}

async function expectReadableInputs(fields: Locator) {
 const sizes = await fields.evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize)));
 expect(sizes.length).toBeGreaterThan(0);
 for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
}

async function expectPanelFits(panel: Locator) {
 await expect(panel).toBeVisible();
 const bounds = await panel.evaluate(node => {
  const { left, right } = node.getBoundingClientRect();
  return { left, right, width: window.innerWidth, overflow: node.scrollWidth - node.clientWidth };
 });
 expect(bounds.left).toBeGreaterThanOrEqual(0);
 expect(bounds.right).toBeLessThanOrEqual(bounds.width);
 expect(bounds.overflow).toBeLessThanOrEqual(0);
}

test('Google sign-in adapts to rotation without resizing or centring the desktop button', async ({ page }) => {
 await page.route('**/api/v1/profile/auth-config', route => route.fulfill({
  json: { mode: 'google', google_enabled: true, email_password_enabled: true },
 }));
 await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
  contentType: 'application/javascript',
  body: `window.google = { accounts: { id: {
   initialize() {}, disableAutoSelect() {},
   renderButton(host, options) {
    const button = document.createElement('button');
    button.textContent = 'Synthetic Google button';
    button.style.width = (options.width ?? 310) + 'px';
    host.appendChild(button);
   }
  } } };`,
 }));
 await page.setViewportSize({ width: 1280, height: 900 });
 await page.goto('/login');
 const button = page.getByRole('button', { name: 'Synthetic Google button' });
 await expect(button).toHaveCSS('width', '310px');
 const block = page.locator('.access-google');
 expect((await block.locator('p').boundingBox())!.x).toBeCloseTo((await block.boundingBox())!.x);
 for (const viewport of [smallPhone, { width: 844, height: 390 }, phone, { width: 1280, height: 900 }]) {
  await page.setViewportSize(viewport);
  const available = Math.floor((await block.boundingBox())!.width);
  await expect(button).toHaveCSS('width', `${available < 320 ? available : 310}px`);
  await expectPanelFits(block);
  await expectPageFits(page);
 }
});

for (const viewport of viewports) {
 const size = `${viewport.width}x${viewport.height}`;

 test(`public entry and sign-in fit at ${size}`, async ({ page }) => {
  await page.setViewportSize(viewport);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Create account', exact: true })).toBeVisible();
  await expectPageFits(page);
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('Email address')).toBeEditable();
  await expect(page.getByLabel('Password', { exact: true })).toBeEditable();
  if (viewport.width <= 820) await expectReadableInputs(page.locator('.access-form input:enabled:visible'));
  await expectPageFits(page);
 });

 test(`workspace pages fit and leave room for navigation at ${size}`, async ({ page }) => {
  await openWorkspace(page, viewport, '/dashboard');
  const routes: [string, Locator][] = [
   ['/dashboard', page.getByRole('heading', { name: /Welcome back/ })],
   ['/profile', page.getByRole('button', { name: 'Edit profile' })],
   ['/profile/billing', page.getByRole('region', { name: 'Current plan' })],
   ['/settings', page.getByRole('button', { name: 'Connect Google Calendar' })],
   ['/calendar', page.getByRole('region', { name: viewport.width <= 640 ? 'Day calendar' : 'Week calendar' })],
   ['/chats-socials', page.getByRole('searchbox', { name: 'Search experts' })],
   ['/chats-socials/apply', page.getByLabel('Full name')],
  ];
  for (const [path, ready] of routes) {
   await test.step(path, async () => {
    if (path !== '/dashboard') await page.goto(path);
    await expect(ready).toBeVisible();
    if (path === '/dashboard') await expect(page.getByText('Checking your progress…')).toBeHidden();
    await expectPageFits(page);
    const tabs = page.locator('.workspace-tabbar');
    if (viewport.width <= 820) {
     await expect(tabs).toBeInViewport();
     const pip = (await page.getByRole('button', { name: 'Open Pip' }).boundingBox())!;
     expect(pip.y + pip.height).toBeLessThanOrEqual((await tabs.boundingBox())!.y);
     await expect(tabs.getByRole('button', { name: 'More' })).toBeInViewport({ ratio: 1 });
     const main = page.locator(path === '/dashboard' ? '.app:has(.ws-page) > main' : '.app > main');
     expect(await main.evaluate(node => parseFloat(getComputedStyle(node).paddingBottom))).toBeGreaterThanOrEqual(84);
    } else {
     await expect(tabs).toBeHidden();
     await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    }
   });
  }
 });
}

test('landscape navigation, Pip and the tour avoid phone cutouts in either orientation', async ({ page }) => {
 const cdp = await page.context().newCDPSession(page);
 await openWorkspace(page, { width: 667, height: 375 }, '/settings');
 const launch = page.getByRole('button', { name: 'Give me a tour' });
 await expect(launch).toBeVisible();
 for (const width of [667, 844]) {
  await page.setViewportSize({ width, height: 390 });
  for (const left of [48, 0]) {
   const right = 48 - left;
   await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left, right, bottom: 21 } });
   const main = page.locator('#main-content');
   await expect.poll(async () => (await main.boundingBox())!.x).toBeGreaterThanOrEqual(left);
   const box = (await main.boundingBox())!;
   expect(box.x + box.width).toBeLessThanOrEqual(width - right);
   if (width <= 820) {
    const tabs = page.locator('.workspace-tabbar');
    expect(await tabs.evaluate(node => parseFloat(getComputedStyle(node).paddingBottom))).toBeGreaterThanOrEqual(21);
    if (left) await expect(tabs).toHaveCSS('padding-left', '48px');
    const pip = (await page.getByRole('button', { name: 'Open Pip' }).boundingBox())!;
    expect(pip.x + pip.width).toBeLessThanOrEqual(width - right);
    expect(await tabs.getByRole('button', { name: 'More' }).evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(width - right);
   } else {
    expect((await page.getByRole('complementary', { name: 'Workspace' }).boundingBox())!.x).toBeGreaterThanOrEqual(left);
   }
   await expectPageFits(page);
  }
 }
 await page.getByRole('button', { name: 'Open Pip' }).click();
 const chat = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(chat).toHaveCSS('padding-right', '48px');
 await expectPanelFits(chat);
 await page.keyboard.press('Escape');
 await expect(chat).toBeHidden();
 await launch.click();
 await page.getByRole('button', { name: 'Show me around' }).click();
 await expect(page.locator('.tour-spot')).toBeVisible();
 const spot = (await page.locator('.tour-spot').boundingBox())!;
 const card = (await page.locator('.tour-card').boundingBox())!;
 expect(spot.height).toBeGreaterThanOrEqual(40);
 expect(Math.max(spot.y - card.y - card.height, card.y - spot.y - spot.height)).toBeGreaterThanOrEqual(15);
 expect(card.y + card.height).toBeLessThanOrEqual(390 - 21);
 await page.getByRole('button', { name: 'Skip tour' }).click();
 await expect(page.getByRole('dialog')).toBeHidden();
});

test('the portrait tour keeps the start of the tall Roadmap planner visible', async ({ page }) => {
 const state = workspace();
 const comparison = { version: 0, ready: true, model_available: true, issues: [], result: null, operation: null,
  stale: false, evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', reasons: [] } };
 await openWorkspace(page, phone, '/settings', {
  '/cv/policy': policy, '/cv': { cvs: [], selection: { cv_id: null, version: 0 } },
  '/roadmaps/workspace': state, '/roadmaps/planner/runway': state.planner.runway,
  '/assessments/context': comparison, '/assessments/current': comparison,
 });
 await page.getByRole('button', { name: 'Give me a tour' }).click();
 const tour = page.getByRole('dialog');
 await tour.getByRole('button', { name: 'Show me around' }).click();
 for (const path of ['/career-goal', '/cv', '/career-goal']) {
  await expect(page).toHaveURL(new URL(path, page.url()).href);
  await tour.getByRole('button', { name: 'Next', exact: true }).click();
 }
 await expect(tour.getByRole('heading', { name: 'Make a plan that fits your week.' })).toBeVisible();
 const planner = page.locator('[data-tour="roadmap-settings"]');
 await expect(planner).toBeVisible();
 const spot = tour.locator('.tour-spot');
 await expect(spot).toBeVisible();
 await expect.poll(async () => (await planner.boundingBox())!.y - (await spot.boundingBox())!.y).toBeCloseTo(6, 0);
 const target = (await planner.boundingBox())!;
 expect(target.y).toBeGreaterThanOrEqual(0);
 expect(target.y + target.height).toBeGreaterThan(phone.height);
 const highlight = (await spot.boundingBox())!;
 expect(highlight.height).toBeGreaterThanOrEqual(60);
 expect((await tour.locator('.tour-card').boundingBox())!.y - highlight.y - highlight.height).toBeGreaterThanOrEqual(15);
});

test('Jobs styles fit a narrow docked workspace and keep application actions clear of Pip', async ({ page }) => {
 await page.setViewportSize({ width: 1280, height: 800 });
 await page.setContent(`
  <div class="app">
   <div class="workspace-topbar"></div>
   <main style="container: workspace / inline-size; width: 580px">
    <section class="job-search-page">
     <form class="job-search-form"><label class="job-field">Search</label><label class="job-field job-place">Location</label></form>
     <div class="job-search-panel">Filters</div>
    </section>
    <section class="job-application-check">
     <p>Did you apply to the analyst role at Synthetic Studio?</p>
     <div class="job-application-check-actions"><button>Yes, I applied</button><button>No</button></div>
    </section>
    <div class="workspace-pip" data-size="large"><button class="workspace-pip-toggle" style="--pip-x:1">Pip</button></div>
   </main>
   <nav class="workspace-tabbar"></nav>
  </div>`);
 for (const name of ['globals', 'elo-theme', 'pip-chat', 'jobs']) await page.addStyleTag({ path: `src/styles/${name}.css` });
 await expect(page.locator('.job-search-panel')).toHaveCSS('position', 'static');
 await expect(page.locator('.job-search-panel')).toHaveCSS('overflow-y', 'visible');
 await expect(page.locator('.job-field').first()).toHaveCSS('flex-basis', '100%');
 await expect(page.locator('.job-place')).toHaveCSS('border-left-width', '0px');
 await page.locator('main').evaluate(node => node.removeAttribute('style'));
 await page.setViewportSize(smallPhone);
 await expectPageFits(page);
 const card = page.locator('.job-application-check');
 await expectPanelFits(card);
 expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(await page.locator('.workspace-topbar').evaluate(node => node.getBoundingClientRect().bottom));
 expect(await card.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual((await page.locator('.workspace-pip-toggle').boundingBox())!.y);
});

test('Escape dismisses the billing dialog and returns focus before More opens', async ({ page }) => {
 await openWorkspace(page, smallPhone, '/profile/billing', {
  '/profile/billing': { enabled: true, can_manage: true, account_type: 'premium', subscription_state: 'active',
   week_tokens: 0, premium_acc_access: null, week_price: null,
   subscription: { unit_amount: 799, currency: 'sgd', interval: 'month', period_end: '2030-02-05T00:00:00Z', cancel_at_period_end: false } },
 });
 const menu = page.getByRole('button', { name: 'More', exact: true });
 await page.getByRole('button', { name: 'Cancel plan' }).click();
 const dialog = page.getByRole('dialog', { name: 'Cancel Premium?' });
 await expectPanelFits(dialog);
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();
 await expect(page.getByRole('button', { name: 'Cancel plan' })).toBeFocused();
 await menu.click();
 await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
 await expect(menu).toHaveAttribute('aria-expanded', 'true');
 await page.keyboard.press('Escape');
 await expect(menu).toBeFocused();
 await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

function activeWorkspace() {
 const active = roadmap();
 const task = active.assignments[0];
 task.status = 'completed';
 task.completed_at = '2030-01-09T12:00:00Z';
 const week = { week_start: active.first_planning_week, start_date: task.date, end_date: '2030-01-13' };
 const milestone = active.milestones[0];
 return workspace({ planner: planner({
  active, active_review: review(active),
  overview: {
   target_date: active.config.target_date, interview_date: null, readiness: 0.5, summary: active.summary,
   achievable_by_target: active.deadline_outcome.achievable_by_target, beyond_deadline: [], expectations: [],
   milestones: [{
    key: milestone.key, name: milestone.title, start_date: milestone.projected_start, target_date: milestone.projected_end,
    outcome: milestone.demonstrable_outcome, gap_names: ['Python'], estimated_minutes: 240, status: 'in_progress', tasks_total: 1, tasks_completed: 1,
   }],
   syllabus: [{ gap_id: 'python', name: 'Python', kind: 'job_skill', first_week: 0, last_week: 0, status: 'on_track' }],
   time: {
    budget_minutes_per_week: 300, budget_minutes_per_day: 45, recommended_minutes_per_day: null,
    needed_minutes: 240, available_minutes: 690, blocked_minutes: 0, shortfall_minutes: 0, extra_minutes_per_week: null,
    recommended_minutes_per_week: null, short_gap_names: [], recommendation: null,
   },
   weeks: [{
    ...week, locked: false, objective: task.task, expected_outcome: task.completion_criterion, topic: 'Python', minutes: 60,
    planned: true, status: 'planned', milestone_key: milestone.key, milestone_name: milestone.title, gap_names: ['Python'],
    covers: ['Testing'], tasks_total: 1, tasks_completed: 1,
   }],
  },
  week_summary: {
   ...week, block_id: 'synthetic-block', focus: task.task, skills: ['Python'], planned_minutes: 60, budget_minutes: 300,
   tasks_total: 1, study_days: 1, rest_days: 4, last_week: null, skills_projection: [],
   priorities: [{ name: 'Python', kind: 'job_skill', priority: 1, new_minutes: 60, carried_minutes: 0 }],
   carried: { minutes: 0, tasks: [] }, added: { tasks: 1, minutes: 60, categories: [{ category: 'practice', tasks: 1 }] },
   daily_limit_minutes: null, days: [{ date: task.date, new_minutes: 60, carried_minutes: 0 }],
   trackers: { longest_session_minutes: { value: 60, previous: null }, days_over_limit: { value: 0, previous: null }, new_tasks: { value: 1, previous: null } },
   history: [{ week_start: week.week_start, tasks: 1, completed: 1, rescheduled: 0, not_done: 0, to_do: 0, current: true }],
  },
 }) });
}

test('Week overview separates the daily limit, heaviest day and seven durations on narrow screens', async ({ page }) => {
 const state = activeWorkspace();
 const summary = state.planner.week_summary!;
 summary.start_date = summary.week_start;
 summary.daily_limit_minutes = 90;
 summary.days = Array.from({ length: 7 }, (_, index) => ({
  date: `2030-01-${String(index + 7).padStart(2, '0')}`, new_minutes: index === 6 ? 90 : 80, carried_minutes: 0,
 }));
 summary.study_days = 7;
 summary.rest_days = 0;
 summary.planned_minutes = 570;
 await openWorkspace(page, smallPhone, '/roadmap', { '/roadmaps/workspace': state });
 await page.getByRole('navigation', { name: 'Roadmap views' }).getByRole('button', { name: 'Week overview' }).click();
 const plot = page.getByRole('img', { name: /Minutes planned per day/ });
 await expect(plot.getByText('Daily limit 1h 30m')).toBeVisible();
 await expect(plot.getByText('1h 20m', { exact: true })).toHaveCount(6);
 await expect(plot.getByText('Heaviest')).toBeVisible();
 for (const width of [320, 390, 768]) {
  await page.setViewportSize({ width, height: 844 });
  await expectPageFits(page);
  const collisions = await plot.locator('.wo-limit em, .wo-tag, .wo-val').evaluateAll(labels => {
   const boxes = labels.map(label => label.getBoundingClientRect());
   return boxes.some((a, i) => boxes.slice(i + 1).some(b =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
  });
  expect(collisions, `overlapping workload labels at ${width}px`).toBe(false);
 }
});

test('Calendar wraps a long next study day title inside its phone panel', async ({ page }) => {
 const state = activeWorkspace();
 const plan = state.planner.active!;
 const title = 'configure_data_transformation_for_warehouse_tables';
 plan.assignments.push({ ...plan.assignments[0], id: 'a2', key: 'a2', task: title, date: '2030-01-10', status: 'scheduled', completed_at: null });
 state.planner.active_review = review(plan);
 await openWorkspace(page, { width: 320, height: 800 }, '/calendar', { '/roadmaps/workspace': state });
 const panel = page.getByRole('region', { name: 'Next study day' });
 await expect(panel.getByRole('button', { name: new RegExp(title) })).toBeVisible();
 await expectPanelFits(panel);
 await expectPageFits(page);
});

test('desktop Pip keeps its placement through phone docking, resizing and reload', async ({ page }) => {
 const desktop = { width: 1280, height: 900 };
 await openWorkspace(page, desktop, '/dashboard');
 const pip = page.getByRole('button', { name: 'Open Pip' });
 const tabs = page.locator('.workspace-tabbar');
 await expect(pip).toBeInViewport();
 const start = (await pip.boundingBox())!;
 await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
 await page.mouse.down();
 await page.mouse.move(240, 560);
 await expect.poll(async () => (await pip.boundingBox())!.x).toBeCloseTo(240 - start.width / 2, 0);
 expect((await pip.boundingBox())!.y).toBeCloseTo(560 - start.height / 2, 0);
 await page.mouse.move(165, 400, { steps: 8 });
 await page.mouse.up();
 const moved = (await pip.boundingBox())!;
 expect(moved.x).toBeCloseTo(165 - start.width / 2, 0);
 expect(moved.y).toBeCloseTo(400 - start.height / 2, 0);
 await page.setViewportSize(phone);
 await expect(tabs).toBeInViewport();
 const docked = (await pip.boundingBox())!;
 expect(docked.y + docked.height).toBeLessThanOrEqual((await tabs.boundingBox())!.y);
 await pip.press('ArrowUp');
 expect(await pip.boundingBox()).toEqual(docked);
 await page.setViewportSize(desktop);
 await expect.poll(() => pip.boundingBox()).toEqual(moved);
 await expect(pip).toHaveAttribute('aria-expanded', 'false');
 await page.reload();
 await expect(pip).toBeInViewport();
 await expect.poll(() => pip.boundingBox()).toEqual(moved);
 await pip.press('ArrowUp');
 expect((await pip.boundingBox())!.y).toBeLessThan(moved.y);
 await pip.click();
 await expect(page.getByRole('region', { name: 'Ask Pip for help' })).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(pip).toBeFocused();
});

test.describe('phone touch controls', () => {
 test.use({ isMobile: true, hasTouch: true });

 test('taps open and dismiss Pip and More on the phone layout', async ({ page }) => {
  await openWorkspace(page, phone, '/dashboard');
  const pip = page.getByRole('button', { name: 'Open Pip' });
  await expect(pip).toBeInViewport();
  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.tap();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toBeHidden();
  await pip.tap();
  const chat = page.getByRole('region', { name: 'Ask Pip for help' });
  await expect(chat).toBeVisible();
  await chat.getByRole('button', { name: 'Close chat with Pip' }).tap();
  await expect(chat).toBeHidden();
 });
});

test('Home task feedback clears Pip and the bottom tabs', async ({ page }) => {
 const active = roadmap();
 const task = active.assignments[0];
 task.task_id = 'synthetic-task';
 const state = workspace({ planner: planner({ active, active_review: review(active) }) });
 await openWorkspace(page, smallPhone, '/dashboard', {
  '/roadmaps/workspace': state,
  '/roadmaps/planner/tasks/status': activeWorkspace(),
 });
 const checkbox = page.getByRole('checkbox', { name: task.task });
 await checkbox.click();
 const toast = page.locator('.ws-toast.show');
 await expect(toast).toHaveText('Marked as done');
 await expect(toast).toBeInViewport({ ratio: 1 });
 const bottom = await toast.evaluate(node => node.getBoundingClientRect().bottom);
 for (const selector of ['.workspace-pip-toggle', '.workspace-tabbar']) {
  expect(bottom).toBeLessThanOrEqual((await page.locator(selector).boundingBox())!.y);
 }
});

for (const viewport of [smallPhone, phone]) {
 test(`profile actions stay clickable above the tab bar at ${viewport.width}px`, async ({ page }) => {
  await openWorkspace(page, viewport, '/profile');
  await page.getByRole('button', { name: 'Edit profile' }).click();
  const actions = page.locator('.profile-editor-actions');
  const save = actions.getByRole('button', { name: 'Save changes' });
  await expect(save).toBeEnabled();
  await expect(actions).toHaveCSS('position', 'sticky');
  await expectPageFits(page);
  const before = (await actions.boundingBox())!.y;
  await page.evaluate(() => window.scrollTo(0, 100));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await actions.boundingBox())!.y).toBeCloseTo(before, 0);
  await expect(save).toBeInViewport({ ratio: 1 });
  const bar = page.locator('.workspace-tabbar');
  await expect(bar).toBeInViewport();
  expect(await actions.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual((await bar.boundingBox())!.y);
  expect(await save.evaluate(button => {
   const { x, y, width, height } = button.getBoundingClientRect();
   return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button')?.textContent;
  })).toBe('Save changes');
  await save.click({ timeout: 3000 });
  await expect(page.getByText('Profile updated.')).toBeVisible();
 });

 test(`Career Discovery keeps the return link visible at ${viewport.width}px`, async ({ page }) => {
  await openWorkspace(page, viewport, '/career-goal/discovery');
  await expect(page.getByRole('log')).toContainText(introduction);
  const back = page.getByRole('link', { name: 'Back to Career Goal', exact: true });
  await expect(back).toHaveClass(/goal-chat-logo/);
  await expect(back).toHaveAttribute('href', '/career-goal');
  await expect(back).toBeInViewport();
  const box = (await back.boundingBox())!;
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  const input = page.getByRole('textbox', { name: 'Message Pip' });
  expect(await input.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Open Pip' })).toBeHidden();
  await expect(page.locator('.agent-compose-row')).toBeInViewport({ ratio: 1 });
  await expectPageFits(page);
 });

 test(`roadmap planner fits at ${viewport.width}px`, async ({ page }) => {
  const state = workspace();
  const comparison = { version: 0, ready: true, model_available: true, issues: [], result: null, operation: null,
   stale: false, evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', reasons: [] } };
  await openWorkspace(page, viewport, '/roadmap', {
   '/roadmaps/workspace': state, '/roadmaps/planner/runway': state.planner.runway,
   '/assessments/context': comparison, '/assessments/current': comparison,
  });
  await expect(page.getByRole('button', { name: /Edit Monday block/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create roadmap' })).toBeEnabled();
  await expectPageFits(page);
 });

 test(`all seven active roadmap views fit at ${viewport.width}px`, async ({ page }) => {
  await openWorkspace(page, viewport, '/roadmap', { '/roadmaps/workspace': activeWorkspace() });
  const navigation = page.getByRole('navigation', { name: 'Roadmap views' });
  for (const name of ['Today', 'Week', 'Month', 'Overview', 'Week overview', 'Progress', 'Backlog, 0 items']) {
   await test.step(name, async () => {
    const tab = navigation.getByRole('button', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    if (name === 'Overview') await expect(page.getByRole('heading', { name: 'Week by week' })).toBeVisible();
    if (name === 'Week overview') await expect(page.getByRole('region', { name: 'Trackers' })).toBeVisible();
    await expectPageFits(page);
   });
  }
 });

 test(`Calendar reveals the stacked day panel and fits all seven month columns at ${viewport.width}px`, async ({ page }) => {
  await openWorkspace(page, viewport, '/calendar', { '/roadmaps/workspace': activeWorkspace() });
  const controls = page.getByRole('group', { name: 'Calendar view' });
  await expect(controls.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
  await controls.getByRole('button', { name: 'Week' }).click();
  const week = page.getByRole('region', { name: 'Week calendar' });
  const panel = page.locator('.cal-rail .cal-panel');
  await expect(week.locator('.cal-session')).toBeVisible();
  const board = (await week.boundingBox())!;
  expect((await panel.boundingBox())!.y).toBeGreaterThanOrEqual(board.y + board.height);
  await expectPageFits(page);
  await week.locator('.cal-session').click();
  await expect(panel.getByRole('link', { name: 'Open in Roadmap' })).toBeInViewport();
  await expect(panel).toBeInViewport({ ratio: 0.95 });
  await controls.getByRole('button', { name: 'Month' }).click();
  const month = page.getByRole('region', { name: 'Month calendar' });
  await expect(month.locator('.rv-month-head span')).toHaveCount(7);
  await expectPanelFits(month.locator('.rv-month-scroll'));
  const columns = await month.locator('.rv-month-head span').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().right));
  expect(columns[6]).toBeLessThanOrEqual(viewport.width);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await expectPageFits(page);
 });

 test(`the coffee chat request drawer fits at ${viewport.width}px`, async ({ page }) => {
  await openWorkspace(page, viewport, '/chats-socials', {
   [`/socials/experts/${expert.id}/slots`]: [{ id: 'synthetic-slot', version: 1, starts_at: '2030-01-11T11:00:00Z', durations: [30, 60] }],
  });
  await page.getByRole('link', { name: 'Coffee chats' }).click();
  await page.getByRole('button', { name: 'Request a chat', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: `Request a chat with ${expert.name}` });
  await drawer.getByRole('radio', { name: /11 Jan/ }).check();
  const question = drawer.getByRole('textbox', { name: /What would you like to ask/ });
  await question.fill('How do you review a dashboard?');
  await expectReadableInputs(question);
  await expectPanelFits(drawer);
  await expectPageFits(page);
  await page.setViewportSize({ width: 844, height: 390 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 47, bottom: 21 } });
  await expect.poll(async () => question.evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(844 - 47);
  await expectPanelFits(drawer);
  await drawer.getByRole('button', { name: 'Close' }).click();
  await expect(drawer).toBeHidden();
 });
}

test('CV review keeps a tall transcript and expands the Topics checklist at 390px', async ({ page }) => {
 const cv = savedCv('mobile-review');
 const project = cv.items[0];
 const question = 'Which part of the dashboard did you build?';
 const conversation: CvConversation = {
  id: 'review-chat', cv_id: cv.id, purpose: 'skills_profile', revision: 1, read_only: false, previous_conversation_id: null,
  active_question: { id: 'q1', item_id: project.id, title: project.title, question }, context: null,
  interview: { status: 'reviewing', reviewed_items: 0, total_items: 2, estimates: [], topics: [
   { id: project.id, title: project.title, status: 'current', validation: 'unverified' },
   { id: 'internship', title: 'Internship', status: 'pending' },
  ] },
  messages: [{ id: 'm1', sequence: 1, role: 'assistant', text: question, question_id: 'q1', actions: [], created_at: cv.updated_at }],
  next_before: null, limits: { max_message_chars: 4000, max_messages: 500 },
 };
 await openWorkspace(page, phone, `/cv?review=${cv.id}`, {
  '/cv': { cvs: [cv], selection: { cv_id: cv.id, version: 1 } },
  '/cv/policy': policy,
  '/cv/skills': { ...emptySkillList, cv_id: cv.id, cv_version: cv.version, skills: [{ key: 'name:python', name: 'Python', basis: 'none', sources: [] }] },
  [`/cv/${cv.id}`]: cv,
  [`/cv/${cv.id}/clarifications`]: clarificationState(cv),
  '/cv/conversations': conversation,
  [`/cv/conversations/${conversation.id}`]: conversation,
 });
 await expect(page.getByText(question, { exact: true })).toBeVisible();
 await expect(page.getByRole('textbox', { name: 'Message Pip' })).toBeEditable();
 const toggle = page.locator('.cv-topics-toggle');
 const topics = page.getByRole('group', { name: 'Review topics' });
 const items = topics.getByRole('listitem');
 const skip = topics.getByRole('button', { name: 'Skip all remaining' });
 await expect(toggle).toBeInViewport();
 await expect(toggle).toHaveAttribute('aria-expanded', 'false');
 await expect(toggle.getByRole('img', { name: 'Unverified sections' })).toBeVisible();
 await expect(page.locator('.cv-rail-warning')).toBeHidden();
 await expect(topics.locator('ol')).toBeHidden();
 await expect(skip).toBeHidden();
 await expectPageFits(page);
 const transcript = (await page.locator('.cv-chat-messages').boundingBox())!;
 expect(transcript.height / phone.height).toBeGreaterThanOrEqual(0.7);
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-expanded', 'true');
 await expect(page.locator('.cv-rail-warning')).toBeVisible();
 await expect(items.first()).toContainText('could not be verified');
 await expect(items).toHaveCount(2);
 await expect(items.first()).toBeVisible();
 await expect(items.last()).toBeVisible();
 await expect(skip).toBeVisible();
 await expectPageFits(page);
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-expanded', 'false');
 await expect(skip).toBeHidden();
 const cdp = await page.context().newCDPSession(page);
 const composer = page.getByRole('textbox', { name: 'Message Pip' });
 const send = page.getByRole('button', { name: 'Send message', exact: true });
 expect(await composer.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
 await expect(page.getByRole('button', { name: 'Open Pip' })).toBeHidden();
 await expect(send).toBeInViewport({ ratio: 1 });
 await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
 await composer.fill('I built the dashboard and the charts.');
 await expect(send).toBeEnabled();
 expect(await send.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(phone.height - 34);
 await composer.fill('A longer answer about the project. '.repeat(18));
 await expect(composer).toBeInViewport({ ratio: 1 });
 expect(await send.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(phone.height - 34);
 await page.setViewportSize({ width: 667, height: 375 });
 await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 44, bottom: 21 } });
 await expect(send).toBeInViewport({ ratio: 1 });
 await expectPageFits(page);
});

test('portrait task actions clear the home indicator once in both display modes', async ({ page }) => {
 const state = activeWorkspace();
 const title = state.planner.active!.assignments[0].task;
 await openWorkspace(page, phone, '/roadmap?view=day', { '/roadmaps/workspace': state });
 const cdp = await page.context().newCDPSession(page);
 await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
 await page.getByRole('button', { name: title, exact: true }).click();
 const dialog = page.getByRole('dialog', { name: title });
 const actions = dialog.locator('.tm-actions');
 const bottomGap = () => actions.evaluate(node => window.innerHeight - node.getBoundingClientRect().bottom);
 await expect(actions).toBeInViewport({ ratio: 1 });
 await expect.poll(bottomGap).toBeCloseTo(34 + 12, 0);
 await dialog.getByRole('button', { name: 'Full screen', exact: true }).click();
 await expect(dialog.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
 await expect.poll(bottomGap).toBeCloseTo(34 + 12, 0);
});

test('full-screen task controls stay inside both landscape safe areas', async ({ page }) => {
 const state = activeWorkspace();
 const title = state.planner.active!.assignments[0].task;
 await openWorkspace(page, { width: 844, height: 390 }, '/roadmap?view=day', { '/roadmaps/workspace': state });
 await page.getByRole('button', { name: title, exact: true }).click();
 const dialog = page.getByRole('dialog', { name: title });
 await dialog.getByRole('button', { name: 'Full screen', exact: true }).click();
 const cdp = await page.context().newCDPSession(page);
 for (const left of [47, 0]) {
  const right = 47 - left;
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left, right, bottom: 21 } });
  await expect.poll(async () => (await dialog.locator('.tm-lead').boundingBox())!.x).toBeGreaterThanOrEqual(left);
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect.poll(async () => close.evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(844 - right);
  await expectPanelFits(dialog);
 }
 await dialog.getByRole('button', { name: 'Exit full screen' }).click();
 await expect(dialog.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
});

test('task dialogs fit at 360px with readable fields and two rows of five confidence ratings', async ({ page }) => {
 const state = activeWorkspace();
 const title = state.planner.active!.assignments[0].task;
 await openWorkspace(page, smallPhone, '/roadmap?view=day', { '/roadmaps/workspace': state });
 await page.getByRole('button', { name: title, exact: true }).click();
 const dialog = page.getByRole('dialog', { name: title });
 await expectPanelFits(dialog);
 await expectPanelFits(dialog.locator('.tm-body'));
 const notes = dialog.getByRole('textbox', { name: /Notes for/ });
 await expect(notes).toBeEditable();
 await expectReadableInputs(notes);
 const ratings = dialog.getByRole('radiogroup', { name: /How confident/ }).getByRole('radio');
 await expect(ratings).toHaveCount(10);
 const buttons = await ratings.evaluateAll(nodes => nodes.map(node => {
  const { top, left, width, height } = node.getBoundingClientRect();
  return { top, left, width, height };
 }));
 for (const [index, button] of buttons.entries()) {
  expect(button.width).toBeGreaterThanOrEqual(40);
  expect(button.top).toBe(buttons[index < 5 ? 0 : 5].top);
  expect(button.left).toBe(buttons[index % 5].left);
  if (index % 5) expect(button.left).toBeGreaterThanOrEqual(buttons[index - 1].left + buttons[index - 1].width);
 }
 expect(buttons[5].top).toBeGreaterThanOrEqual(buttons[0].top + buttons[0].height);
 await expectPageFits(page);
 await page.keyboard.press('Escape');
 await expect(dialog).toBeHidden();
 await page.getByRole('button', { name: 'Add a task', exact: true }).click();
 const newTask = page.getByRole('dialog', { name: 'New task' });
 await expect(newTask.getByLabel('Task name')).toBeEditable();
 await expectReadableInputs(newTask.locator('input:enabled:visible, textarea:enabled:visible'));
 await expectPanelFits(newTask);
 await expectPanelFits(newTask.locator('.tm-body'));
});

test('the page stays interactive beside an open chat on a 1024px screen', async ({ page }) => {
 await openWorkspace(page, { width: 1024, height: 768 }, '/dashboard');
 await page.getByRole('button', { name: 'Open Pip' }).click();
 const chat = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(chat).toBeVisible();
 await expect(page.locator('.side-chat-backdrop')).toBeHidden();
 await expect(page.locator('body')).not.toHaveCSS('overflow-y', 'hidden');
 const home = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home' });
 await home.focus();
 await page.keyboard.press('Tab');
 await expect(chat.locator(':focus')).toHaveCount(0);
 await expect(chat).toBeVisible();
});

for (const viewport of [tablet, { width: 1280, height: 800 }]) {
 test(`Pip ${viewport === tablet ? 'closes from the backdrop' : 'docks beside the workspace'} at ${viewport.width}x${viewport.height}`, async ({ page }) => {
  await openWorkspace(page, viewport, '/dashboard');
  const pip = page.getByRole('button', { name: 'Open Pip' });
  await expect(page.getByRole('heading', { name: /Welcome back/ })).toBeVisible();
  await pip.click();
  const chat = page.getByRole('region', { name: 'Ask Pip for help' });
  const backdrop = page.locator('.side-chat-backdrop');
  await expect(chat).toBeVisible();
  await expectPageFits(page);
  if (viewport === tablet) {
   await expect(backdrop).toBeVisible();
   await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
   await expect(backdrop).toHaveCSS('background-color', 'color(srgb 0 0 0 / 0.36)');
   const first = chat.getByRole('button').first();
   await first.focus();
   await page.keyboard.press('Shift+Tab');
   await expect(chat.locator(':focus')).toHaveCount(1);
   await backdrop.click({ position: { x: 40, y: 200 } });
  } else {
   await expect(backdrop).toBeHidden();
   const home = (await page.locator('.ws-home').boundingBox())!;
   expect(home.x + home.width).toBeLessThanOrEqual((await chat.boundingBox())!.x);
   await chat.getByRole('button', { name: 'Close chat with Pip' }).click();
  }
  await expect(chat).toBeHidden();
  await expect(backdrop).toBeHidden();
  await expect(pip).toHaveAttribute('aria-expanded', 'false');
  await expect(pip).toBeFocused();
 });
}
