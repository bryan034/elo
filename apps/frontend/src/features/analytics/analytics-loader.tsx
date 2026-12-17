"use client";
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useProfile } from '@/features/profile/profile-provider';
import { privacySettings } from '@/lib/api/privacy';
import { onAnalyticsChoice } from './choice';
import { clickLabel } from './click-label';
import { createPageTimer } from './page-timer';
import { sanitizePath } from './sanitize';
import { loadTracker, setPrivateTerms, startSending, stopSending, whenTrackerReady } from './tracker';

const SESSION_FLUSH_MS = 5 * 60 * 1000;

export function AnalyticsLoader() {
 const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID?.trim();
 const { token, account } = useProfile();
 const [choice, setChoice] = useState<{ token: string; enabled: boolean } | null>(null);
 useEffect(() => {
  if (!websiteId || !token) return;
  const controller = new AbortController();
  privacySettings(token, controller.signal).then(
   value => { if (!controller.signal.aborted) setChoice({ token, enabled: value.analytics_enabled === true }); },
   () => {},
  );
  const unsubscribe = onAnalyticsChoice(enabled => {
   controller.abort();
   if (!enabled) stopSending();
   setChoice({ token, enabled });
  });
  return () => { controller.abort(); unsubscribe(); };
 }, [websiteId, token]);
 if (!websiteId || !token || choice?.token !== token || !choice.enabled) return null;
 return <AnalyticsTracking websiteId={websiteId} accountName={account?.name}/>;
}

function AnalyticsTracking({ websiteId, accountName }: { websiteId: string; accountName?: string }) {
 const pathname = usePathname();
 const [timer] = useState(() => createPageTimer((path, seconds) => {
  window.umami?.track(payload => ({ ...payload, url: path, name: 'page-time', data: { path, seconds } }));
 }));
 const [sessionTimer] = useState(() => createPageTimer((_, seconds) => {
  window.umami?.track(payload => ({ ...payload, url: sanitizePath(window.location.pathname), name: 'session-time', data: { seconds } }));
 }));

 useEffect(() => setPrivateTerms(accountName ? [accountName] : []), [accountName]);

 useEffect(() => {
  startSending();
  loadTracker(websiteId);
  const clicked = (event: MouseEvent) => {
   const label = clickLabel(event.target);
   if (label) window.umami?.track(label.slice(0, 50), { label, path: sanitizePath(window.location.pathname) });
  };
  sessionTimer.start('session');
  const heartbeat = window.setInterval(() => {
   if (document.visibilityState !== 'visible') return;
   sessionTimer.flush();
   sessionTimer.resume();
  }, SESSION_FLUSH_MS);
  const visibility = () => {
   if (document.visibilityState === 'visible') { timer.resume(); sessionTimer.resume(); return; }
   timer.pause();
   sessionTimer.flush();
  };
  document.addEventListener('click', clicked, true);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', timer.flush);
  window.addEventListener('pagehide', sessionTimer.flush);
  return () => {
   window.clearInterval(heartbeat);
   document.removeEventListener('click', clicked, true);
   document.removeEventListener('visibilitychange', visibility);
   window.removeEventListener('pagehide', timer.flush);
   window.removeEventListener('pagehide', sessionTimer.flush);
   timer.stop();
   sessionTimer.stop();
   stopSending();
  };
 }, [websiteId, timer, sessionTimer]);

 useEffect(() => {
  const path = sanitizePath(pathname);
  timer.start(path);
  return whenTrackerReady(umami => { umami.track(payload => ({ ...payload, url: path })); });
 }, [pathname, timer]);

 return null;
}
