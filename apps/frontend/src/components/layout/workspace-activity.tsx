"use client";
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { assessmentApi, type EvaluationOperation } from '@/lib/api/assessment';
import { cvApi } from '@/lib/api/cv';
import { roadmapApi } from '@/lib/api/roadmap';
import type { OperationAccepted } from '@/features/roadmap/types';
import { useBanner } from '@/components/ui/banner';

const destinations = {
 cv: { href: '/cv', label: 'CV review' },
 evaluation: { href: '/career-goal', label: 'Skills evaluation' },
 roadmap: { href: '/roadmap', label: 'Roadmap' },
};
type Kind = keyof typeof destinations;
type Work = { kind: Kind; id: string };
type Track = (kind: Kind, id: string | null) => void;
export const ActivityContext = createContext<Track | null>(null);

export function useTrackActivity(kind: Kind, id: string | null | undefined) {
 const track = useContext(ActivityContext);
 useEffect(() => {
  if (id !== undefined) track?.(kind, id);
 }, [track, kind, id]);
}

async function check({ kind, id }: Work, token: string, signal: AbortSignal) {
 if (kind === 'cv') {
  const result = await cvApi.list(token, signal);
  const cv = result.cvs.find(item => item.operation_id === id);
  if (!cv) return 'superseded';
  return cv.status === 'ready' ? 'succeeded' : cv.status;
 }
 const result = kind === 'evaluation'
  ? await assessmentApi<{ operation: EvaluationOperation | null }>('/operation', token, undefined, signal)
  : await roadmapApi<OperationAccepted>('/progress', token, undefined, signal);
 return result.operation?.id === id ? result.operation.status : 'superseded';
}

export function useBackgroundActivity(token: string | undefined, path: string) {
 const [work, setWork] = useState<Work[]>([]);
 const [, show] = useBanner();
 const track = useCallback<Track>((kind, id) => {
  setWork(items => {
   if ((items.find(item => item.kind === kind)?.id ?? null) === id) return items;
   const rest = items.filter(item => item.kind !== kind);
   return id ? [...rest, { kind, id }] : rest;
  });
 }, []);
 useEffect(() => {
  if (!token || !work.length) return;
  const controller = new AbortController();
  const { signal } = controller;
  const timers = work.map(item => {
   const { href, label } = destinations[item.kind];
   if (path.startsWith(href) || (item.kind === 'evaluation' && path === '/cv')) return;
   let failures = 0;
   let timer: ReturnType<typeof setTimeout>;
   const poll = async () => {
    if (signal.aborted) return;
    if (!document.hidden && navigator.onLine) {
     try {
      const status = await check(item, token, signal);
      if (signal.aborted) return;
      failures = 0;
      if (status === 'succeeded' || status === 'failed' || status === 'superseded') {
       setWork(current => current.filter(entry => entry !== item));
       if (status === 'succeeded') show(`${label} is ready to view.`, 'success', href);
       if (status === 'failed') show(`${label} needs your attention.`, 'error', href);
       return;
      }
     } catch {
      if (signal.aborted) return;
      if (++failures >= 4) {
       setWork(current => current.filter(entry => entry !== item));
       show(`Couldn’t check progress for ${label}. Open it to reconnect.`, 'error', href);
       return;
      }
     }
    }
    timer = setTimeout(poll, 5000 * (1 + failures));
   };
   timer = setTimeout(poll, 5000);
   return () => clearTimeout(timer);
  });
  return () => { controller.abort(); timers.forEach(stop => stop?.()); };
 }, [token, path, show, work]);
 return { track, working: work.map(item => destinations[item.kind].href) };
}
