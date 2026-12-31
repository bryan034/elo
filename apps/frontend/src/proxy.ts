import { NextRequest, NextResponse } from 'next/server';
import { featureFlags } from './lib/feature-flags';

function disabledPage(path: string) {
 const [, area, tab] = path.split('/', 3);
 if (area === 'jobs') return !featureFlags.jobs;
 if (area !== 'events') return false;
 if (!tab) return !featureFlags.eventDiscovery && !featureFlags.eventHosting;
 if (tab === 'explore' || tab === 'saved') return !featureFlags.eventDiscovery;
 return !featureFlags.eventHosting;
}

export function proxy(request: NextRequest) {
 const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
 const development = process.env.NODE_ENV === 'development';
 const policy = [
  "default-src 'self'",
  `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' https://accounts.google.com/gsi/${development ? ' ws: wss:' : ''}`,
  'frame-src https://accounts.google.com/gsi/',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
 ].join('; ');
 const headers = new Headers(request.headers);
 headers.set('x-nonce', nonce);
 headers.set('Content-Security-Policy', policy);
 const response = disabledPage(request.nextUrl.pathname)
  ? NextResponse.rewrite(new URL('/404', request.url), { status: 404, request: { headers } })
  : NextResponse.next({ request: { headers } });
 response.headers.set('Content-Security-Policy', policy);
 response.headers.set('Cache-Control', 'private, no-store');
 return response;
}

export const config = {
 matcher: ['/((?!api/|_next/static/|_next/image|_next/webpack-hmr|_next/hmr|brand/|fonts/|favicon\\.ico|robots\\.txt|sitemap\\.xml).*)'],
};
