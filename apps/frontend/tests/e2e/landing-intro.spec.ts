import { expect, test } from '@playwright/test';

test('Pip welcomes visitors on every direct visit and hands off to the homepage', async ({ page }) => {
 const errors: string[] = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto('/');
 const skip = page.getByRole('button', { name: 'Skip intro' });
 await expect(skip).toBeVisible();
 await expect(page.locator('.intro-pip')).toHaveAttribute('transform', /translate/);
 await expect(skip).toBeHidden({ timeout: 6500 });
 await expect(page.locator('.access-welcome-pip')).toHaveCSS('opacity', '1');
 await page.evaluate(() => localStorage.setItem('elo.intro-seen', '1'));
 await page.reload();
 await expect(skip).toBeVisible();
 await skip.click();
 await expect(skip).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('phone visitors can skip straight to sign in', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await page.goto('/');
 await page.getByRole('button', { name: 'Skip intro' }).click();
 await expect(page.locator('.landing-intro')).toHaveCount(0);
 await page.getByRole('link', { name: 'Sign in' }).click();
 await expect(page).toHaveURL(/\/login/);
});

test('reduced motion and links to sections bypass the introduction', async ({ page, context }) => {
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await page.goto('/');
 await expect(page.locator('.landing-intro')).toHaveCount(0);
 await page.emulateMedia({ reducedMotion: 'no-preference' });
 await page.goto('/#example');
 await expect(page.locator('#example-title')).toBeInViewport();
 await context.addCookies([{ name: 'elo-motion', value: 'reduce', url: page.url() }]);
 await page.goto('/');
 await page.reload();
 await expect(page.locator('.landing-intro')).toHaveCount(0);
 expect(await page.evaluate(() => localStorage.getItem('elo.intro-seen'))).toBeNull();
});
