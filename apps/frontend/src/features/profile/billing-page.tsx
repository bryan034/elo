"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { PremiumPlans } from '@/components/ui/premium-plans';
import { WaitlistLink } from '@/components/ui/waitlist-link';
import {
  billingDate, billingRedirect, billingStatus, changeCancellation, formatPrice, type BillingAction, type BillingView,
} from '@/lib/api/billing';
import { featureFlags } from '@/lib/feature-flags';
import { ApiError } from '@/lib/api/profile';
import { errorText } from '@/lib/errors';
import { BuyWeekDialog } from './buy-week-dialog';
import { CancelPlanDialog } from './cancel-plan-dialog';
import { useProfile } from './profile-provider';
import '@/styles/settings.css';

const intervals = { day: 'a day', week: 'a week', month: 'a month', year: 'a year' };

type CheckoutResult = 'complete' | 'cancelled' | undefined;
type BillingLoad = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; view: BillingView };

export function BillingPage({ checkout }: { checkout: CheckoutResult }) {
  const { account, token } = useProfile();
  if (!account || !token) return null;
  return <AccountBilling key={`${account.id}:${token}`} token={token} checkout={checkout} />;
}

function AccountBilling({ token, checkout }: { token: string; checkout: CheckoutResult }) {
  const { account, refreshSession, developmentToolsEnabled, paymentsEnabled } = useProfile();
  const waitlist = paymentsEnabled === false;
  const accountType = account?.account_type ?? 'free';
  const [load, setLoad] = useState<BillingLoad>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [opening, setOpening] = useState<BillingAction | null>(null);
  const [actionError, setActionError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [changing, setChanging] = useState(false);
  const [changeError, setChangeError] = useState('');
  const change = useRef<AbortController | null>(null);
  const navigation = useRef<AbortController | null>(null);
  const previousPlan = useRef(accountType);
  const view = load.kind === 'ready' ? load.view : null;
  const plan = view?.account_type ?? accountType;

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void billingStatus(token, controller.signal).then(
      result => { if (!controller.signal.aborted) setLoad({ kind: 'ready', view: result }); },
      error => { if (!controller.signal.aborted) setLoad({ kind: 'error', message: errorText(error, 'Billing status could not be loaded. Try again.') }); },
    );
    return () => controller.abort();
  }, [token, revision]);

  useEffect(() => {
    const sessionChanged = previousPlan.current !== accountType;
    previousPlan.current = accountType;
    if (!view || view.account_type === accountType) return;
    if (sessionChanged) setRevision(value => value + 1);
    else void refreshSession();
  }, [view, accountType, refreshSession]);

  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (!event.persisted) return;
      navigation.current?.abort();
      navigation.current = null;
      setOpening(null);
      setRevision(value => value + 1);
    }
    window.addEventListener('pageshow', restored);
    return () => { window.removeEventListener('pageshow', restored); navigation.current?.abort(); change.current?.abort(); };
  }, []);

  async function openStripe(action: BillingAction) {
    if (navigation.current) return;
    const controller = new AbortController();
    navigation.current = controller;
    setOpening(action);
    setActionError('');
    try {
      const url = await billingRedirect(action, token, controller.signal);
      if (!controller.signal.aborted) window.location.assign(url);
    } catch (error) {
      if (controller.signal.aborted) return;
      navigation.current = null;
      setOpening(null);
      if (error instanceof ApiError && error.status === 409) {
        setActionError(error.message);
        setRevision(value => value + 1);
      } else {
        setActionError(errorText(error, 'Stripe billing could not be opened. Try again.'));
      }
    }
  }

  async function setCancellation(action: 'cancel' | 'resume') {
    if (change.current) return;
    const controller = new AbortController();
    change.current = controller;
    setChanging(true);
    setChangeError('');
    try {
      const result = await changeCancellation(action, token, controller.signal);
      if (controller.signal.aborted) return;
      setLoad({ kind: 'ready', view: result });
      setConfirming(false);
    } catch (error) {
      if (controller.signal.aborted) return;
      setChangeError(errorText(error, 'Your plan could not be updated. Try again.'));
      if (error instanceof ApiError && error.status === 409) {
        setConfirming(false);
        setRevision(value => value + 1);
      }
    }
    change.current = null;
    setChanging(false);
  }

  function closeConfirm() {
    setConfirming(false);
    setChangeError('');
  }

  const pending = checkout === 'complete' && plan === 'free' && view?.enabled
    && (view.subscription_state === 'none' || view.subscription_state === 'incomplete');
  const subscription = view?.enabled ? view.subscription : null;
  const ends = subscription?.cancel_at_period_end ?? false;
  const periodEnd = subscription ? billingDate(subscription.period_end) : '';
  const price = subscription ? formatPrice(subscription.unit_amount, subscription.currency) : '';
  const upgradable = view?.enabled && plan === 'free' && view.subscription_state === 'none' && !pending;
  const joinable = waitlist && view !== null && plan === 'free';
  const manage = view?.enabled && view.can_manage && <button type="button" disabled={opening !== null}
    className={subscription ? 'btn ghost sm' : 'profile-plan-action billing-manage'} onClick={() => void openStripe('portal')}>
    {opening === 'portal' ? 'Opening Stripe…' : 'Manage billing'}
  </button>;
  const summary = subscription ? ends ? `Premium stays on until ${periodEnd}. No further charges.`
      : `${price} ${intervals[subscription.interval]}. Renews automatically.`
    : plan === 'premium' ? 'Switch goals, re-upload CVs and plan every week whenever you need to.'
    : '1 goal, 1 CV upload and 1 extra roadmap week a month.';

  return <section className="page on">
    <div className="billing-stack">
      <div className="billing-head">
        <h1>Plan and billing</h1>
        <Link href={featureFlags.settings ? '/settings' : '/profile'} className="btn ghost sm">{featureFlags.settings ? 'Settings' : 'My profile'}</Link>
      </div>
      <section className="billing-stack" aria-label="Current plan">
        <div className="profile-plan billing-hero">
          <div className="billing-row">
            <p className="k">Current plan</p>
            {subscription && <span className={`billing-pill${ends ? ' ending' : ''}`}>{ends ? `Cancels ${periodEnd}` : 'Active'}</span>}
          </div>
          <b>{plan === 'premium' ? 'Premium' : 'Free'}</b>
          <div className="billing-row">
            <p>{summary}</p>
            {upgradable && <button type="button" className="profile-plan-action" disabled={opening !== null} onClick={() => void openStripe('checkout')}>
              {opening === 'checkout' ? 'Opening Stripe…' : 'Continue to Stripe Checkout'}
            </button>}
            {joinable && <WaitlistLink token={token} className="profile-plan-action">Join the waitlist<span aria-hidden="true">↗</span></WaitlistLink>}
            {subscription && ends && <button type="button" className="profile-plan-action" disabled={changing} onClick={() => void setCancellation('resume')}>
              {changing ? 'Resuming…' : 'Resume plan'}
            </button>}
            {!subscription && manage}
          </div>
        </div>
        {load.kind === 'loading' && <p role="status" className="small">Checking billing status…</p>}
        {load.kind === 'error' && <div className="billing-actions">
          <p role="alert">{load.message}</p>
          <button type="button" className="btn ghost" onClick={() => setRevision(value => value + 1)}>Retry</button>
        </div>}
        {actionError && <p role="alert">{actionError}</p>}
        {changeError && !confirming && <p role="alert">{changeError}</p>}
        {view && !view.enabled && !waitlist && <p>Online billing is currently unavailable.</p>}
        {view?.enabled && <>
          {developmentToolsEnabled && !actionError && plan === 'free' && view.subscription_state === 'active' && <p role="status">Your Stripe subscription is active. Choose Switch to Premium in the development banner to restore access.</p>}
          {checkout === 'complete' && plan === 'premium' && <p className="notice" role="status">Premium access is active.</p>}
          {checkout === 'cancelled' && plan === 'free' && view.subscription_state === 'none'
            && <p className="notice" role="status">You left Stripe Checkout. You can return to it above.</p>}
          {pending && <p className="notice" role="status">Stripe is still confirming Premium access. Check your status in a moment.</p>}
          {view.subscription_state === 'incomplete' && !pending && <p role="status">Stripe is awaiting payment confirmation.</p>}
          {view.subscription_state === 'payment_required' && <p role="status">Open Stripe to review your subscription and payment details.</p>}
          {pending && <div className="billing-actions">
            <button type="button" className="btn ghost" disabled={opening !== null} onClick={() => setRevision(value => value + 1)}>Check status</button>
          </div>}
        </>}
        {subscription && <div className="profile-usage">
          <div className="profile-usage-cell">
            <p className="k">{ends ? 'Premium access until' : 'Next billing date'}</p>
            <strong>{periodEnd}</strong>
          </div>
          <div className="profile-usage-cell">
            <p className="k">Next bill</p>
            <strong>{ends ? 'None' : price}</strong>
          </div>
          <div className="profile-usage-cell">
            <p className="k">Card and invoices</p>
            <div>{manage}</div>
          </div>
        </div>}
      </section>
      {(upgradable || joinable) && <section className="billing-offer" aria-labelledby="billing-offer-title">
        <h2 id="billing-offer-title">Plan your career <em>without the waiting.</em></h2>
        <p className="billing-offer-sub">{waitlist ? 'Premium is opening soon. Join the waitlist to get a Premium account.' : 'Change direction whenever you need to.'}</p>
        <PremiumPlans />
        {!waitlist && <p className="small">Review the price and billing interval in Stripe Checkout.</p>}
      </section>}
      {view && (view.enabled || waitlist) && plan === 'premium' && <PremiumPlans subscribed />}
      {(upgradable || joinable) && <section className="card billing-card" aria-labelledby="billing-weeks-title">
        <div className="billing-row">
          <div><h2 id="billing-weeks-title">Extra roadmap weeks</h2><p>Buy week tokens with a one-time payment, without subscribing.</p></div>
          <BuyWeekDialog token={token} initiallyOpen={false} />
        </div>
      </section>}
      {subscription && !ends && <section className="card billing-card" aria-labelledby="billing-cancel-title">
        <div className="billing-row">
          <div><h2 id="billing-cancel-title">Cancel plan</h2><p>Cancel before {periodEnd} and you won’t be charged again. Premium stays on until then.</p></div>
          <button type="button" className="btn ghost" disabled={changing} onClick={() => { setChangeError(''); setConfirming(true); }}>Cancel plan</button>
        </div>
      </section>}
    </div>
    {confirming && subscription && <CancelPlanDialog date={periodEnd} busy={changing} error={changeError}
      onConfirm={() => void setCancellation('cancel')} onClose={closeConfirm} />}
  </section>;
}
