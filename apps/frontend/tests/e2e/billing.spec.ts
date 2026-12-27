import { expect, test, type Page } from '@playwright/test';
import { planner, review, roadmap, workspace } from '../fixtures/roadmap-workspace';
import type { BillingView } from '../../src/lib/api/billing';

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic';
const portalUrl = 'https://billing.stripe.com/p/session/synthetic';
const weekCheckoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic_weeks';
const freeView = (): BillingView => ({ enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false, week_tokens: 0, premium_acc_access: null, week_price: { unit_amount: 199, currency: 'sgd' }, subscription: null });

async function signIn(page: Page, handlers: { status: () => BillingView; sessionPlan?: () => BillingView['account_type']; checkout: () => string; weeks?: (quantity: number) => string; paymentsEnabled?: boolean; interest?: unknown[] }) {
  await page.addInitScript(() => {
    if (location.hostname !== '127.0.0.1') return;
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
  });
  await page.route('**/api/v1/profile**', route => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case '/api/v1/profile/auth-config': return route.fulfill({ json: { mode: 'email', payments_enabled: handlers.paymentsEnabled ?? true } });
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
      case '/api/v1/profile/billing/interest':
        handlers.interest?.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true } });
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

test('keeps the development banner usable when Free masks an active subscription', async ({ page }) => {
  const view: BillingView = { ...freeView(), can_manage: true, subscription_state: 'active', account_type: 'premium' };
  await signIn(page, { status: () => view, sessionPlan: () => view.account_type, checkout: () => checkoutUrl });
  await page.route('**/api/v1/profile/auth-config', route => route.fulfill({ json: { mode: 'email', development_tools_enabled: true } }));
  await page.route('**/api/v1/profile/dev/account-type', route => {
    expect(route.request().method()).toBe('PUT');
    view.account_type = route.request().postDataJSON().account_type;
    return route.fulfill({ json: { account_type: view.account_type } });
  });
  const detail = 'Your Stripe subscription is active. Choose Switch to Premium in the development banner to restore access.';
  await page.route('**/api/v1/profile/billing/checkout', route => route.fulfill({ status: 409, json: { detail } }));

  await page.goto('/profile');
  const banner = page.getByRole('region', { name: 'Development tools' });
  await banner.getByRole('button', { name: 'Switch to Free' }).click();
  await expect(banner.getByRole('button', { name: 'Switch to Premium' })).toBeVisible();
  await page.getByRole('button', { name: /Plan and billing/ }).click();
  const dialog = page.getByRole('dialog', { name: /Plan your career/ });
  await dialog.getByRole('button', { name: 'Upgrade to Premium' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(detail);
  await dialog.getByRole('link', { name: 'Plan and billing' }).click();
  await expect(page.getByRole('button', { name: 'Manage billing' })).toBeVisible();
  await banner.getByRole('button', { name: 'Switch to Premium' }).click();
  await expect(banner.getByRole('button', { name: 'Switch to Free' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Current plan' })).toContainText('Premium');
});

test('cancels Premium at the period end, keeps access and resumes from Settings billing', async ({ page }) => {
  const view: BillingView = { ...freeView(), account_type: 'premium', subscription_state: 'active', can_manage: true,
    subscription: { unit_amount: 799, currency: 'sgd', interval: 'month', period_end: '2030-01-05T00:00:00Z', cancel_at_period_end: false } };
  await signIn(page, { status: () => view, sessionPlan: () => 'premium', checkout: () => checkoutUrl });
  await page.route('**/api/v1/profile/billing/{cancel,resume}', route => {
    expect(route.request().method()).toBe('POST');
    view.subscription = { ...view.subscription!, cancel_at_period_end: route.request().url().endsWith('/cancel') };
    return route.fulfill({ json: view });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  await expect(page.getByText('Next bill: $7.99 on 5 Jan 2030')).toBeVisible();
  await page.getByRole('link', { name: 'Manage billing' }).click();
  const plan = page.getByRole('region', { name: 'Current plan' });
  await expect(plan.getByText('Next billing date')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel Premium?' });
  await expect(dialog).toContainText('until 5 Jan 2030');
  await dialog.getByRole('button', { name: 'Keep Premium' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await dialog.getByRole('button', { name: 'Cancel plan' }).click();
  await expect(plan.getByText('Cancels 5 Jan 2030')).toBeVisible();
  await expect(plan.getByText('Premium access until')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await plan.getByRole('button', { name: 'Resume plan' }).click();
  await expect(plan.getByText('Active', { exact: true })).toBeVisible();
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

test('Free Roadmap waits for a token choice for a deferred first week', async ({ page }) => {
  const plan = roadmap({ assignments: [] });
  const state = workspace({ version: 14, planner: planner({
    active: plan, active_review: review(plan),
    first_week: { outline_id: 'outline', week_start: '2030-01-21', status: 'awaiting_confirmation', attempts: 0 },
    week_allowance: { week_tokens: 1, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
    week_planning: { action: 'plan_this', week_start: '2030-01-21', start_date: '2030-01-23', available: true, plan_day: '2030-01-29', week_done: false, unfinished_count: 0 },
  }) });
  const requests: unknown[] = [];
  await signIn(page, { status: () => ({ ...freeView(), week_tokens: 1 }), checkout: () => checkoutUrl });
  await page.route('**/api/v1/roadmaps/**', route => {
    if (route.request().url().endsWith('/weeks/generate')) requests.push(route.request().postDataJSON());
    return route.fulfill({ json: state });
  });
  await page.goto('/roadmap?view=week&date=2030-01-21');
  const planWeek = page.getByRole('region', { name: 'Weekly planning' }).getByRole('button', { name: 'Plan first week' });
  await planWeek.click();
  const choice = page.getByRole('dialog', { name: 'Plan first week' });
  await expect(choice).toContainText('23 Jan 2030');
  await choice.getByRole('button', { name: 'Cancel' }).click();
  await expect(planWeek).toBeFocused();
  expect(requests).toEqual([]);
  await planWeek.press('Enter');
  await choice.getByRole('button', { name: 'Use 1 token & plan' }).click();
  await expect(choice).toBeHidden();
  expect(requests).toEqual([{ week_start: '2030-01-21', expected_version: 14, mutation_id: expect.any(String), confirm_token: true, confirmed_start_date: '2030-01-23' }]);
});

test('Free Roadmap opens a single picker from every entry and preserves planning and focus', async ({ page, baseURL }) => {
  const plan = roadmap();
  const weeks = ['2030-01-07', '2030-01-14', '2030-01-21'].map(week_start => ({
    week_start, start_date: week_start, end_date: '2030-01-27', objective: 'Practise Python',
    expected_outcome: 'A working example', estimated_minutes: 60, milestone_key: 'm1', gap_ids: ['python'],
  }));
  const state = workspace({ planner: planner({
    active: plan, active_review: review(plan),
    outline_active: { ...plan, revision: 1, routine_rules: [], beyond_deadline: [], exclusions: [], weeks },
    week_allowance: { week_tokens: 0, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
    week_planning: { action: 'plan_next', week_start: '2030-01-21', available: true, plan_day: '2030-01-20', week_done: false, unfinished_count: 0 },
  }) });
  const orders: number[] = [];
  let priceReads = 0;
  let plans = 0;
  await signIn(page, { status: () => { priceReads++; return freeView(); }, checkout: () => checkoutUrl, weeks: quantity => { orders.push(quantity); return weekCheckoutUrl; } });
  await page.route('**/api/v1/roadmaps/**', route => {
    if (route.request().url().endsWith('/weeks/generate')) plans++;
    return route.fulfill({ json: state });
  });
  await page.route(weekCheckoutUrl, route => route.fulfill({ contentType: 'text/html', body: `<a href="${baseURL}/profile/buy-week">Cancel checkout</a>` }));
  await page.goto('/roadmap?view=week&date=2030-01-21');
  const balance = page.getByRole('button', { name: 'Week tokens · 0' });
  const picker = page.getByRole('dialog', { name: 'Buy week tokens' });
  await expect(balance).toBeVisible();
  expect(priceReads).toEqual(0);
  for (const opener of [balance, page.getByRole('button', { name: 'Buy an extra week' }), page.getByRole('button', { name: 'Plan next week' })]) {
    await opener.focus();
    await page.keyboard.press('Enter');
    if (await opener.textContent() === 'Plan next week') {
      await expect(page.getByRole('dialog')).toContainText('0 week tokens');
      await page.getByRole('button', { name: 'Buy a week token' }).click();
    }
    await expect(picker).toHaveCount(1);
    await expect(picker.getByText('Total $1.99')).toBeVisible();
    await picker.getByRole('button', { name: 'Add one week' }).click();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(opener).toBeFocused();
  }
  expect(orders).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await balance.click();
  await expect(picker.getByText('Total $1.99')).toBeVisible();
  expect(await picker.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await picker.getByRole('button', { name: 'Buy 1 week' }).click();
  await page.getByRole('link', { name: 'Cancel checkout' }).click();
  await expect(picker.getByText('Total $1.99')).toBeVisible();
  await picker.getByRole('link', { name: 'Back to Roadmap' }).click();
  await expect(balance).toBeVisible();
  expect(orders).toEqual([1]);
  expect(plans).toEqual(0);
});

test('an earlier checkout reconciled in the picker lets the member plan without a duplicate order', async ({ page }) => {
  let credited = false;
  let orders = 0;
  await signIn(page, {
    status: () => { credited = true; return { ...freeView(), week_tokens: 1 }; },
    checkout: () => checkoutUrl,
    weeks: () => { orders++; return weekCheckoutUrl; },
  });
  await page.route('**/api/v1/roadmaps/workspace*', route => route.fulfill({ json: workspace({ planner: planner({
    active: roadmap(), active_review: review(),
    week_allowance: { week_tokens: credited ? 1 : 0, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
    week_planning: { action: 'plan_next', week_start: '2030-01-21', available: true, plan_day: '2030-01-20', week_done: true, unfinished_count: 0 },
  }) }) }));
  await page.goto('/roadmap');
  await page.getByRole('button', { name: 'Week tokens · 0' }).click();
  await expect(page.getByText(/You already have 1 week token/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Week tokens · 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plan next week' })).toBeEnabled();
  expect(orders).toBe(0);
});

test('a direct return link can refresh a delayed credit without confirming a payment', async ({ page }) => {
  let credited = false;
  let reads = 0;
  await signIn(page, { status: () => { reads++; return { ...freeView(), week_tokens: credited ? 1 : 0 }; }, checkout: () => checkoutUrl });
  await page.route('**/api/v1/roadmaps/learning', route => route.fulfill({ status: 503, json: { detail: 'Synthetic outage' } }));
  await page.goto('/profile?weeks=complete');
  await expect(page.getByText('0 week tokens')).toBeVisible();
  await expect(page.getByText(/Payment received/)).toHaveCount(0);
  credited = true;
  await page.getByRole('button', { name: 'Refresh balance' }).click();
  await expect(page.getByText('1 week token', { exact: true })).toBeVisible();
  await expect(page.getByText(/Payment received/)).toHaveCount(0);
  expect(reads).toBeGreaterThanOrEqual(2);
});

test('buys extra roadmap weeks through Stripe Checkout and shows the balance on return', async ({ page, baseURL }) => {
  let bought = 0;
  await signIn(page, { status: freeView, checkout: () => checkoutUrl, weeks: quantity => { bought = quantity; return weekCheckoutUrl; } });
  await page.route('**/api/v1/roadmaps/learning', route => route.fulfill({ json: {
    has_roadmap: true, roadmap_id: 'synthetic-roadmap', skills_total: 0, skills_started: 0, skills_done: 0, steps: [],
    week_allowance: { week_tokens: bought, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
  } }));
  await page.route(weekCheckoutUrl, route => route.fulfill({ contentType: 'text/html', body: `<a href="${baseURL}/profile?weeks=complete">Return to elo</a>` }));

  await page.goto('/profile');
  await page.getByRole('button', { name: '+ Buy a week' }).click();
  const popup = page.getByRole('dialog', { name: 'Buy week tokens' });
  await expect(popup.getByText('$1.99 per week')).toBeVisible();
  await expect(popup.getByText('Total $3.98')).toBeVisible();
  await popup.getByRole('button', { name: 'Add one week' }).click();
  await expect(popup.getByText('Total $5.97')).toBeVisible();
  await popup.getByRole('button', { name: 'Buy 3 weeks' }).click();
  await expect(page).toHaveURL(weekCheckoutUrl);
  expect(bought).toBe(3);
  await page.getByRole('link', { name: 'Return to elo' }).click();
  await expect(page.getByRole('link', { name: 'Back to Roadmap' })).toBeVisible();
  await expect(page.getByText(/Payment received/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh balance' })).toBeEnabled();
  await expect(page.getByRole('region', { name: 'This month' }).getByText('3 week tokens')).toBeVisible();
});

for (const premium of [false, true]) test(`the weekly check-in for ${premium ? 'Premium' : 'Free'} does not generate until confirmed`, async ({ page }) => {
  await signIn(page, { status: freeView, sessionPlan: () => premium ? 'premium' : 'free', checkout: () => checkoutUrl });
  const requests: unknown[] = [];
  const state = workspace({ planner: planner({
    active: roadmap(), active_review: review(),
    week_allowance: { week_tokens: 2, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: !premium },
    week_planning: { action: 'plan_next', week_start: '2030-01-14', available: true, plan_day: '2030-01-13', week_done: false, unfinished_count: 1 },
  }) });
  await page.route('**/api/v1/roadmaps/**', route => {
    if (route.request().url().endsWith('/weeks/generate')) requests.push(route.request().postDataJSON());
    return route.fulfill({ json: state });
  });
  if (!premium) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/roadmap');
  const trigger = page.getByRole('button', { name: 'Plan next week' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Plan next week' });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('textbox').fill('Plan next week around SQL');
  await dialog.getByRole('radio', { name: 'Too hard' }).check();
  await dialog.getByRole('radio', { name: 'Less' }).check();
  if (!premium) await expect(dialog).toContainText('2 week tokens');
  expect(requests).toEqual([]);
  await dialog.getByRole('button', { name: premium ? 'Create plan' : 'Use 1 token & plan' }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ week_start: '2030-01-14', feedback: { difficulty: 'too_hard', time_available: 'busier', note: 'Plan next week around SQL' } });
  if (premium) expect(requests[0]).not.toHaveProperty('confirm_token');
  else expect(requests[0]).toMatchObject({ confirm_token: true });
});

test('with payments off, links the upgrade popup to the waitlist form and records week token clicks', async ({ page, context }) => {
  const interest: unknown[] = [];
  await signIn(page, { status: () => ({ ...freeView(), enabled: false, week_price: null }), checkout: () => checkoutUrl, paymentsEnabled: false, interest });
  await context.route('https://docs.google.com/forms/**', route => route.fulfill({ body: 'Synthetic waitlist form' }));
  await page.goto('/profile/billing');
  await expect(page.getByRole('button', { name: 'Continue to Stripe Checkout' })).toHaveCount(0);
  await expect(page.getByText('Online billing is currently unavailable.')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('billing.png'), fullPage: true });
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Upgrade to Premium' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Upgrade to Premium' }).click();
  await expect(await popup).toHaveURL('https://docs.google.com/forms/d/e/1FAIpQLSetSMZIWT0m9z1WieAzH5e-Cp2BGzU-noGhVHmTVqjDDdRKjw/viewform');
  await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: '+ Buy a week' }).click();
  const dialog = page.getByRole('dialog', { name: 'Buy week tokens' });
  await dialog.getByRole('button', { name: 'Buy 2 weeks' }).click();
  await expect(dialog.getByText('Coming soon')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('soon.png') });
  await dialog.getByRole('button', { name: 'Got it' }).click();
  await expect(dialog).toBeHidden();
  expect(interest).toEqual([{ kind: 'premium_waitlist' }, { kind: 'week_tokens', quantity: 2 }]);
});

test('complimentary requests require the form and do not create a direct request', async ({ page }) => {
  const interest: unknown[] = [];
  await signIn(page, { status: () => ({ ...freeView(), enabled: false, week_price: null }), checkout: () => checkoutUrl, paymentsEnabled: false, interest });
  await page.goto('/profile/billing');
  await page.getByRole('button', { name: 'Upgrade to Premium' }).click();
  await expect(page.getByText(/Submit the waitlist form with your elo account email/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request complimentary Premium from the elo team' })).toHaveCount(0);
  expect(interest).toEqual([]);
});

test('Admin appears only after a successful membership check and opens separately', async ({ page }) => {
  await signIn(page, { status: freeView, checkout: () => checkoutUrl });
  await page.route('**/api/v1/profile/auth-config', route => route.fulfill({ json: { mode: 'email', admin_enabled: true } }));
  await page.clock.install();
  let granted = false;
  await page.route('**/api/v1/admin/access', route => {
    expect(route.request().headers()['x-elo-session']).toBe('synthetic-session');
    return route.fulfill({ json: { ok: granted } });
  });
  await page.goto('/profile/billing');
  await expect(page.getByRole('navigation', { name: 'More', exact: true })).toBeVisible();
  const admin = page.getByRole('link', { name: 'Admin', exact: true });
  await expect(admin).toHaveCount(0);
  granted = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(admin).toHaveAttribute('href', '/admin/');
  await expect(admin).toHaveAttribute('target', '_blank');
  granted = false;
  await page.clock.fastForward(61_000);
  await expect(admin).toHaveCount(0);
  granted = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(admin).toBeVisible();
  granted = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(admin).toHaveCount(0);
});
