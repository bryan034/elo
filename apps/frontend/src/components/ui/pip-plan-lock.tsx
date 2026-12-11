"use client";
import Image from 'next/image';
import type { CSSProperties } from 'react';
import { openPremium, type PremiumFeature } from '@/lib/api/premium';
import '@/styles/pip-plan-lock.css';

export function PipPlanLock({ label, className, style, frost = 'light', feature = 'plan' }: {
 label: string;
 className?: string;
 style?: CSSProperties;
 frost?: 'light' | 'strong';
 feature?: Extract<PremiumFeature, 'plan' | 'roadmap'>;
}) {
 return <div className={['pip-plan-lock', className].filter(Boolean).join(' ')} data-frost={frost} role="group" aria-label={label} style={style}>
  <div className="pip-plan-frost" aria-hidden="true"><i /><i /><i /></div>
  <div className="pip-plan-action">
   <Image className="pip-plan-mascot" src="/brand/pip-the-sprout.svg?pose=point#point" width={48} height={48} alt="" unoptimized />
   <button type="button" onClick={() => openPremium(feature)}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" /></svg>
    <span>View Pip’s curated plan for you</span>
   </button>
  </div>
 </div>;
}
