import { expect, test, type Page } from '@playwright/test';
import type { BillingView } from '../../src/lib/api/billing';

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic';
const portalUrl = 'https://billing.stripe.com/p/session/synthetic';

async function signIn(page: Page, handlers: { status: () => BillingView; sessionPlan?: () => BillingView['account_type']; checkout: () => string }) {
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
      case '/api/v1/profile/billing/portal':
        expect(request.method()).toBe('POST');
        expect(request.headers()['x-elo-session']).toBe('synthetic-session');
        return route.fulfill({ json: { url: portalUrl } });
      default: return route.fulfill({ json: { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } });
    }
  });
}

test('opens Stripe Checkout from My profile and confirms Premium before opening the portal', async ({ page, baseURL }) => {
  const view: BillingView = { enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false };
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
  await page.getByRole('link', { name: 'Plan and billing' }).click();
  await expect(page.getByRole('heading', { name: 'Plan and billing' })).toBeVisible();
  const plan = page.getByRole('region', { name: 'Current plan' });
  await expect(plan.getByText('Free', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await plan.getByRole('button', { name: 'Continue to Stripe Checkout' }).click();
  await expect(page).toHaveURL(checkoutUrl);
  await page.getByRole('link', { name: 'Return to elo' }).click();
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
  const view: BillingView = { enabled: false, account_type: 'free', subscription_state: 'none', can_manage: false };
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
