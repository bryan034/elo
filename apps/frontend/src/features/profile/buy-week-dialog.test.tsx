import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BuyWeekDialog } from './buy-week-dialog';

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic';
let status: { body: unknown; code: number };
let purchase: { body: unknown; code: number };
const assign = vi.fn();

beforeEach(() => {
  status = { code: 200, body: { enabled: true, account_type: 'free', subscription_state: 'none', can_manage: false, week_tokens: 0, premium_acc_access: null, week_price: { unit_amount: 249, currency: 'sgd' } } };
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
  expect(await dialog.findByText('$2.49 per week')).toBeInTheDocument();
  expect(dialog.getByText('Each token adds 7 days of full task details when used')).toBeInTheDocument();
  expect(dialog.getByText('Total $4.98')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Add one week', hidden: true }));
  expect(dialog.getByText('Total $7.47')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Buy 3 weeks', hidden: true }));
  expect(dialog.getByRole('button', { name: 'Opening Stripe…', hidden: true })).toBeDisabled();
  await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl));
  const [, init] = purchases()[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ quantity: 3 });
});

test('shows an inline error when checkout cannot start', async () => {
  purchase = { code: 429, body: { detail: 'Too many checkout attempts. Try again shortly.' } };
  const dialog = await open();
  await dialog.findByText('$2.49 per week');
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
  expect(dialog.queryByText('Total $4.98')).not.toBeInTheDocument();
});
