import { PREMIUM_WAITLIST_URL, recordPurchaseInterest } from '@/lib/api/billing';

export function WaitlistLink({ token, className, children }: { token?: string; className: string; children: React.ReactNode }) {
  return <a className={className} href={PREMIUM_WAITLIST_URL} target="_blank" rel="noopener noreferrer"
    onClick={() => { if (token) void recordPurchaseInterest({ kind: 'premium_waitlist' }, token); }}>{children}</a>;
}
