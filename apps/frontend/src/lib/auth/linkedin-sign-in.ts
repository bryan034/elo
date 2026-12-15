import type { LinkedInStart, LinkedInCallback } from '@/lib/api/profile';

export async function authorizeLinkedIn(start: (signal: AbortSignal) => Promise<LinkedInStart>, signal: AbortSignal): Promise<LinkedInCallback> {
 if (!window.BroadcastChannel) throw new Error('Use a newer browser to sign in with LinkedIn, or continue with email.');
 const popup = window.open('', '_blank', 'popup,width=520,height=720');
 if (!popup) throw new Error('Allow pop-ups for elo, then try LinkedIn again.');
 popup.opener = null;
 try {
  const { url, state } = await start(signal);
  signal.throwIfAborted();
  const target = new URL(url);
  if (target.origin !== 'https://www.linkedin.com' || target.pathname !== '/oauth/v2/authorization'
      || target.searchParams.get('state') !== state || !/^[A-Za-z0-9_-]{32,128}$/.test(state)
      || target.searchParams.get('redirect_uri') !== window.location.origin + '/linkedin-oauth.html')
   throw new Error('LinkedIn sign-in is unavailable on this site. Use email instead.');
  const channel = new BroadcastChannel('elo-linkedin-' + state);
  let timeout: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  try {
   return await new Promise<LinkedInCallback>((resolve, reject) => {
    cancel = () => reject(new Error('LinkedIn sign-in cancelled.'));
    signal.addEventListener('abort', cancel);
    timeout = setTimeout(() => reject(new Error('LinkedIn sign-in timed out. Try again.')), 600_000);
    channel.onmessage = ({ origin, data }) => {
     if (origin !== window.location.origin || data?.state !== state) return;
     if (typeof data.code !== 'string' || !data.code || data.code.length > 4096) {
      reject(new Error('LinkedIn didn’t grant access. Try again or use email.'));
      return;
     }
     resolve({ code: data.code, state });
    };
    popup.location.replace(url);
   });
  } finally {
   channel.close();
   clearTimeout(timeout!);
   signal.removeEventListener('abort', cancel!);
  }
 } finally { popup.close(); }
}
