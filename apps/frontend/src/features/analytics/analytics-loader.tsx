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

 useEffect(() => setPrivateTerms(accountName ? [accountName] : []), [accountName]);

 useEffect(() => {
  startSending();
  loadTracker(websiteId);
  const clicked = (event: MouseEvent) => {
   const label = clickLabel(event.target);
   if (label) window.umami?.track(label.slice(0, 50), { label, path: sanitizePath(window.location.pathname) });
  };
  const visibility = () => { if (document.visibilityState === 'visible') timer.resume(); else timer.pause(); };
  document.addEventListener('click', clicked, true);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', timer.flush);
  return () => {
   document.removeEventListener('click', clicked, true);
   document.removeEventListener('visibilitychange', visibility);
   window.removeEventListener('pagehide', timer.flush);
   timer.stop();
   stopSending();
  };
 }, [websiteId, timer]);

 useEffect(() => {
  const path = sanitizePath(pathname);
  timer.start(path);
  return whenTrackerReady(umami => { umami.track(payload => ({ ...payload, url: path })); });
 }, [pathname, timer]);

 return null;
}
