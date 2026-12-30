"use client";
import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import '@/styles/banner.css';

type Tone = 'success' | 'error' | 'info';
type Notice = { message: string; tone: Tone; href?: string };
type Show = (message: string, tone?: Tone, href?: string) => void;
const Banners = createContext<Show | null>(null);

export function Banner({ message, tone, href, children }: Notice & { children?: ReactNode }) {
 return <div className={`ws-banner show is-${tone}`} role="status" aria-live="polite" aria-atomic="true">
  <svg className="ws-banner-icon" viewBox="0 0 20 20" aria-hidden="true">
   <circle cx="10" cy="10" r="10"/>
   <path d={tone === 'success' ? 'M5.8 10.4l2.7 2.7 5.7-5.9' : 'M10 5.5v5M10 14v.1'}/>
  </svg>
  <span>{message}</span>
  {href && <Link href={href}>View</Link>}
  {children}
 </div>;
}

export function useBanner(): [ReactNode, Show] {
 const shared = useContext(Banners);
 const [queue, setQueue] = useState<Notice[]>([]);
 const [paused, setPaused] = useState(false);
 const current = queue[0];
 const show = useCallback<Show>((message, tone = 'success', href) => {
  if (!message) return;
  setQueue(previous => {
   const last = previous.at(-1);
   if (last?.message === message && last.tone === tone && last.href === href) return previous;
   return [...previous, { message, tone, href }];
  });
 }, []);
 const dismiss = useCallback(() => { setPaused(false); setQueue(previous => previous.slice(1)); }, []);
 useEffect(() => {
  if (!current || paused) return;
  const timer = setTimeout(dismiss, current.tone === 'success' && !current.href ? 2800 : 6500);
  return () => clearTimeout(timer);
 }, [current, paused, dismiss]);
 if (shared) return [null, shared];
 return [current && <div onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
  onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
  <Banner {...current}>
   {(current.tone !== 'success' || current.href) && <button type="button" aria-label="Dismiss notification" onClick={dismiss}>×</button>}
  </Banner>
 </div>, show];
}

export function BannerProvider({ children }: { children: ReactNode }) {
 const [banner, show] = useBanner();
 const [offline, setOffline] = useState(false);
 useEffect(() => {
  const lost = () => setOffline(true);
  const restored = () => { setOffline(false); show('Back online'); };
  setOffline(!navigator.onLine);
  window.addEventListener('offline', lost);
  window.addEventListener('online', restored);
  return () => { window.removeEventListener('offline', lost); window.removeEventListener('online', restored); };
 }, [show]);
 return <Banners.Provider value={show}>
  {children}
  {offline && !banner ? <Banner message="You’re offline. Check your connection before saving." tone="info"/> : banner}
 </Banners.Provider>;
}
