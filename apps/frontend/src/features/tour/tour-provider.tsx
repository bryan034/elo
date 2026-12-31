'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { profileApi } from '@/lib/api/profile';
import { useProfile } from '@/features/profile/profile-provider';
import { PremiumWelcome } from './premium-welcome';
import { ProductTour } from './product-tour';
import { tourSteps, type TourStepId } from './tour-steps';
import { clearPendingTour, pendingTour } from './tour-storage';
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
 const [greeted, setGreeted] = useState('');
 const welcoming = !!account?.premium_welcome && greeted !== account.id;

 useEffect(() => {
  setTour(account?.id && pendingTour(account.id) ? begin('first-run') : null);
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

 const route = welcoming ? undefined : steps[index]?.route;

 useEffect(() => {
  if (route && route !== pathname) router.push(route);
 }, [route, pathname, router]);

 function move(to: number) {
  if (tour) setTour({ ...tour, current: steps[to].id, left: true });
 }

 function end(finished: boolean) {
  if (!tour) return;
  const destination = tour.source === 'first-run' && account ? pendingTour(account.id)?.destination : undefined;
  clearPendingTour();
  setTour(null);
  router.push(destination ?? (tour.source === 'settings' ? '/settings' : finished ? '/career-goal' : '/dashboard'));
 }

 function greet() {
  if (!account) return;
  setGreeted(account.id);
  if (token) void profileApi('/premium-welcome/seen', { method: 'POST' }, token).catch(() => {});
 }

 return <TourContext.Provider value={startTour}>
  {children}
  {welcoming && !sessionChecking && !sessionError && <PremiumWelcome version={account.premium_welcome!} name={account.name} touring={!!tour} onContinue={greet} />}
  {tour && !welcoming && !sessionChecking && !sessionError && <ProductTour
   steps={steps}
   index={index}
   arrived={route === pathname}
   onBack={() => move(index - 1)}
   onNext={() => index === steps.length - 1 ? end(true) : move(index + 1)}
   onSkip={() => end(false)}
  />}
 </TourContext.Provider>;
}
