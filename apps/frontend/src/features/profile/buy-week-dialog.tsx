"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { billingStatus, buyWeeks, formatPrice, MAX_WEEKS, recordPurchaseInterest, WAITLIST_WEEK_PRICE, type BillingView } from '@/lib/api/billing';
import { openPremium } from '@/lib/api/premium';
import { ApiError } from '@/lib/api/profile';
import { errorText } from '@/lib/errors';
import { useProfile } from './profile-provider';
import '@/styles/settings.css';

const benefits = [
  'Each token adds 7 days of full task details when used',
  'Week tokens stay until you use them',
  'One-time payment',
];

type Status = { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'ready'; view: BillingView };

type BuyWeekProps = {
  token: string;
  initiallyOpen: boolean;
  onDismiss?: (view: BillingView | null) => void;
};

export function BuyWeekDialog({ initiallyOpen, token, onDismiss }: BuyWeekProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reading = useRef<AbortController | null>(null);
  const navigation = useRef<AbortController | null>(null);
  const [quantity, setQuantity] = useState(initiallyOpen ? 1 : 2);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [buying, setBuying] = useState(false);
  const [error, setError] = useState('');
  const [comingSoon, setComingSoon] = useState(false);
  const waitlist = useProfile().paymentsEnabled === false;

  const load = useCallback(() => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setStatus({ kind: 'loading' });
    void billingStatus(token, controller.signal).then(
      view => { if (!controller.signal.aborted) setStatus({ kind: 'ready', view }); },
      () => { if (!controller.signal.aborted) setStatus({ kind: 'unavailable' }); },
    );
  }, [token]);

  const cancelNavigation = useCallback(() => {
    navigation.current?.abort();
    navigation.current = null;
    setBuying(false);
  }, []);

  useEffect(() => {
    if (initiallyOpen) {
      if (!dialog.current?.open) dialog.current?.showModal();
      load();
    }
  }, [initiallyOpen, load]);

  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (!event.persisted) return;
      cancelNavigation();
      if (dialog.current?.open) load();
    }
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('pageshow', restored);
      reading.current?.abort();
      navigation.current?.abort();
    };
  }, [cancelNavigation, load]);

  function show() {
    setQuantity(2);
    setError('');
    setComingSoon(false);
    dialog.current?.showModal();
    load();
  }

  function close() {
    cancelNavigation();
    dialog.current?.close();
  }

  async function buy() {
    if (navigation.current || !price) return;
    if (waitlist) {
      setComingSoon(true);
      void recordPurchaseInterest({ kind: 'week_tokens', quantity }, token);
      return;
    }
    const controller = new AbortController();
    navigation.current = controller;
    setBuying(true);
    setError('');
    try {
      const url = await buyWeeks(quantity, token, controller.signal);
      if (!controller.signal.aborted) window.location.assign(url);
    } catch (cause) {
      if (controller.signal.aborted) return;
      navigation.current = null;
      setBuying(false);
      setError(errorText(cause, 'Stripe Checkout could not be opened. Try again.'));
      if (cause instanceof ApiError && cause.status === 409) load();
    }
  }

  const view = status.kind === 'ready' ? status.view : null;
  const premium = view?.account_type === 'premium';
  const price = view?.account_type !== 'free' ? null
    : waitlist ? WAITLIST_WEEK_PRICE : view.enabled ? view.week_price : null;
  const note = status.kind === 'loading' ? 'Checking the price…'
    : premium ? 'Premium already includes every week'
    : price ? `${formatPrice(price.unit_amount, price.currency)} per week`
    : 'Purchasing coming soon';

  return <>
    {!onDismiss && <button type="button" data-buy-week="" className="profile-usage-buy" onClick={show}>+ Buy a week</button>}
    <dialog ref={dialog} className="premium-dialog buy-week-dialog" aria-labelledby="buy-week-heading" aria-describedby="buy-week-description" onCancel={cancelNavigation} onClose={() => {
      reading.current?.abort();
      cancelNavigation();
      onDismiss?.(view);
    }}>
      <button type="button" className="premium-dialog-close" aria-label="Close" onClick={close} autoFocus>×</button>
      <h2 id="buy-week-heading">Buy <em>week tokens</em></h2>
      <p id="buy-week-description" className="premium-dialog-sub">Pip uses one token when you plan beyond your current access. Buying tokens won’t start a plan or open a week early.</p>

      {view?.account_type === 'free' && <p className="buy-week-balance" role="status">
        {view.week_tokens === 0 ? 'You have 0 week tokens.' : <>You already have {view.week_tokens} week {view.week_tokens === 1 ? 'token' : 'tokens'}. You can use one at your next eligible check-in.</>}
      </p>}
      <div className="buy-week-quantity">
        <div>
          <strong>Week tokens</strong>
          <p id="buy-week-price" aria-live="polite">{note}</p>
          {status.kind === 'unavailable' && <button type="button" className="text-link" onClick={load}>Check price again</button>}
          {price && <p className="buy-week-total" aria-live="polite">Total {formatPrice(price.unit_amount * quantity, price.currency)}</p>}
        </div>
        {!comingSoon && <div className="buy-week-stepper" role="group" aria-label="Number of weeks">
          <button type="button" aria-label="Remove one week" disabled={quantity === 1 || buying} onClick={() => setQuantity(quantity - 1)}>−</button>
          <output aria-label="Selected weeks">{quantity}</output>
          <button type="button" aria-label="Add one week" disabled={quantity === MAX_WEEKS || buying} onClick={() => setQuantity(quantity + 1)}>+</button>
        </div>}
      </div>

      {comingSoon ? <>
        <div className="buy-week-soon" role="status">
          <strong>Coming soon</strong>
          <p>Buying week tokens is currently unavailable. You haven’t been charged.</p>
        </div>
        <div className="premium-dialog-actions buy-week-done">
          <button type="button" className="premium-dialog-upgrade" onClick={close} autoFocus>Got it<span aria-hidden="true">✓</span></button>
        </div>
      </> : <>
      <ul className="buy-week-benefits">
        {benefits.map(benefit => <li key={benefit}><span className="premium-mark yes" aria-hidden="true">✓</span>{benefit}</li>)}
      </ul>
      {!premium && <div className="buy-week-alternative">
        <span>Planning every week? Premium unlocks them all.</span>
        <button type="button" className="text-link" onClick={() => { close(); openPremium('plan'); }}>See Premium →</button>
      </div>}
      {initiallyOpen && !onDismiss && <Link className="text-link" href="/roadmap" onClick={cancelNavigation}>Back to Roadmap</Link>}
      {error && <p role="alert">{error}</p>}
      <div className="premium-dialog-actions">
        <button type="button" className="premium-dialog-later" onClick={close}>Not now</button>
        <button type="button" className="premium-dialog-upgrade" disabled={!price || buying} aria-describedby="buy-week-price" onClick={() => void buy()}>
          {buying ? 'Opening Stripe…' : <>Buy {quantity} {quantity === 1 ? 'week' : 'weeks'}<span aria-hidden="true">→</span></>}
        </button>
      </div>
      </>}
    </dialog>
  </>;
}
