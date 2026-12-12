import { test, expect, type Page } from '@playwright/test';
import { review, roadmap, workspace } from '../fixtures/roadmap-workspace';

async function open(page: Page, path: string, accountType = 'premium') {
 await page.setViewportSize({ width: 1280, height: 800 });
 await page.clock.setFixedTime(new Date('2030-01-09T09:15:00Z'));
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' })); });
 await page.route('**/api/v1/profile**', route => { const url = new URL(route.request().url()).pathname;
  return route.fulfill({ json: url.endsWith('/auth-config') ? { mode: 'email', google_enabled: false } : url.endsWith('/auth/session') ? { id: 'synthetic-owner', name: 'Synthetic User', email_verified: true, provider: 'email', account_type: accountType } : { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } }); });
 const plan = roadmap();
 const state = workspace();
 state.planner = { ...state.planner, active: plan, active_review: review(plan) };
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.goto(path);
}

const pastContent = (page: Page, selector: string) => page.locator(selector).evaluate(element => {
 const main = element.closest('main')!;
 return Math.round(element.getBoundingClientRect().right - (main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight)));
});

async function openPip(page: Page) {
 await page.getByRole('button', { name: 'Open Pip' }).click();
 const panel = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(panel).toBeVisible();
 await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation instanceof CSSAnimation && animation.animationName === 'side-chat-enter').map(animation => animation.finished)));
 return panel;
}

test('the Roadmap week reflows beside the docked chat and the panel stays pinned to the window', async ({ page }) => {
 await open(page, '/roadmap?view=week&date=2030-01-09');
 const calendar = page.locator('.rv-cal');
 await expect(calendar).toBeVisible();
 const panel = await openPip(page);

 const pinned = { x: 1280 - 24 - 420, y: 24, width: 420, height: 800 - 48 };
 expect(await panel.boundingBox()).toEqual(pinned);
 expect((await calendar.boundingBox())!.width).toBeGreaterThanOrEqual(660);
 for (const selector of ['.rv-tabs', '.rv-head', '.rv-week-scroll']) expect(await pastContent(page, selector)).toBeLessThanOrEqual(3);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

 await page.evaluate(() => window.scrollTo(0, 200));
 expect(await panel.boundingBox()).toEqual(pinned);

 await page.getByRole('button', { name: 'Close chat with Pip' }).click();
 await expect(page.locator('#main-content')).toHaveCSS('container-type', 'normal');
});

test('the Calendar stacks its side rail under the week while the chat is docked', async ({ page }) => {
 await open(page, '/calendar');
 const board = page.locator('.cal-main');
 const rail = page.locator('.cal-rail');
 await expect(rail).toBeVisible();
 const beside = async () => (await rail.boundingBox())!.x > (await board.boundingBox())!.x;
 expect(await beside()).toBe(true);

 await openPip(page);
 expect(await beside()).toBe(false);
 expect(await pastContent(page, '.cal-layout')).toBeLessThanOrEqual(0);
});

test('Pip opens the Premium dialog from both plan replies without leaving the chat', async ({ page }) => {
 const at = '2030-01-09T09:15:00Z';
 const chat = { id: 'plans', kind: 'helper', title: 'Explore elo plans', href: null, created_at: at, updated_at: at };
 const destination = { kind: 'page', target: 'upgrade_premium', href: '/profile/billing', label: 'Upgrade to Premium' };
 await page.route('**/api/v1/career/pip/route', route => {
  const { message, chat_id } = route.request().postDataJSON();
  expect(chat_id).toBe(message === 'Yes' ? chat.id : null);
  const reply = message === 'Yes' ? 'Plan every week with Premium.' : 'Want to hear about Premium?';
  return route.fulfill({ json: { chat, reply, destination, offer: null, actions: [] } });
 });
 await open(page, '/calendar', 'free');
 const panel = await openPip(page);
 const input = panel.getByRole('textbox', { name: 'Tell Pip what you need' });
 const buttons = panel.getByRole('button', { name: 'Upgrade to Premium' });
 const dialog = page.getByRole('dialog', { name: /Plan your career/ });
 for (const [index, message] of ['What comes with Free?', 'Yes'].entries()) {
  await input.fill(message);
  await input.press('Enter');
  await expect(buttons).toHaveCount(index + 1);
  await buttons.last().click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(panel).toBeVisible();
 }
});
