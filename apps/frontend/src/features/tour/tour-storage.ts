const key = 'elo.tour';

export function markTourPending(accountId: string) {
 try { sessionStorage.setItem(key, JSON.stringify({ account: accountId, source: 'first-run' })); } catch {}
}

export function isTourPending(accountId: string) {
 try {
  const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
  return !!saved && typeof saved === 'object' && 'account' in saved && saved.account === accountId;
 } catch { return false; }
}

export function clearPendingTour() {
 try { sessionStorage.removeItem(key); } catch {}
}
