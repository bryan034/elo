import { useSyncExternalStore } from 'react';
import { motionCookie, parseMotion, type Motion } from './motion';

const deviceQuery = '(prefers-reduced-motion: reduce)';

export const startPages = [
 { href: '/dashboard', label: 'Home' },
 { href: '/career-goal', label: 'Career Goal' },
 { href: '/roadmap', label: 'Roadmap' },
 { href: '/calendar', label: 'Calendar' },
] as const;
const startKey = 'elo.start-page';
const pipKey = 'elo.pip.hidden';

const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

export function subscribePreferences(listener: () => void) {
 listeners.add(listener);
 const media = typeof window !== 'undefined' ? window.matchMedia?.(deviceQuery) : undefined;
 media?.addEventListener?.('change', listener);
 return () => { listeners.delete(listener); media?.removeEventListener?.('change', listener); };
}

export function currentMotion(): Motion {
 return parseMotion(document.documentElement.dataset.motion);
}

export function setMotion(motion: Motion) {
 if (motion === 'reduce') document.documentElement.dataset.motion = 'reduce';
 else delete document.documentElement.dataset.motion;
 const secure = window.location.protocol === 'https:' ? '; Secure' : '';
 document.cookie = `${motionCookie}=${motion}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
 changed();
}

/** True when the user chose Reduce motion in Settings or their device asks for less motion. */
export function prefersReducedMotion() {
 if (typeof window === 'undefined') return false;
 return document.documentElement.dataset.motion === 'reduce' || !!window.matchMedia?.(deviceQuery).matches;
}

function read(key: string) {
 try { return window.localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string | null) {
 try {
  if (value === null) window.localStorage.removeItem(key);
  else window.localStorage.setItem(key, value);
 } catch {}
 changed();
}

export function startPage(): string {
 const saved = read(startKey);
 return startPages.find(page => page.href === saved)?.href ?? '/dashboard';
}

export const setStartPage = (href: string) => write(startKey, href === '/dashboard' ? null : href);

export const pipShown = () => read(pipKey) !== '1';

export const setPipShown = (shown: boolean) => write(pipKey, shown ? null : '1');

export function usePreference<T>(get: () => T, server: T) {
 return useSyncExternalStore(subscribePreferences, get, () => server);
}
