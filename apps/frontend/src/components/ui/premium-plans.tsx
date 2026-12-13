import Image from 'next/image';
import type { PremiumFeature } from '@/lib/api/premium';

const ROWS: { feature: PremiumFeature; area: string; free: string; premium: string }[] = [
 { feature: 'network', area: 'Expert networking', free: 'No expert discovery', premium: 'Connect and message experts' },
 { feature: 'career', area: 'Career goal', free: '1 goal a month', premium: 'Switch goals anytime' },
 { feature: 'cv', area: 'Skills Profile', free: '1 CV upload a month', premium: '3 CVs, re-upload anytime' },
 { feature: 'roadmap', area: 'Roadmap', free: '1 week token a month', premium: 'Plan every week now' },
 { feature: 'roadmap_outline', area: 'Generate', free: '1 roadmap', premium: 'Regenerate anytime' },
 { feature: 'quiz', area: 'Check yourself', free: '3 quizzes a month', premium: 'Unlimited Check yourself quizzes' },
];

export function Cross() {
 return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}

function Tick() {
 return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function PremiumPlans({ highlight, subscribed = false }: { highlight?: PremiumFeature; subscribed?: boolean }) {
 return <div className={`premium-plans${subscribed ? ' premium-plans-subscribed' : ''}`}>
  {!subscribed && <section className="premium-plan premium-plan-free" aria-label="Free">
   <header><span>Free</span><span className="premium-plan-current">Your plan</span></header>
   <ul>{ROWS.map(row => <li key={row.feature} className={row.feature === highlight ? 'hit' : undefined}>
    <span className="premium-mark no"><Cross /></span><span><b>{row.free}</b><small>{row.area}</small></span>
   </li>)}</ul>
  </section>}
  <section className="premium-plan premium-plan-premium" aria-label="Premium">
   <header><span>Premium</span><span className="premium-plan-badge">{subscribed ? 'Your plan' : 'Unlock'}</span></header>
   <ul>{ROWS.map(row => <li key={row.feature} className={row.feature === highlight ? 'hit' : undefined}>
    <span className="premium-mark yes"><Tick /></span><span><b>{row.premium}</b><small>{row.area}</small></span>
   </li>)}</ul>
   <p className="premium-plan-all"><span className="premium-mark"><Tick /></span>Plus everything in Free</p>
   <Image className="premium-plan-pip" src="/brand/pip-the-sprout.svg?pose=gentle-wave#gentle-wave" alt="" width={92} height={92} unoptimized draggable={false} />
  </section>
 </div>;
}
