"use client";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PlanUsage } from '@/features/profile/plan-usage';
import { useProfile } from '@/features/profile/profile-provider';
import { billingDate, billingStatus, formatPrice, type Subscription } from '@/lib/api/billing';
import { openPremium } from '@/lib/api/premium';

function renewal(subscription: Subscription): string {
 const date = billingDate(subscription.period_end);
 return subscription.cancel_at_period_end ? `Premium ends ${date}. No further charges.`
  : `Next bill: ${formatPrice(subscription.unit_amount, subscription.currency)} on ${date}`;
}

function PremiumDetail({ token }: { token: string }) {
 const [subscription, setSubscription] = useState<Subscription | null>(null);
 useEffect(() => {
  const controller = new AbortController();
  void billingStatus(token, controller.signal).then(
   view => { if (!controller.signal.aborted) setSubscription(view.subscription); },
   () => {},
  );
  return () => controller.abort();
 }, [token]);
 return <p>{subscription ? renewal(subscription) : 'Switch goals, re-upload CVs and plan every week whenever you need to.'}</p>;
}

export function SettingsPlan() {
 const { account, token } = useProfile();
 if (!account || !token) return null;
 const premium = account.account_type === 'premium';
 return <>
  <aside className="profile-plan plan-banner" aria-labelledby="settings-plan-title">
   <div>
    <p className="k" id="settings-plan-title">Your plan</p>
    <b>{premium ? 'Premium' : 'Free'}</b>
    {premium ? <PremiumDetail key={token} token={token} /> : <p>1 goal, 1 CV upload and 1 extra roadmap week a month.</p>}
   </div>
   {premium
    ? <Link className="profile-plan-action" href="/profile/billing">Manage billing<span aria-hidden="true">→</span></Link>
    : <button type="button" className="profile-plan-action" onClick={() => openPremium('plan')}>Upgrade to Premium<span aria-hidden="true">→</span></button>}
  </aside>
  {!premium && <PlanUsage key={token} token={token} account={account} openBuyWeek={false} checkoutReturn={false} />}
 </>;
}
