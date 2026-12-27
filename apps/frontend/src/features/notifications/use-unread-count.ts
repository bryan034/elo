'use client';
import { useEffect, useState } from 'react';
import { notificationUnreadCount } from '@/lib/api/notifications';

const POLL_MS = 60_000;

export function useUnreadCount(token: string | undefined, enabled: boolean, paused: boolean) {
 const [count, setCount] = useState(0);
 const active = enabled && !!token;
 useEffect(() => { setCount(0); }, [token]);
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
    if (!signal.aborted) setCount(next);
   } catch {
    return;
   }
  };
  if (paused) return;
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
 }, [active, token, paused]);
 return [count, setCount] as const;
}
