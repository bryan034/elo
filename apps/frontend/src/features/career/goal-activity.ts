"use client";
import { useEffect, useState } from 'react';
import { careerApi, CareerApiError, type CareerWorkspace, type DiscoverySession, type WorkspaceProgress } from '@/lib/api/career';
import type { CareerOperation } from '@/lib/api/career-operation';
import { researchUnderway } from './discovery-research-progress';
import { PENDING_EXTRACTION, forgetExtraction } from './pending-extraction';

export type GoalActivity = 'working' | 'done' | null;
type Result = 'working' | 'idle' | 'failed';

const POLL_MS = 5000;
const storageKey = (owner: string) => `elo-goal-activity:${owner}`;
const WORKING_PHASES: CareerWorkspace['phase'][] = ['research_pending', 'researching', 'waiting_quota'];
const rejected = new Set<string>();

function read(owner: string): GoalActivity {
 try {
  const value = window.localStorage.getItem(storageKey(owner));
  return value === 'working' || value === 'done' ? value : null;
 } catch { return null; }
}
function write(owner: string, value: GoalActivity) {
 try {
  if (value) window.localStorage.setItem(storageKey(owner), value);
  else window.localStorage.removeItem(storageKey(owner));
 } catch {}
}

function pending(owner: string): { body: string; key: string } | null {
 try {
  const value = JSON.parse(window.sessionStorage.getItem(PENDING_EXTRACTION) || 'null');
  return value?.owner === owner && typeof value.body === 'string' && typeof value.key === 'string' && !rejected.has(value.key) ? value : null;
 } catch { return null; }
}

// Replays an extraction the user walked away from, using its idempotency key, until it succeeds or fails.
async function extraction(owner: string, token: string, pathname: string, signal: AbortSignal): Promise<Result> {
 const job = pending(owner);
 if (!job) return 'idle';
 if (pathname === '/career-goal/job-description') return 'working';
 try {
  const value = await careerApi<CareerWorkspace | CareerOperation>('/workspace/jd', token, { signal, method: 'POST', headers: { 'Idempotency-Key': job.key, Prefer: 'respond-async' }, body: job.body });
  if ('operation_id' in value && value.status !== 'succeeded') return 'working';
  forgetExtraction();
  return 'idle';
 } catch (cause) {
  if (!(cause instanceof CareerApiError) || !cause.tasks?.length) throw cause;
  rejected.add(job.key);
  return 'failed';
 }
}

async function check(owner: string, token: string, pathname: string, signal: AbortSignal): Promise<Result> {
 const extracting = await extraction(owner, token, pathname, signal);
 if (extracting !== 'idle') return extracting;
 const results = await Promise.allSettled([
  careerApi<WorkspaceProgress>('/workspace/progress', token, { signal }).then((value): Result =>
   WORKING_PHASES.includes(value.phase) ? 'working' : value.phase === 'research_failed' ? 'failed' : 'idle'),
  careerApi<{ session?: DiscoverySession | null }>('/discoveries/current', token, { signal }).then(({ session }): Result =>
   session && researchUnderway(session) ? 'working' : session?.status === 'failed' ? 'failed' : 'idle'),
 ]);
 const values = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
 if (values.includes('working')) return 'working';
 const error = results.find(result => result.status === 'rejected');
 if (error) throw error.reason;
 return values.includes('failed') ? 'failed' : 'idle';
}

/** Whether Pip is still working on the Career Goal, or finished while the user was elsewhere. */
export function useGoalActivity(owner: string | undefined, token: string | null | undefined, pathname: string): GoalActivity {
 const [activity, setActivity] = useState<GoalActivity>(null);
 useEffect(() => {
  if (!owner || !token) { setActivity(null); return; }
  const viewing = pathname === '/career-goal' || pathname.startsWith('/career-goal/');
  const show = (value: GoalActivity) => { write(owner, value); setActivity(value); };
  const stored = read(owner);
  show(viewing && stored === 'done' ? null : stored);
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  async function poll() {
   let result: Result | undefined;
   try { result = await check(owner!, token!, pathname, abort.signal); } catch {}
   if (abort.signal.aborted) return;
   const previous = read(owner!);
   if (result === 'working') show('working');
   else if (result === 'failed') show(null);
   else if (result === 'idle') show(viewing ? null : previous ? 'done' : null);
   if (viewing || result === 'working' || !result && previous === 'working') timer = setTimeout(() => void poll(), POLL_MS);
  }
  void poll();
  return () => { abort.abort(); clearTimeout(timer); };
 }, [owner, token, pathname]);
 return activity;
}
