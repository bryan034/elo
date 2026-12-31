import { eventInvitation } from '@/lib/event-links';

const key = 'elo.tour';

export function markTourPending(accountId: string) {
 const event = eventInvitation(new URLSearchParams(window.location.search).get('event'))?.id;
 try { sessionStorage.setItem(key, JSON.stringify({ account: accountId, source: 'first-run', event })); } catch {}
}

export function pendingTour(accountId: string) {
 try {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
  if (saved && typeof saved === 'object' && 'account' in saved && saved.account === accountId) {
   return { destination: 'event' in saved ? eventInvitation(saved.event)?.href : undefined };
  }
 } catch {}
}

export function clearPendingTour() {
 try { sessionStorage.removeItem(key); } catch {}
}
