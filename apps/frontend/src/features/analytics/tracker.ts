import { sanitizePayload, type Payload } from './sanitize';

const SCRIPT_ID = 'elo-umami';

type Umami = { track: {
 (name: string, data: Payload): unknown;
 (build: (payload: Payload) => Payload): unknown;
} };

declare global {
 interface Window {
  umami?: Umami;
  eloAnalyticsBeforeSend?: (type: string, payload: Payload) => Payload | null;
 }
}

let sending = false;
let privateTerms: string[] = [];

export function startSending() { sending = true; }
export function stopSending() { sending = false; }
export function setPrivateTerms(terms: string[]) { privateTerms = terms; }

// Umami sends the payload unfiltered if this is missing and rejects if it throws, so it stays installed and fails closed.
function beforeSend(type: string, payload: Payload) {
 if (!sending || type === 'identify') return null;
 try { return sanitizePayload(payload, privateTerms); } catch { return null; }
}

export function loadTracker(websiteId: string) {
 window.eloAnalyticsBeforeSend = beforeSend;
 if (document.getElementById(SCRIPT_ID)) return;
 const script = document.createElement('script');
 script.id = SCRIPT_ID;
 script.src = '/analytics/script.js';
 Object.entries({
  'website-id': websiteId,
  'host-url': '/analytics',
  'auto-pageview': 'false',
  performance: 'true',
  errors: 'true',
  'exclude-search': 'true',
  'exclude-hash': 'true',
  'before-send': 'eloAnalyticsBeforeSend',
 }).forEach(([name, value]) => script.setAttribute(`data-${name}`, value));
 script.addEventListener('error', () => script.remove());
 document.head.appendChild(script);
}

export function whenTrackerReady(run: (umami: Umami) => void) {
 if (window.umami) { run(window.umami); return () => {}; }
 const script = document.getElementById(SCRIPT_ID);
 const loaded = () => { if (window.umami) run(window.umami); };
 script?.addEventListener('load', loaded);
 return () => script?.removeEventListener('load', loaded);
}
