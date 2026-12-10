"use client";
import type { CSSProperties } from 'react';
import { openPremium } from '@/lib/api/premium';

export const lockLabel = (firstWeek: number, lastWeek = firstWeek) => `${firstWeek === lastWeek ? `Week ${firstWeek} is` : `Weeks ${firstWeek}–${lastWeek} are`} a Premium feature. Upgrade to Premium`;
export const LockIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export function LockOverlay({ firstWeek, lastWeek, style }: { firstWeek: number; lastWeek: number; style?: CSSProperties }) {
 return <button type="button" className="rv-lock" style={style} aria-label={lockLabel(firstWeek, lastWeek)} onClick={() => openPremium('plan')}>
  <span className="rv-lock-body"><LockIcon /><span className="rv-lock-text">Upgrade to Premium</span></span>
 </button>;
}
