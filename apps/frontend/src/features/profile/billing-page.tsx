"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { PageTitle } from '@/components/ui/workspace-ui';
import { billingRedirect, billingStatus, type BillingAction, type BillingView } from '@/lib/api/billing';
import { ApiError } from '@/lib/api/profile';
import { errorText } from '@/lib/errors';
import { useProfile } from './profile-provider';

type CheckoutResult = 'complete' | 'cancelled' | undefined;
type BillingLoad = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; view: BillingView };

export function BillingPage({ checkout }: { checkout: CheckoutResult }) {
  const { account, token } = useProfile();
  if (!account || !token) return null;
  return <AccountBilling key={`${account.id}:${token}`} token={token} checkout={checkout} />;
}

function AccountBilling({ token, checkout }: { token: string; checkout: CheckoutResult }) {
  const { account, refreshSession, developmentToolsEnabled } = useProfile();
  const accountType = account?.account_type ?? 'free';
  const [load, setLoad] = useState<BillingLoad>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [opening, setOpening] = useState<BillingAction | null>(null);
  const [actionError, setActionError] = useState('');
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
    return () => { window.removeEventListener('pageshow', restored); navigation.current?.abort(); };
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

  const pending = checkout === 'complete' && plan === 'free' && view?.enabled
    && (view.subscription_state === 'none' || view.subscription_state === 'incomplete');
  return <section className="page on">
    <PageTitle title="Plan and billing"><Link href="/profile" className="btn ghost sm">My profile</Link></PageTitle>
    <section className="card pad billing-card" aria-labelledby="billing-plan-title">
      <div className="billing-plan-header">
        <h2 id="billing-plan-title">Current plan</h2>
        <span className="chip">{plan === 'premium' ? 'Premium' : 'Free'}</span>
      </div>
      {load.kind === 'loading' && <p role="status" className="small">Checking billing status…</p>}
      {load.kind === 'error' && <div className="billing-actions">
        <p role="alert">{load.message}</p>
        <button type="button" className="btn ghost" onClick={() => setRevision(value => value + 1)}>Retry</button>
      </div>}
      {actionError && <p role="alert">{actionError}</p>}
      {view && !view.enabled && <p>Online billing is currently unavailable.</p>}
      {view?.enabled && <>
        {developmentToolsEnabled && !actionError && plan === 'free' && view.subscription_state === 'active' && <p role="status">Your Stripe subscription is active. Choose Switch to Premium in the development banner to restore access.</p>}
        {checkout === 'complete' && plan === 'premium' && <p className="notice" role="status">Premium access is active.</p>}
        {checkout === 'cancelled' && plan === 'free' && view.subscription_state === 'none'
          && <p className="notice" role="status">You left Stripe Checkout. You can return to it below.</p>}
        {pending && <p className="notice" role="status">Stripe is still confirming Premium access. Check your status in a moment.</p>}
        {view.subscription_state === 'incomplete' && !pending && <p role="status">Stripe is awaiting payment confirmation.</p>}
        {view.subscription_state === 'payment_required' && <p role="status">Open Stripe to review your subscription and payment details.</p>}
        {plan === 'free' && view.subscription_state === 'none' && !pending && <div className="billing-upgrade">
          <h3>Upgrade to elo Premium</h3>
          <dl className="billing-benefits">
            <div><dt>Career Goal</dt><dd>Switch your goal whenever you need to.</dd></div>
            <div><dt>Skills Profile</dt><dd>Save more CVs and re-upload saved originals.</dd></div>
            <div><dt>Roadmap</dt><dd>Generate new roadmaps and plan more weeks.</dd></div>
          </dl>
          <p className="small">Review the price and billing interval in Stripe Checkout.</p>
          <button type="button" className="btn pri" disabled={opening !== null} onClick={() => void openStripe('checkout')}>
            {opening === 'checkout' ? 'Opening Stripe…' : 'Continue to Stripe Checkout'}
          </button>
        </div>}
        {(view.can_manage || pending) && <div className="billing-actions">
          {view.can_manage && <button type="button" className="btn ghost" disabled={opening !== null} onClick={() => void openStripe('portal')}>
            {opening === 'portal' ? 'Opening Stripe…' : 'Manage billing'}
          </button>}
          {pending && <button type="button" className="btn ghost" disabled={opening !== null} onClick={() => setRevision(value => value + 1)}>Check status</button>}
        </div>}
      </>}
    </section>
  </section>;
}
