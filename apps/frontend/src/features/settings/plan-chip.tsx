"use client";
import Link from 'next/link';
import { useProfile } from '@/features/profile/profile-provider';
import { openPremium } from '@/lib/api/premium';

export function PlanChip() {
 const { account } = useProfile();
 if (!account) return null;
 const premium = account.account_type === 'premium';
 return <div className="settings-plan-chip">
  <span className="k">Your plan</span>
  <strong>{premium ? 'Premium' : 'Free'}</strong>
  {premium
   ? <Link className="settings-plan-chip-action" href="/profile/billing">Manage billing<span aria-hidden="true">→</span></Link>
   : <button type="button" className="settings-plan-chip-action" onClick={() => openPremium('plan')}>Upgrade to Premium<span aria-hidden="true">→</span></button>}
 </div>;
}
