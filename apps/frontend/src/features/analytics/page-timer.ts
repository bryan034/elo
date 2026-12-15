const MAX_SECONDS = 4 * 60 * 60;

export function createPageTimer(send: (path: string, seconds: number) => void, now = () => performance.now()) {
 let path: string | null = null;
 let total = 0;
 let since: number | null = null;
 function pause() {
  if (since === null) return;
  total += now() - since;
  since = null;
 }
 function resume() {
  if (path !== null && since === null && document.visibilityState === 'visible') since = now();
 }
 function flush() {
  pause();
  if (path !== null && total >= 1000) send(path, Math.min(Math.round(total / 1000), MAX_SECONDS));
  total = 0;
 }
 return {
  pause, resume, flush,
  start(next: string) { flush(); path = next; resume(); },
  stop() { flush(); path = null; },
 };
}
