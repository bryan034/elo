"use client";
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { billingRedirect, billingStatus, formatPrice, type WeekPrice } from '@/lib/api/billing';
import { PREMIUM_REQUIRED_EVENT, type PremiumFeature } from '@/lib/api/premium';
import { errorText } from '@/lib/errors';
import { BuyWeekDialog } from '@/features/profile/buy-week-dialog';
import { useProfile } from '@/features/profile/profile-provider';

const TRIGGER: Record<Exclude<PremiumFeature, 'roadmap'>, string> = {
 career: 'Switching your goal is Premium',
 cv: 'Re-uploading a CV is Premium',
 roadmap_outline: 'Generating another roadmap is Premium',
 quiz: 'You’ve used this month’s free quizzes',
 plan: 'elo Premium',
};

const ROWS: { feature: PremiumFeature; area: string; free: string; premium: string }[] = [
 { feature: 'career', area: 'Career goal', free: '1 goal a month', premium: 'Switch goals anytime' },
 { feature: 'cv', area: 'Skills Profile', free: '1 CV upload a month', premium: '3 CVs, re-upload anytime' },
 { feature: 'roadmap', area: 'Roadmap', free: '1 week token a month', premium: 'Plan every week now' },
 { feature: 'roadmap_outline', area: 'Generate', free: '1 roadmap', premium: 'Regenerate anytime' },
 { feature: 'quiz', area: 'Check yourself', free: '3 quizzes a month', premium: 'Unlimited Check yourself quizzes' },
];

function feature(value: unknown): PremiumFeature | null {
 const detail = value && typeof value === 'object' && 'feature' in value ? value.feature : null;
 return detail === 'career' || detail === 'cv' || detail === 'roadmap' || detail === 'roadmap_outline' || detail === 'quiz' || detail === 'plan' ? detail : null;
}

function Cross() {
 return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}

