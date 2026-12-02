"use client";
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { announceInputsChanged, useComparison } from './comparison';

const attempted = new Set<string>();
export function resetAutomaticEvaluations() { attempted.clear(); }

const evaluates = (path: string) => path === '/cv' || path.startsWith('/cv/') || path === '/career-goal' || path.startsWith('/career-goal/');

export function AutoEvaluation() {
 const { token } = useProfile();
 const pathname = usePathname();
 const c = useComparison(token);
 const lastPath = useRef(pathname);
 useEffect(() => { if (pathname !== lastPath.current) { lastPath.current = pathname; announceInputsChanged(); } }, [pathname]);

 const context = c.context, previous = c.current?.result, operation = c.current?.operation;
 const running = !!operation && ['pending', 'running'].includes(operation.status);
 const hash = context?.input_hash;
 const needed = !!context?.ready && !!hash && (!previous || previous.input_hash !== hash);
 const auto = evaluates(pathname) && needed && !running && !c.busy && !c.error;
 const ready = auto && context!.cv_reviewed !== false && !context!.research_pending && context!.model_available && !operation?.retry_after;
 useEffect(() => {
  if (!ready || !hash || attempted.has(hash)) return;
  attempted.add(hash);
  void c.compare();
 }, [ready, hash, c]);
 const waitingForResearch = auto && !!context?.research_pending;
 useEffect(() => {
  if (!waitingForResearch) return;
  const timer = setInterval(announceInputsChanged, 10000);
  return () => clearInterval(timer);
 }, [waitingForResearch]);
 return null;
}
