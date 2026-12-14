const prefix = 'elo.job-apply-visits.';
export const visitKey = (accountId: string) => prefix + accountId;

export function clearApplyVisits(storage: Storage) {
 for (let i = storage.length - 1; i >= 0; i--) {
  const key = storage.key(i);
  if (key?.startsWith(prefix)) storage.removeItem(key);
 }
}

export function forgetApplyVisits(accountId: string) {
 try { localStorage.removeItem(visitKey(accountId)); } catch {}
 try { sessionStorage.removeItem(visitKey(accountId)); } catch {}
}
