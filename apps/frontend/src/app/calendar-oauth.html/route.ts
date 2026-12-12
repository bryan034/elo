import { NextRequest } from 'next/server';

export function GET(request: NextRequest) {
 const nonce = request.headers.get('x-nonce');
 if (!nonce || !/^[A-Za-z0-9+/]+=*$/.test(nonce)) return new Response(null, { status: 400 });
 return new Response(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Connecting your calendar</title></head>
<body>
<p role="status">Close this window and try connecting again in elo.</p>
<script nonce="${nonce}">
 const params = new URLSearchParams(location.search);
 history.replaceState(null, '', location.pathname);
 const result = {
  type: 'elo-calendar-oauth',
  code: params.get('code'),
  state: params.get('state'),
  error: params.get('error')
 };
 if (result.state && window.BroadcastChannel) {
  const channel = new BroadcastChannel('elo-calendar-' + result.state);
  channel.postMessage(result);
  channel.close();
 } else if (window.opener && !window.opener.closed) {
  window.opener.postMessage(result, location.origin);
 }
 window.close();
</script>
</body></html>`, { headers: {
  'Content-Type': 'text/html; charset=utf-8',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
 } });
}
