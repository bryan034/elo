import { afterEach, expect, it, vi } from 'vitest';
import { billingStatus, buyWeeks, formatPrice } from './billing';

afterEach(() => vi.unstubAllGlobals());
const base = { enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false, premium_acc_access: null, subscription: null };
function respond(value: unknown, status = 200) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const signal = () => new AbortController().signal;

it('reads the week balance, access end and price', async () => {
  respond({ ...base, week_tokens: 2, premium_acc_access: '2030-02-01', week_price: { unit_amount: 249, currency: 'sgd' } });
  await expect(billingStatus('token', signal())).resolves.toEqual({ ...base, week_tokens: 2, premium_acc_access: '2030-02-01', week_price: { unit_amount: 249, currency: 'sgd' } });
  respond({ ...base, week_tokens: 0, week_price: null });
  await expect(billingStatus('token', signal())).resolves.toMatchObject({ week_tokens: 0, week_price: null });
});

it.each([
  ['missing subscription', { ...base, week_tokens: 0, week_price: null, subscription: undefined }],
  ['unreadable renewal date', { ...base, week_tokens: 0, week_price: null, subscription: { unit_amount: 799, currency: 'sgd', interval: 'month', period_end: 'soon', cancel_at_period_end: false } }],
  ['missing balance', { ...base, week_price: null }],
  ['missing access end', { ...base, week_tokens: 0, week_price: null, premium_acc_access: undefined }],
  ['timestamp as the access end', { ...base, week_tokens: 0, week_price: null, premium_acc_access: '2030-02-01T00:00:00Z' }],
  ['invalid access date', { ...base, week_tokens: 0, week_price: null, premium_acc_access: '2030-02-30' }],
  ['missing price', { ...base, week_tokens: 0 }],
  ['negative balance', { ...base, week_tokens: -1, week_price: null }],
  ['fractional price', { ...base, week_tokens: 0, week_price: { unit_amount: 2.49, currency: 'sgd' } }],
  ['malformed currency', { ...base, week_tokens: 0, week_price: { unit_amount: 249, currency: '' } }],
])('rejects a status with a %s', async (_case, view) => {
  respond(view);
  await expect(billingStatus('token', signal())).rejects.toThrow('Billing status could not be read');
});

it('posts the quantity and returns a Stripe Checkout link', async () => {
  const fetch = respond({ url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic' });
  await expect(buyWeeks(3, 'token', signal())).resolves.toBe('https://checkout.stripe.com/c/pay/cs_test_synthetic');
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/profile\/billing\/weeks$/);
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({ quantity: 3 });
});

it('refuses links outside Stripe Checkout and out-of-range quantities', async () => {
  respond({ url: 'https://billing.stripe.com/p/session/synthetic' });
  await expect(buyWeeks(1, 'token', signal())).rejects.toThrow('The Stripe link could not be opened');
  respond({ url: 'https://user:pass@checkout.stripe.com/c' });
  await expect(buyWeeks(1, 'token', signal())).rejects.toThrow('The Stripe link could not be opened');
  const fetch = respond({ url: 'https://checkout.stripe.com/c' });
  await expect(buyWeeks(0, 'token', signal())).rejects.toThrow();
  await expect(buyWeeks(25, 'token', signal())).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('formats minor units in the returned currency', () => {
  expect(formatPrice(249, 'sgd')).toBe('$2.49');
  expect(formatPrice(498, 'sgd')).toBe('$4.98');
});
