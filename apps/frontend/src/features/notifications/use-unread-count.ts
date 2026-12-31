'use client';
import { useBanner } from '@/components/ui/banner';
import { useEffect, useRef, useState } from 'react';
import { notificationUnreadCount } from '@/lib/api/notifications';

const POLL_MS = 60_000;

export function useUnreadCount(token: string | undefined, enabled: boolean, paused: boolean) {
 const [count, setCount] = useState(0);
 const [, show] = useBanner();
 const previous = useRef<number | null>(null);
 const active = enabled && !!token;
 useEffect(() => { setCount(0); previous.current = null; }, [token]);
 useEffect(() => {
  if (!active) { setCount(0); return; }
  let abort = new AbortController();
  const refresh = async () => {
   if (document.hidden) return;
   abort.abort();
   abort = new AbortController();
   const signal = abort.signal;
   try {
    const next = await notificationUnreadCount(token, signal);
    if (signal.aborted) return;
    if (previous.current !== null && next > previous.current) {
     show(next - previous.current === 1 ? 'You have a new notification' : 'You have new notifications', 'info');
    }
    previous.current = next;
    setCount(next);
   } catch {
    return;
   }
  };
  if (paused) { previous.current = null; return; }
  void refresh();
  const timer = window.setInterval(() => { void refresh(); }, POLL_MS);
  const visible = () => { if (!document.hidden) void refresh(); };
  window.addEventListener('focus', visible);
  document.addEventListener('visibilitychange', visible);
  return () => {
   abort.abort();
   window.clearInterval(timer);
   window.removeEventListener('focus', visible);
   document.removeEventListener('visibilitychange', visible);
  };
 }, [active, token, paused, show]);
 return [count, setCount] as const;
}
