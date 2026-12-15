import { test, expect, type Page } from '@playwright/test';
import { review, roadmap, workspace } from '../fixtures/roadmap-workspace';
import { emptyDeclarations, policy } from '../fixtures/cv';
import { featureFlags } from '../../src/lib/feature-flags';

test.use({ viewport: { width: 390, height: 844 } });

async function signIn(page: Page) {
 await page.clock.setFixedTime(new Date('2030-01-09T09:15:00Z'));
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-token', epoch: '1' })); });
 const plan = roadmap();
 const state = workspace();
 state.planner = { ...state.planner, active: plan, active_review: review(plan) };
 const profile = { version: 2, onboarding_complete: true, occupational_status: 'student', school_category: 'university', education_review_required: false, education: { institution: { kind: 'custom', name: 'Synthetic University' }, course: 'Computing', study_year: 3 }, current_study_year: 3 };
 const current = { goal: null, selection_version: 0, dependent_results_need_review: false };
 const answers: Record<string, unknown> = {
  '/api/v1/profile/auth/session': { id: 'synthetic', name: 'Synthetic User', provider: 'local_test', onboarding_complete: true, email_verified: true },
  '/api/v1/profile/auth-config': { mode: 'local_test' },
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

test('the top bar names the page only once its heading has scrolled away', async ({ page }) => {
 await signIn(page);
 await page.goto('/dashboard');
 const title = page.locator('.workspace-topbar > strong');
 await expect(title).toHaveText('Home');
 await expect(title).toHaveCSS('opacity', '0');
 await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
 await expect(title).toHaveCSS('opacity', '1');
 await expect(page.locator('.workspace-topbar')).toBeInViewport();
});

test('Pip stays docked above the tab bar and opens as a sheet with its composer on screen', async ({ page }) => {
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
 expect(await pip.boundingBox()).toEqual(start);
 await page.keyboard.press('Escape');
 await pip.click();
 const panel = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(panel.getByRole('textbox', { name: 'Tell Pip what you need' })).toBeInViewport();
 await expect.poll(async () => { const box = (await panel.boundingBox())!; return [box.width, Math.round(box.y + box.height)]; }).toEqual([390, 844]);
 await expect(pip).toBeHidden();
});

for (const width of [320, 375, 390, 430, 600, 768, 820, 900, 1024, 1180, 1280, 1440, 1920]) {
 test(`/dashboard keeps its hero and cards inside the page at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 });
  await signIn(page);
  await page.goto('/dashboard');
  await expect(page.locator('main h1').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const clipped = await page.evaluate(() => {
   const out: string[] = [];
   for (const box of document.querySelectorAll<HTMLElement>('.ws-home .ws-hero, .ws-home .ws-card')) {
    const edge = box.getBoundingClientRect();
    for (const item of box.querySelectorAll<HTMLElement>('*')) {
     const rect = item.getBoundingClientRect();
     if (rect.width && rect.height && getComputedStyle(item).position !== 'fixed' && (rect.right > edge.right + 1 || rect.left < edge.left - 1)) out.push(`${item.className || item.tagName} in ${box.className}`);
    }
   }
   return out;
  });
  expect(clipped).toEqual([]);
 });
}
