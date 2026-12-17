"use client";
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api/profile';
import { billingRedirect, requestPremium } from '@/lib/api/billing';
import { PREMIUM_REQUIRED_EVENT, type PremiumFeature } from '@/lib/api/premium';
import { errorText } from '@/lib/errors';
import { Cross, PremiumPlans } from '@/components/ui/premium-plans';
import { WaitlistLink } from '@/components/ui/waitlist-link';
import { BuyWeekDialog } from '@/features/profile/buy-week-dialog';
import { useProfile } from '@/features/profile/profile-provider';

const TRIGGER: Record<Exclude<PremiumFeature, 'roadmap'>, string> = {
 career: 'Switching your goal is Premium',
 cv: 'Re-uploading a CV is Premium',
 roadmap_outline: 'Generating another roadmap is Premium',
 quiz: 'You’ve used this month’s free quizzes',
 network: 'Expert networking is Premium',
 plan: 'elo Premium',
};

function PremiumRequest({ token }: { token: string }) {
 const [status, setStatus] = useState<'ready' | 'sending' | 'sent' | 'error'>('ready');
 if (status === 'sent') return <p role="status">Request sent. The elo team will review your account for complimentary Premium.</p>;
 return <div>
  <button type="button" className="text-link" disabled={status === 'sending'} onClick={async () => {
   setStatus('sending');
   try { setStatus((await requestPremium(token)).ok ? 'sent' : 'error'); }
   catch { setStatus('error'); }
  }}>{status === 'sending' ? 'Sending…' : 'Request complimentary Premium from the elo team'}</button>
  {status === 'error' && <p role="alert">We couldn’t send your request. Try again.</p>}
 </div>;
}

function feature(value: unknown): PremiumFeature | null {
 const detail = value && typeof value === 'object' && 'feature' in value ? value.feature : null;
 return detail === 'career' || detail === 'cv' || detail === 'roadmap' || detail === 'roadmap_outline' || detail === 'quiz' || detail === 'network' || detail === 'plan' ? detail : null;
}

export function PremiumDialog() {
 const { account, token, paymentsEnabled } = useProfile();
 const waitlist = paymentsEnabled === false;
 const premium = account?.account_type === 'premium';
 const [open, setOpen] = useState<{ feature: PremiumFeature; premium: boolean } | null>(null);
 const [opening, setOpening] = useState(false);
 const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
 const dialog = useRef<HTMLDivElement>(null);
 const close = useRef<HTMLButtonElement>(null);
 const returnTo = useRef<HTMLElement | null>(null);
 const navigation = useRef<AbortController | null>(null);
 useEffect(() => {
  const show = (event: Event) => {
   const next = feature((event as CustomEvent).detail);
   if (!next) return;
   if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.premium-dialog')) returnTo.current = document.activeElement;
   setError(null);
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

 async function upgrade() {
  if (!token || navigation.current) return;
  const controller = new AbortController();
  navigation.current = controller;
  setOpening(true);
  setError(null);
  try {
   const url = await billingRedirect('checkout', token, controller.signal);
   if (!controller.signal.aborted) window.location.assign(url);
  } catch (cause) {
   if (controller.signal.aborted) return;
   navigation.current = null;
   setOpening(false);
   if (cause instanceof ApiError && cause.status === 409) {
    setError({ message: cause.message, conflict: true });
   } else {
    setError({ message: errorText(cause, 'Stripe Checkout could not be opened. Try again.'), conflict: false });
   }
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
   <PremiumPlans highlight={open.feature} />
   {error && <p className="premium-dialog-error" role="alert">{error.message}</p>}
   {waitlist && token && <PremiumRequest token={token} />}
   <div className="premium-dialog-actions">
    <button type="button" className="premium-dialog-later" onClick={dismiss}>Not now</button>
    {waitlist ? <>
     <span className="premium-dialog-fine">Opens a Google Form</span>
     <WaitlistLink token={token} className="premium-dialog-upgrade">Upgrade to Premium<span aria-hidden="true">→</span></WaitlistLink>
    </> : error?.conflict ? <a className="premium-dialog-upgrade" href="/profile/billing">Plan and billing<span aria-hidden="true">→</span></a> : <>
     <span className="premium-dialog-fine">Cancel anytime</span>
     <button type="button" className="premium-dialog-upgrade" disabled={opening || !token} onClick={() => void upgrade()}>
      {opening ? 'Opening Stripe…' : 'Upgrade to Premium'}<span aria-hidden="true">→</span>
     </button>
    </>}
   </div>
  </div>
 </div>;
}
