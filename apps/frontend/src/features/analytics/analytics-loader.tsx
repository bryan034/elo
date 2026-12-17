"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useProfile } from '@/features/profile/profile-provider';
import { privacySettings } from '@/lib/api/privacy';
import { onAnalyticsChoice } from './choice';
import { clickLabel } from './click-label';
import { createPageTimer } from './page-timer';
import { recordActivity } from '@/lib/api/activity';
import { sanitizePath, WORKSPACE_ROUTES } from './sanitize';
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
 return <AnalyticsTracking key={token} token={token} websiteId={websiteId} accountName={account?.name}/>;
}

function AnalyticsTracking({ websiteId, accountName, token }: { websiteId: string; accountName?: string; token: string }) {
 const consent = useRef(true);
 const activity = useCallback((path: string, seconds = 0, buyWeek = false) => {
  const page = path.split('/')[1];
  if (consent.current && WORKSPACE_ROUTES.includes(page)) recordActivity(token, page, seconds, buyWeek);
 }, [token]);
 const pathname = usePathname();
 const [timer] = useState(() => createPageTimer((path, seconds) => {
  activity(path, seconds);
  window.umami?.track(payload => ({ ...payload, url: path, name: 'page-time', data: { path, seconds } }));
 }));
 const [sessionTimer] = useState(() => createPageTimer((_, seconds) => {
  window.umami?.track(payload => ({ ...payload, url: sanitizePath(window.location.pathname), name: 'session-time', data: { seconds } }));
 }));

 useEffect(() => setPrivateTerms(accountName ? [accountName] : []), [accountName]);

 useEffect(() => {
  const unsubscribe = onAnalyticsChoice(enabled => { consent.current = enabled; });
  startSending();
  loadTracker(websiteId);
  const clicked = (event: MouseEvent) => {
   if (event.target instanceof Element && event.target.closest('[data-buy-week]')) {
    activity(window.location.pathname, 0, true);
   }
   const label = clickLabel(event.target);
   if (label) window.umami?.track(label.slice(0, 50), { label, path: sanitizePath(window.location.pathname) });
  };
  sessionTimer.start('session');
  const heartbeat = window.setInterval(() => {
   if (document.visibilityState !== 'visible') return;
   timer.flush();
   timer.resume();
   sessionTimer.flush();
   sessionTimer.resume();
  }, SESSION_FLUSH_MS);
  const visibility = () => {
   if (document.visibilityState === 'visible') { timer.resume(); sessionTimer.resume(); return; }
   timer.flush();
   sessionTimer.flush();
  };
  document.addEventListener('click', clicked, true);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', timer.flush);
  window.addEventListener('pagehide', sessionTimer.flush);
  return () => {
   unsubscribe();
   window.clearInterval(heartbeat);
   document.removeEventListener('click', clicked, true);
   document.removeEventListener('visibilitychange', visibility);
   window.removeEventListener('pagehide', timer.flush);
   window.removeEventListener('pagehide', sessionTimer.flush);
   timer.stop();
   sessionTimer.stop();
   stopSending();
  };
 }, [websiteId, timer, sessionTimer, activity]);

 useEffect(() => {
  const path = sanitizePath(pathname);
  if (document.visibilityState === 'visible') activity(path);
  timer.start(path);
  return whenTrackerReady(umami => { umami.track(payload => ({ ...payload, url: path })); });
 }, [pathname, timer, activity]);

 return null;
}
