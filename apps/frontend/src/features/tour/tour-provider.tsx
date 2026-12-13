'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useProfile } from '@/features/profile/profile-provider';
import { ProductTour } from './product-tour';
import { tourSteps } from './tour-steps';
import { clearPendingTour, isTourPending } from './tour-storage';

export type TourSource = 'first-run' | 'settings';

const TourContext = createContext<((source: TourSource) => void) | null>(null);

export function useTour() {
 const startTour = useContext(TourContext);
 if (!startTour) throw new Error('TourProvider is required.');
 return { startTour };
}

export function TourProvider({ children }: { children: ReactNode }) {
 const { account, sessionChecking, sessionError } = useProfile();
 const router = useRouter();
 const pathname = usePathname();
 const [tour, setTour] = useState<{ source: TourSource; step: number } | null>(null);
 const startTour = useCallback((source: TourSource) => setTour({ source, step: 0 }), []);

 useEffect(() => {
  setTour(account?.id && isTourPending(account.id) ? { source: 'first-run', step: 0 } : null);
 }, [account?.id]);

 function move(step: number) {
  if (!tour) return;
  setTour({ ...tour, step });
  const { route } = tourSteps[step];
  if (route && route !== pathname) router.push(route);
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
   step={tour.step}
   onBack={() => move(tour.step - 1)}
   onNext={() => tour.step === tourSteps.length - 1 ? end(true) : move(tour.step + 1)}
   onSkip={() => end(false)}
  />}
 </TourContext.Provider>;
}
