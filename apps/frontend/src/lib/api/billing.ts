import { profileApi } from './profile';
import { isAccessEnd, isWeekTokenBalance } from './week-access';

export type BillingAction = 'checkout' | 'portal';
export type WeekPrice = { unit_amount: number; currency: string };
export type BillingView = {
  enabled: boolean;
  account_type: 'free' | 'premium';
  subscription_state: 'none' | 'active' | 'incomplete' | 'payment_required';
  can_manage: boolean;
  week_tokens: number;
  premium_acc_access: string | null;
  week_price: WeekPrice | null;
};

export const MAX_WEEKS = 24;

function weekPrice(value: unknown): WeekPrice | null | undefined {
  if (value === null) return null;
  if (value && typeof value === 'object' && 'unit_amount' in value && Number.isSafeInteger(value.unit_amount)
      && typeof value.unit_amount === 'number' && value.unit_amount > 0
      && 'currency' in value && typeof value.currency === 'string' && /^[a-z]{3}$/.test(value.currency)) {
    return { unit_amount: value.unit_amount, currency: value.currency };
  }
  return undefined;
}

export async function billingStatus(token: string, signal: AbortSignal): Promise<BillingView> {
  const view = await profileApi<unknown>('/billing', { signal }, token);
  if (view && typeof view === 'object' && 'enabled' in view && typeof view.enabled === 'boolean'
      && 'can_manage' in view && typeof view.can_manage === 'boolean'
      && 'account_type' in view && (view.account_type === 'free' || view.account_type === 'premium')
      && 'subscription_state' in view && (view.subscription_state === 'none' || view.subscription_state === 'active'
        || view.subscription_state === 'incomplete' || view.subscription_state === 'payment_required')
      && 'week_tokens' in view && isWeekTokenBalance(view.week_tokens)
      && 'premium_acc_access' in view && isAccessEnd(view.premium_acc_access)
      && 'week_price' in view) {
    const price = weekPrice(view.week_price);
    if (price !== undefined) {
      return { enabled: view.enabled, can_manage: view.can_manage, account_type: view.account_type,
        subscription_state: view.subscription_state, week_tokens: view.week_tokens,
        premium_acc_access: view.premium_acc_access, week_price: price };
    }
  }
  throw new Error('Billing status could not be read. Try again.');
}

function stripeUrl(result: unknown, origin: string): string {
  if (result && typeof result === 'object' && 'url' in result && typeof result.url === 'string') {
    try {
      const url = new URL(result.url);
      if (url.origin === origin && !url.username && !url.password) return url.href;
    } catch {}
  }
  throw new Error('The Stripe link could not be opened. Try again.');
}

export async function billingRedirect(action: BillingAction, token: string, signal: AbortSignal): Promise<string> {
  const result = await profileApi<unknown>(`/billing/${action}`, { method: 'POST', signal }, token);
  return stripeUrl(result, action === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com');
}

export async function buyWeeks(quantity: number, token: string, signal: AbortSignal): Promise<string> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_WEEKS) throw new Error(`Choose between 1 and ${MAX_WEEKS} weeks.`);
  const result = await profileApi<unknown>('/billing/weeks', { method: 'POST', body: JSON.stringify({ quantity }), signal }, token);
  return stripeUrl(result, 'https://checkout.stripe.com');
}

export function formatPrice(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-SG', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
}
