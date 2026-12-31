export type Payload = Record<string, unknown>;

export const WORKSPACE_ROUTES = ['calendar', 'career', 'career-goal', 'chats-socials', 'cv', 'dashboard', 'events', 'jobs', 'profile', 'reviews', 'roadmap', 'settings'];

export const isTrackedPage = (page: string) => page !== 'events' && WORKSPACE_ROUTES.includes(page);

const NEXT_BUNDLE = /((?:https?:\/\/[^\s'"\/@]+)?\/_next\/[^\s'"?#]*?\.js(?::\d+:\d+)?)/;
const URL_OR_PATH = /(https?:\/\/[^\s'"()<>]+)|(\/[^\s'"()<>]*)/g;
const EMAIL = /[^\s@<>()'",:;\/]+@[^\s@<>()'",:;\/]+\.[^\s@<>()'",:;\/]+/g;
const OBJECT_ID = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24})\b/gi;
const LONG_TOKEN = /\b(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{24,}\b/g;
const DIGITS = /\d{4,}/g;
const TEXT_LIMITS = { name: 50, message: 300, stack: 2000 };

function isIdSegment(segment: string) {
 let value: string;
 try { value = decodeURIComponent(segment); } catch { return true; }
 return value.includes('@') || value.length >= 32
  || /^\d+$/.test(value)
  || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  || /^[0-9a-f]{16,}$/i.test(value)
  || (value.length >= 16 && /\d/.test(value) && /^[\w\-+=.~]+$/.test(value));
}

const scrubSegments = (path: string) => path.split('/').map(segment => segment && isIdSegment(segment) ? ':id' : segment).join('/');

export function sanitizePath(value: string) {
 try { return scrubSegments(new URL(value, window.location.origin).pathname); } catch { return '/'; }
}

export function sanitizeReferrer(value: unknown) {
 if (typeof value !== 'string' || !value) return '';
 try {
  const url = new URL(value, window.location.origin);
  if (url.origin === window.location.origin) return url.pathname.split('/')[1] === 'events' ? '' : sanitizePath(value);
  return url.origin === 'null' ? '' : url.origin;
 } catch { return ''; }
}

function scrubLocation(_match: string, url?: string, path?: string) {
 if (!url) return scrubSegments(path!.split(/[?#]/)[0]);
 try {
  const parsed = new URL(url);
  return `${parsed.origin}${scrubSegments(parsed.pathname)}`;
 } catch { return '[url]'; }
}

const scrubProse = (text: string) => text
 .replace(URL_OR_PATH, scrubLocation)
 .replace(EMAIL, '[email]')
 .replace(OBJECT_ID, ':id')
 .replace(LONG_TOKEN, ':id')
 .replace(DIGITS, '[number]');

export function sanitizeText(value: string, limit: number, privateTerms: readonly string[] = []) {
 const named = privateTerms.reduce((text, term) => term.trim().length < 2 ? text
  : text.replace(new RegExp(term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[name]'), value.slice(0, limit * 4));
 return named.split(NEXT_BUNDLE).map((part, index) => index % 2 ? part : scrubProse(part)).join('').slice(0, limit);
}

function sanitizeValue(value: unknown, privateTerms: readonly string[]): unknown {
 if (typeof value === 'string') return sanitizeText(value, 100, privateTerms);
 if (Array.isArray(value)) return value.map(item => sanitizeValue(item, privateTerms));
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeValue(item, privateTerms)]));
 return value;
}

export function sanitizePayload(payload: Payload, privateTerms: readonly string[] = []): Payload | null {
 const url = sanitizePath(typeof payload.url === 'string' ? payload.url : '');
 if (!isTrackedPage(url.split('/')[1])) return null;
 const clean: Payload = { ...payload, url };
 delete clean.id;
 if ('referrer' in clean) clean.referrer = sanitizeReferrer(clean.referrer);
 if ('title' in clean) clean.title = url;
 for (const [key, limit] of Object.entries(TEXT_LIMITS)) {
  const value = clean[key];
  if (typeof value === 'string') clean[key] = sanitizeText(value, limit, privateTerms);
 }
 for (const key of ['data', 'tags', 'fingerprint']) {
  if (clean[key] !== undefined) clean[key] = sanitizeValue(clean[key], privateTerms);
 }
 return clean;
}
