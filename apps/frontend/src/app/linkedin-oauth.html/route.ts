import { NextRequest } from 'next/server';

export function GET(request: NextRequest) {
 const nonce = request.headers.get('x-nonce');
 if (!nonce || !/^[A-Za-z0-9+/]+=*$/.test(nonce)) return new Response(null, { status: 400 });
 return new Response(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>LinkedIn sign-in</title></head>
<body>
<p role="status">Return to elo to finish signing in. If nothing happens, close this window and try again.</p>
<script nonce="${nonce}">
 const params = new URLSearchParams(location.search);
 history.replaceState(null, '', location.pathname);
 const state = params.get('state');
 if (params.getAll('state').length === 1 && /^[A-Za-z0-9_-]{32,128}$/.test(state) && window.BroadcastChannel) {
  const channel = new BroadcastChannel('elo-linkedin-' + state);
  const code = !params.has('error') && params.getAll('code').length === 1 ? params.get('code') : null;
  const denied = ['access_denied', 'user_cancelled_login', 'user_cancelled_authorize'].includes(params.get('error'));
  channel.postMessage({ state, code, denied });
  channel.close();
 }
 window.close();
</script>
</body></html>`, { headers: {
  'Content-Type': 'text/html; charset=utf-8',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
 } });
}
