"use client";
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PREMIUM_REQUIRED_EVENT, type PremiumFeature } from '@/lib/api/premium';
import { useProfile } from '@/features/profile/profile-provider';

const COPY: Record<PremiumFeature, { title: string; free: string }> = {
 career: { title: 'Changing your career goal', free: 'You can keep refining your current goal and asking questions about it.' },
 cv: { title: 'Re-uploading a saved CV file', free: 'You can upload one CV each calendar month, and retry its analysis if it fails.' },
 roadmap: { title: 'Changing your whole roadmap', free: 'You can plan one more week each calendar month after your first two, and add your own tasks to any week.' },
 roadmap_outline: { title: 'Generating another roadmap', free: 'You can keep editing your current roadmap and its tasks.' },
};

function feature(value: unknown): PremiumFeature | null {
 const detail = value && typeof value === 'object' && 'feature' in value ? value.feature : null;
 return detail === 'career' || detail === 'cv' || detail === 'roadmap' || detail === 'roadmap_outline' ? detail : null;
}

export function PremiumDialog() {
 const premium = useProfile().account?.account_type === 'premium';
 const [open, setOpen] = useState<{ feature: PremiumFeature; premium: boolean } | null>(null);
 const close = useRef<HTMLButtonElement>(null);
 const plans = useRef<HTMLAnchorElement>(null);
 const returnTo = useRef<HTMLElement | null>(null);
 useEffect(() => {
  const show = (event: Event) => {
   const next = feature((event as CustomEvent).detail);
   if (!next) return;
   if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.premium-dialog')) returnTo.current = document.activeElement;
   setOpen({ feature: next, premium });
  };
  window.addEventListener(PREMIUM_REQUIRED_EVENT, show);
  return () => window.removeEventListener(PREMIUM_REQUIRED_EVENT, show);
 }, [premium]);
 useEffect(() => { if (open) close.current?.focus(); }, [open]);
 const dismiss = () => { setOpen(null); returnTo.current?.focus(); returnTo.current = null; };
 useEffect(() => { if (open && premium && !open.premium) dismiss(); }, [open, premium]);
 if (!open) return null;
 const copy = COPY[open.feature];
 return <div className="premium-dialog-veil" onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
  <div className="premium-dialog" role="dialog" aria-modal="true" aria-labelledby="premium-dialog-title" aria-describedby="premium-dialog-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
    if (event.key === 'Tab') {
     event.preventDefault();
     if (document.activeElement === close.current) plans.current?.focus();
     else close.current?.focus();
    }
   }}>
   <p className="premium-dialog-tag">Premium feature</p>
   <h2 id="premium-dialog-title">{copy.title}</h2>
   <p id="premium-dialog-description">{copy.title} is part of elo Premium.</p>
   <p className="small">{copy.free}</p>
   <div className="premium-dialog-actions"><button ref={close} type="button" className="btn ghost" onClick={dismiss}>Close</button><Link ref={plans} href="/profile/billing" prefetch={false} className="btn pri" onClick={dismiss}>View Premium plan</Link></div>
  </div>
 </div>;
}
