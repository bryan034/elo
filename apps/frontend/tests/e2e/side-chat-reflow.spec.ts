import { test, expect, type Page } from '@playwright/test';
import { review, roadmap, workspace } from '../fixtures/roadmap-workspace';

async function open(page: Page, path: string) {
 await page.setViewportSize({ width: 1280, height: 800 });
 await page.clock.setFixedTime(new Date('2030-01-09T09:15:00Z'));
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' })); });
 await page.route('**/api/v1/profile**', route => { const url = new URL(route.request().url()).pathname;
  return route.fulfill({ json: url.endsWith('/auth-config') ? { mode: 'email', google_enabled: false } : url.endsWith('/auth/session') ? { id: 'synthetic-owner', name: 'Synthetic User', email_verified: true, provider: 'email', account_type: 'premium' } : { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } }); });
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
