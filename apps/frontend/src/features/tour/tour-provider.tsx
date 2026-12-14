'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useProfile } from '@/features/profile/profile-provider';
import { ProductTour } from './product-tour';
import { tourSteps, type TourStepId } from './tour-steps';
import { clearPendingTour, isTourPending } from './tour-storage';
import { completedChecks } from './tour-completion';

export type TourSource = 'first-run' | 'settings';

type Tour = { source: TourSource; current: TourStepId; left: boolean; done: TourStepId[] };
const begin = (source: TourSource): Tour => ({ source, current: 'intro', left: false, done: [] });

const TourContext = createContext<((source: TourSource) => void) | null>(null);

export function useTour() {
 const startTour = useContext(TourContext);
 if (!startTour) throw new Error('TourProvider is required.');
 return { startTour };
}

export function TourProvider({ children }: { children: ReactNode }) {
 const { account, token, sessionChecking, sessionError } = useProfile();
 const router = useRouter();
 const pathname = usePathname();
 const [tour, setTour] = useState<Tour | null>(null);
 const startTour = useCallback((source: TourSource) => setTour(begin(source)), []);
 const settling = !!tour && !tour.left;

 useEffect(() => {
  setTour(account?.id && isTourPending(account.id) ? begin('first-run') : null);
 }, [account?.id]);

 useEffect(() => {
  if (!settling || !token) return;
  const controller = new AbortController();
  for (const [id, check] of completedChecks) {
   check(token, controller.signal).then(complete => {
    if (complete && !controller.signal.aborted) setTour(current => current && !current.left ? { ...current, done: [...current.done, id] } : current);
   }).catch(() => {});
  }
  return () => controller.abort();
 }, [settling, token]);

 const steps = tourSteps.filter(step => !tour?.done.includes(step.id));
 const index = steps.findIndex(step => step.id === tour?.current);

 const route = steps[index]?.route;

 useEffect(() => {
  if (route && route !== pathname) router.push(route);
 }, [route, pathname, router]);

 function move(to: number) {
  if (tour) setTour({ ...tour, current: steps[to].id, left: true });
 }

 function end(finished: boolean) {
  if (!tour) return;
  clearPendingTour();
  setTour(null);
  router.push(tour.source === 'settings' ? '/settings' : finished ? '/career-goal' : '/dashboard');
 }

 return <TourContext.Provider value={startTour}>
  {children}
  {tour && !sessionChecking && !sessionError && <ProductTour
   steps={steps}
   index={index}
   arrived={route === pathname}
   onBack={() => move(index - 1)}
   onNext={() => index === steps.length - 1 ? end(true) : move(index + 1)}
   onSkip={() => end(false)}
  />}
 </TourContext.Provider>;
}
