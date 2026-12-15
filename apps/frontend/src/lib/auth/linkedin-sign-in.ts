import type { LinkedInStart, LinkedInCallback } from '@/lib/api/profile';

export class SignInCancelled extends Error {
 constructor() { super('LinkedIn sign-in cancelled.'); }
}

export async function authorizeLinkedIn(start: (signal: AbortSignal) => Promise<LinkedInStart>, signal: AbortSignal): Promise<LinkedInCallback> {
 if (!window.BroadcastChannel) throw new Error('Use a newer browser to sign in with LinkedIn, or continue with email.');
 const popup = window.open('', '_blank', 'popup,width=520,height=720');
 if (!popup) throw new Error('Allow pop-ups for elo, then try LinkedIn again.');
 popup.opener = null;
 try {
  const { url, state } = await start(signal);
  signal.throwIfAborted();
  const target = new URL(url);
  const redirect = target.searchParams.get('redirect_uri');
  if (target.origin !== 'https://www.linkedin.com' || target.pathname !== '/oauth/v2/authorization'
      || target.searchParams.get('state') !== state || !/^[A-Za-z0-9_-]{32,128}$/.test(state) || !redirect)
   throw new Error('LinkedIn sign-in is unavailable on this site. Use email instead.');
  if (redirect !== window.location.origin + '/linkedin-oauth.html') {
   let configured: URL | null = null;
   try { configured = new URL(redirect); } catch {}
   if (configured && configured.pathname === '/linkedin-oauth.html' && !configured.search && !configured.hash && /^https?:$/.test(configured.protocol))
    throw new Error(`LinkedIn sign-in is set up for ${configured.origin}. Open elo there, or use email.`);
   throw new Error('LinkedIn sign-in is unavailable on this site. Use email instead.');
  }
  const channel = new BroadcastChannel('elo-linkedin-' + state);
  let timeout: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  let watcher: ReturnType<typeof setInterval>;
  let closeTimer: () => void = () => {};
  try {
   return await new Promise<LinkedInCallback>((resolve, reject) => {
    cancel = () => reject(new SignInCancelled());
    signal.addEventListener('abort', cancel);
    timeout = setTimeout(() => reject(new Error('LinkedIn sign-in timed out. Try again.')), 600_000);
    channel.onmessage = ({ origin, data }) => {
     if (origin !== window.location.origin || data?.state !== state) return;
     if (data.denied === true) {
      reject(new SignInCancelled());
      return;
     }
     if (typeof data.code !== 'string' || !data.code || data.code.length > 4096) {
      reject(new Error('LinkedIn didn’t grant access. Try again or use email.'));
      return;
     }
     resolve({ code: data.code, state });
    };
    let closing: ReturnType<typeof setTimeout> | undefined;
    watcher = setInterval(() => {
     if (popup.closed && !closing) closing = setTimeout(() => reject(new SignInCancelled()), 1500);
    }, 500);
    closeTimer = () => { clearInterval(watcher); clearTimeout(closing); };
    popup.location.replace(url);
   });
  } finally {
   channel.close();
   clearTimeout(timeout!);
   closeTimer();
   signal.removeEventListener('abort', cancel!);
  }
 } finally { popup.close(); }
}
