import { profileApi } from './profile';

export type BillingAction = 'checkout' | 'portal';
export type BillingView = {
  enabled: boolean;
  account_type: 'free' | 'premium';
  subscription_state: 'none' | 'active' | 'incomplete' | 'payment_required';
  can_manage: boolean;
};

export async function billingStatus(token: string, signal: AbortSignal): Promise<BillingView> {
  const view = await profileApi<unknown>('/billing', { signal }, token);
  if (view && typeof view === 'object' && 'enabled' in view && typeof view.enabled === 'boolean'
      && 'can_manage' in view && typeof view.can_manage === 'boolean'
      && 'account_type' in view && (view.account_type === 'free' || view.account_type === 'premium')
      && 'subscription_state' in view && (view.subscription_state === 'none' || view.subscription_state === 'active'
        || view.subscription_state === 'incomplete' || view.subscription_state === 'payment_required')) {
    return { enabled: view.enabled, can_manage: view.can_manage, account_type: view.account_type,
      subscription_state: view.subscription_state };
  }
  throw new Error('Billing status could not be read. Try again.');
}

export async function billingRedirect(action: BillingAction, token: string, signal: AbortSignal): Promise<string> {
  const result = await profileApi<unknown>(`/billing/${action}`, { method: 'POST', signal }, token);
  if (result && typeof result === 'object' && 'url' in result && typeof result.url === 'string') {
    try {
      const url = new URL(result.url);
      const origin = action === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com';
      if (url.origin === origin && !url.username && !url.password) return url.href;
    } catch {}
  }
  throw new Error('The Stripe link could not be opened. Try again.');
}
