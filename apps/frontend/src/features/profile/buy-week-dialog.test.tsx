import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BuyWeekDialog } from './buy-week-dialog';

const session = vi.hoisted(() => ({ paymentsEnabled: true }));
vi.mock('./profile-provider', () => ({ useProfile: () => session }));

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic';
let status: { body: unknown; code: number };
let purchase: { body: unknown; code: number };
const assign = vi.fn();

beforeEach(() => {
  status = { code: 200, body: { enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false, week_tokens: 0, premium_acc_access: null, subscription: null, week_price: { unit_amount: 199, currency: 'sgd' } } };
  purchase = { code: 200, body: { url: checkoutUrl } };
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, assign });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const reply = String(url).endsWith('/billing/weeks') ? purchase : status;
    return Response.json(reply.body, { status: reply.code });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const purchases = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/billing/weeks'));

async function open() {
  render(<BuyWeekDialog initiallyOpen={false} token="synthetic-session" />);
  fireEvent.click(screen.getByRole('button', { name: '+ Buy a week' }));
  return within(screen.getByRole('dialog', { hidden: true }));
}

test('keeps purchasing unavailable when the price is not offered', async () => {
  status.body = { ...status.body as object, week_price: null };
  const dialog = await open();
  expect(await dialog.findByText('Purchasing coming soon')).toBeInTheDocument();
  const buy = dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true });
  expect(buy).toBeDisabled();
  fireEvent.click(buy);
  expect(purchases()).toHaveLength(0);
});

test('keeps purchasing unavailable when billing status fails', async () => {
  status = { code: 503, body: { detail: 'Synthetic outage' } };
  const dialog = await open();
  expect(await dialog.findByText('Purchasing coming soon')).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true })).toBeDisabled();
});

test('shows the returned price and total, then opens Stripe Checkout', async () => {
  const dialog = await open();
  expect(await dialog.findByText('$1.99 per week')).toBeInTheDocument();
  expect(dialog.getByText('Each token adds 7 days of full task details when used')).toBeInTheDocument();
  expect(dialog.getByText('Total $3.98')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Add one week', hidden: true }));
  expect(dialog.getByText('Total $5.97')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Buy 3 weeks', hidden: true }));
  expect(dialog.getByRole('button', { name: 'Opening Stripe…', hidden: true })).toBeDisabled();
  await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl));
  const [, init] = purchases()[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ quantity: 3 });
});

test('a Roadmap purchase starts at one and ignores rapid repeat clicks', async () => {
  render(<React.StrictMode><BuyWeekDialog initiallyOpen token="synthetic-session" onDismiss={vi.fn()} /></React.StrictMode>);
  const dialog = within(screen.getByRole('dialog', { hidden: true }));
  await dialog.findByText('Total $1.99');
  expect(dialog.getByRole('button', { name: 'Remove one week', hidden: true })).toBeDisabled();
  const buy = dialog.getByRole('button', { name: 'Buy 1 week', hidden: true });
  fireEvent.click(buy);
  fireEvent.click(buy);
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(purchases()).toHaveLength(1);
  expect(JSON.parse(String(purchases()[0][1]?.body))).toEqual({ quantity: 1 });
});

test('a returned price cannot start checkout when billing is disabled', async () => {
  status.body = { ...status.body as object, enabled: false };
  const dialog = await open();
  await dialog.findByText('Purchasing coming soon');
  expect(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true })).toBeDisabled();
  expect(purchases()).toHaveLength(0);
});

test('a dismissed pending checkout cannot redirect the member later', async () => {
  const dialog = await open();
  await dialog.findByText('$1.99 per week');
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  vi.mocked(fetch).mockImplementationOnce(() => pending);
  fireEvent.click(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true }));
  const signal = purchases()[0][1]?.signal;
  fireEvent.click(dialog.getByRole('button', { name: 'Not now', hidden: true }));
  expect(signal?.aborted).toBe(true);
  finish(Response.json({ url: checkoutUrl }));
  await pending;
  expect(assign).not.toHaveBeenCalled();
});

test('shows an inline error when checkout cannot start', async () => {
  purchase = { code: 429, body: { detail: 'Too many checkout attempts. Try again shortly.' } };
  const dialog = await open();
  await dialog.findByText('$1.99 per week');
  fireEvent.click(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true }));
  expect(await dialog.findByRole('alert', { hidden: true })).toHaveTextContent('Too many checkout attempts');
  expect(assign).not.toHaveBeenCalled();
  expect(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true })).toBeEnabled();
});

test('tells Premium accounts every week is included', async () => {
  status.body = { ...status.body as object, account_type: 'premium', subscription_state: 'active', can_manage: true };
  const dialog = await open();
  expect(await dialog.findByText('Premium already includes every week')).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true })).toBeDisabled();
  expect(dialog.queryByText('Total $3.98')).not.toBeInTheDocument();
});

test('with payments off, records the click and says the purchase is coming soon', async () => {
  session.paymentsEnabled = false;
  status.body = { ...status.body as object, enabled: false, week_price: null };
  const dialog = await open();
  await dialog.findByText('Total $3.98');
  fireEvent.click(dialog.getByRole('button', { name: 'Buy 2 weeks', hidden: true }));
  expect(dialog.getByText('Coming soon')).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: 'Buy 2 weeks', hidden: true })).not.toBeInTheDocument();
  const [url, init] = vi.mocked(fetch).mock.calls.at(-1) as unknown as [string, RequestInit];
  expect(String(url)).toMatch(/\/billing\/interest$/);
  expect(JSON.parse(String(init.body))).toEqual({ kind: 'week_tokens', quantity: 2 });
  expect(purchases()).toHaveLength(0);
  expect(assign).not.toHaveBeenCalled();
  session.paymentsEnabled = true;
});