function Tick() {
 return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function PremiumDialog() {
 const { account, token } = useProfile();
 const premium = account?.account_type === 'premium';
 const [open, setOpen] = useState<{ feature: PremiumFeature; premium: boolean } | null>(null);
 const [opening, setOpening] = useState(false);
 const [error, setError] = useState('');
 const [weekPrice, setWeekPrice] = useState<WeekPrice | null>(null);
 const dialog = useRef<HTMLDivElement>(null);
 const close = useRef<HTMLButtonElement>(null);
 const returnTo = useRef<HTMLElement | null>(null);
 const navigation = useRef<AbortController | null>(null);
 useEffect(() => {
  const show = (event: Event) => {
   const next = feature((event as CustomEvent).detail);
   if (!next) return;
   if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.premium-dialog')) returnTo.current = document.activeElement;
   setError('');
   setOpen({ feature: next, premium });
  };
  window.addEventListener(PREMIUM_REQUIRED_EVENT, show);
  return () => window.removeEventListener(PREMIUM_REQUIRED_EVENT, show);
 }, [premium]);
 useEffect(() => {
  const restored = (event: PageTransitionEvent) => {
   if (!event.persisted) return;
   navigation.current?.abort();
   navigation.current = null;
   setOpening(false);
  };
  window.addEventListener('pageshow', restored);
  return () => { window.removeEventListener('pageshow', restored); navigation.current?.abort(); };
 }, []);
 useEffect(() => { if (open) close.current?.focus(); }, [open]);
 const dismiss = () => {
  navigation.current?.abort();
  navigation.current = null;
  setOpening(false);
  setOpen(null);
  returnTo.current?.focus();
  returnTo.current = null;
 };
 useEffect(() => { if (open && premium && !open.premium) dismiss(); }, [open, premium]);
 const weekTokens = !!open && !open.premium && open.feature === 'roadmap';
 const buyWeek = !!open && !open.premium && open.feature === 'plan';
 useEffect(() => {
  if (!buyWeek || !token) { setWeekPrice(null); return; }
  const controller = new AbortController();
  billingStatus(token, controller.signal).then(view => { if (!controller.signal.aborted) setWeekPrice(view.enabled ? view.week_price : null); }).catch(() => undefined);
  return () => controller.abort();
 }, [buyWeek, token]);

 async function upgrade() {
  if (!token || navigation.current) return;
  const controller = new AbortController();
  navigation.current = controller;
  setOpening(true);
  setError('');
  try {
   const url = await billingRedirect('checkout', token, controller.signal);
   if (!controller.signal.aborted) window.location.assign(url);
  } catch (cause) {
   if (controller.signal.aborted) return;
   navigation.current = null;
   setOpening(false);
   setError(errorText(cause, 'Stripe Checkout could not be opened. Try again.'));
  }
 }

 if (!open) return null;
 if (weekTokens && token) return <BuyWeekDialog initiallyOpen token={token} onDismiss={dismiss} />;
 return <div className="premium-dialog-veil" onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
  <div ref={dialog} className="premium-dialog" role="dialog" aria-modal="true" aria-labelledby="premium-dialog-title" aria-describedby="premium-dialog-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
    if (event.key === 'Tab') {
     const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []);
     if (!focusable.length) return;
     event.preventDefault();
     const index = focusable.indexOf(document.activeElement as HTMLElement);
     const step = event.shiftKey ? -1 : 1;
     focusable[(index + step + focusable.length) % focusable.length].focus();
    }
   }}>
   <button ref={close} type="button" className="premium-dialog-close" aria-label="Close" onClick={dismiss}><Cross /></button>
   <p className="premium-dialog-trigger">
    {open.feature !== 'plan' && <span aria-hidden="true"><svg width="10" height="10" viewBox="0 0 10 10"><rect x="2" y="4.5" width="6" height="4.5" rx="1" fill="currentColor" /><path d="M3.3 4.5V3.3a1.7 1.7 0 013.4 0v1.2" stroke="currentColor" fill="none" /></svg></span>}
    {open.feature !== 'roadmap' && TRIGGER[open.feature]}
   </p>
   <h2 id="premium-dialog-title">Plan your career <em>without the waiting.</em></h2>
   <p id="premium-dialog-description" className="premium-dialog-sub">Change direction whenever you need to.</p>
   <div className="premium-plans">
    <section className="premium-plan premium-plan-free" aria-label="Free">
     <header><span>Free</span><span className="premium-plan-current">Your plan</span></header>
     <ul>{ROWS.map(row => <li key={row.feature} className={row.feature === open.feature ? 'hit' : undefined}>
      <span className="premium-mark no"><Cross /></span><span><b>{row.free}</b><small>{row.area}</small></span>
     </li>)}</ul>
    </section>
    <section className="premium-plan premium-plan-premium" aria-label="Premium">
     <header><span>Premium</span><span className="premium-plan-badge">Unlock</span></header>
     <ul>{ROWS.map(row => <li key={row.feature} className={row.feature === open.feature ? 'hit' : undefined}>
      <span className="premium-mark yes"><Tick /></span><span><b>{row.premium}</b><small>{row.area}</small></span>
     </li>)}</ul>
     <p className="premium-plan-all"><span className="premium-mark"><Tick /></span>Plus everything in Free</p>
     <Image className="premium-plan-pip" src="/brand/pip-the-sprout.svg?pose=gentle-wave#gentle-wave" alt="" width={92} height={92} unoptimized draggable={false} />
    </section>
   </div>
   {error && <p className="premium-dialog-error" role="alert">{error}</p>}
   <div className="premium-dialog-actions">
    <button type="button" className="premium-dialog-later" onClick={dismiss}>Not now</button>
    <span className="premium-dialog-fine">Cancel anytime</span>
    <button type="button" className="premium-dialog-upgrade" disabled={opening || !token} onClick={() => void upgrade()}>
     {opening ? 'Opening Stripe…' : 'Upgrade to Premium'}<span aria-hidden="true">→</span>
    </button>
   </div>
   {buyWeek && weekPrice && <>
    <p className="premium-dialog-or" aria-hidden="true"><span>or</span></p>
    <div className="premium-week">
     <div><h3>One extra week</h3><p>Buy a week token. Use it to extend full task details by 7 days.</p></div>
     <div className="premium-week-buy"><strong>{formatPrice(weekPrice.unit_amount, weekPrice.currency)}</strong>
      <Link className="premium-dialog-upgrade" href="/profile/buy-week" onClick={dismiss}>Buy a week<span aria-hidden="true">→</span></Link></div>
    </div>
   </>}
  </div>
 </div>;
}
