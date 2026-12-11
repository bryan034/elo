import { expect, test, type Page } from '@playwright/test';
import type { BillingView } from '../../src/lib/api/billing';

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic';
const portalUrl = 'https://billing.stripe.com/p/session/synthetic';
const weekCheckoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic_weeks';
const freeView = (): BillingView => ({ enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false, week_tokens: 0, premium_acc_access: null, week_price: { unit_amount: 249, currency: 'sgd' } });

async function signIn(page: Page, handlers: { status: () => BillingView; sessionPlan?: () => BillingView['account_type']; checkout: () => string; weeks?: (quantity: number) => string }) {
  await page.addInitScript(() => {
    if (location.hostname !== '127.0.0.1') return;
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
  });
  await page.route('**/api/v1/profile**', route => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case '/api/v1/profile/auth-config': return route.fulfill({ json: { mode: 'email' } });
      case '/api/v1/profile/school-categories': return route.fulfill({ json: [] });
      case '/api/v1/profile/auth/session': return route.fulfill({ json: {
        id: 'synthetic', name: 'Synthetic user', provider: 'email', email_verified: true, account_type: handlers.sessionPlan?.() ?? 'free',
      } });
      case '/api/v1/profile/billing': return route.fulfill({ json: handlers.status() });
      case '/api/v1/profile/billing/checkout':
        expect(request.method()).toBe('POST');
        expect(request.headers()['x-elo-session']).toBe('synthetic-session');
        expect(request.postData()).toBeNull();
        return route.fulfill({ json: { url: handlers.checkout() } });
      case '/api/v1/profile/billing/weeks':
        expect(request.method()).toBe('POST');
        expect(request.headers()['x-elo-session']).toBe('synthetic-session');
        return route.fulfill({ json: { url: handlers.weeks?.(request.postDataJSON().quantity) ?? '' } });
      case '/api/v1/profile/billing/portal':
        expect(request.method()).toBe('POST');
        expect(request.headers()['x-elo-session']).toBe('synthetic-session');
        return route.fulfill({ json: { url: portalUrl } });
      default: return route.fulfill({ json: { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } });
    }
  });
}

test('opens Stripe Checkout from My profile and confirms Premium before opening the portal', async ({ page, baseURL }) => {
  const view = freeView();
  let sessionReadsWithPremium = 0;
  await signIn(page, {
    status: () => view,
    sessionPlan: () => {
      if (view.account_type === 'premium') sessionReadsWithPremium++;
      return view.account_type;
    },
    checkout: () => { view.can_manage = true; return checkoutUrl; },
  });
  await page.route(checkoutUrl, route => route.fulfill({ contentType: 'text/html', body: `<a href="${baseURL}/profile/billing?checkout=complete">Return to elo</a>` }));
  await page.route(portalUrl, route => route.fulfill({ contentType: 'text/html', body: '<h1>Stripe customer portal</h1>' }));

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/profile');
  await page.getByRole('button', { name: /Plan and billing/ }).click();
  const upgrade = page.getByRole('dialog', { name: /Plan your career/ });
  await expect(upgrade).toBeVisible();
  await expect(page).toHaveURL(/\/profile$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await upgrade.getByRole('button', { name: 'Upgrade to Premium' }).click();
  await expect(page).toHaveURL(checkoutUrl);
  await page.getByRole('link', { name: 'Return to elo' }).click();
  const plan = page.getByRole('region', { name: 'Current plan' });
  await expect(plan.getByRole('status')).toContainText('Stripe is still confirming Premium access');
  await expect(plan.getByText('Free', { exact: true })).toBeVisible();
  view.account_type = 'premium';
  view.subscription_state = 'active';
  await plan.getByRole('button', { name: 'Check status' }).click();
  await expect(plan.getByRole('status')).toContainText('Premium access is active');
  await expect.poll(() => sessionReadsWithPremium).toBeGreaterThan(0);
  await plan.getByRole('button', { name: 'Manage billing' }).click();
  await expect(page).toHaveURL(portalUrl);
  await expect(page.getByRole('heading', { name: 'Stripe customer portal' })).toBeVisible();
});

test('handles disabled billing, a cancelled checkout and an unexpected redirect', async ({ page }) => {
  const view: BillingView = { ...freeView(), enabled: false };
  await signIn(page, { status: () => view, checkout: () => 'https://elsewhere.example.test/checkout' });
  await page.goto('/profile/billing');
  await expect(page.getByText('Online billing is currently unavailable.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to Stripe Checkout' })).toHaveCount(0);
  view.enabled = true;
  await page.goto('/profile/billing?checkout=cancelled');
  await expect(page.getByRole('status')).toContainText('You left Stripe Checkout');
  const checkout = page.getByRole('button', { name: 'Continue to Stripe Checkout' });
  await checkout.click();
  await expect(page.getByRole('region', { name: 'Current plan' }).getByRole('alert')).toHaveText('The Stripe link could not be opened. Try again.');
  await expect(page).toHaveURL(/\/profile\/billing\?checkout=cancelled$/);
  await expect(checkout).toBeEnabled();
});

test('buys extra roadmap weeks through Stripe Checkout and shows the balance on return', async ({ page, baseURL }) => {
  let bought = 0;
  await signIn(page, { status: freeView, checkout: () => checkoutUrl, weeks: quantity => { bought = quantity; return weekCheckoutUrl; } });
  await page.route('**/api/v1/roadmaps/learning', route => route.fulfill({ json: {
    has_roadmap: true, roadmap_id: 'synthetic-roadmap', skills_total: 0, skills_started: 0, skills_done: 0, steps: [],
    week_allowance: { week_tokens: bought, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
  } }));
  await page.route(weekCheckoutUrl, route => route.fulfill({ contentType: 'text/html', body: `<a href="${baseURL}/profile?weeks=complete">Return to elo</a>` }));

  await page.goto('/profile/buy-week');
  const popup = page.getByRole('dialog', { name: 'Plan another week right now.' });
  await expect(popup.getByText('$2.49 per week')).toBeVisible();
  await expect(popup.getByText('Total $4.98')).toBeVisible();
  await popup.getByRole('button', { name: 'Add one week' }).click();
  await expect(popup.getByText('Total $7.47')).toBeVisible();
  await popup.getByRole('button', { name: 'Buy 3 weeks' }).click();
  await expect(page).toHaveURL(weekCheckoutUrl);
  expect(bought).toBe(3);
  await page.getByRole('link', { name: 'Return to elo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Payment received' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'This month' }).getByText('3 week tokens')).toBeVisible();
});
