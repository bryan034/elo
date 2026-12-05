"use client";
import { useEffect, useRef, useState } from 'react';
import type { Operation } from '@/features/roadmap/types';
import { errorText } from '@/lib/errors';
import { assessmentApi, refreshGoalRequirements, skillMatches, skillOutcomes, type CurrentEvaluation, type EvaluationStatus, type SkillLevel } from '@/lib/api/assessment';

type Command = { expected_version: number; mutation_id: string; allow_partial: boolean };
type Current = CurrentEvaluation;
export type InputRevisions = { cv_id: string | null; goal_id: string; goal_version: number; goal_selection_version?: number };
type Context = { evaluation?: EvaluationStatus; ready: boolean; model_available: boolean; research_coverage?: string; goal?: { role: string; target_type?: string }; cv?: { name: string }; inputs?: InputRevisions; input_hash?: string; legacy_input_hash?: string | null; planning_hash?: string | null; issues?: Current['issues']; cv_reviewed?: boolean | null; research_pending?: boolean | null; skill_levels?: SkillLevel[] | null };
export type ComparisonPhase = 'loading' | 'updating' | 'current' | 'blocked' | 'error' | 'empty';

const running = (operation: Operation | null | undefined) => !!operation && ['pending', 'running'].includes(operation.status);

/** A saved result is current only when it was computed from today's exact inputs; otherwise the server runs a new one unless a setup step or failure blocks it. */
export function comparisonPhase(value: Current, source: Context): Exclude<ComparisonPhase, 'loading' | 'error'> {
 if (value.updating || running(value.operation)) return 'updating';
 const hash = value.result?.input_hash;
 if (value.result && !value.stale && !!hash && (hash === source.input_hash || hash === source.legacy_input_hash)) return 'current';
 if (!source.ready) return value.result ? 'blocked' : 'empty';
 if (value.blocked_by && value.blocked_by !== 'research_pending') return 'blocked';
 const failed = value.operation?.status === 'failed' && value.operation.error?.code !== 'inputs_changed';
 return source.cv_reviewed === false || !source.model_available || failed || !!value.operation?.retry_after ? 'blocked' : 'updating';
}

export const COMPARISON_REFRESH = 'elo:comparison-refresh';
export function announceInputsChanged() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(COMPARISON_REFRESH)); }
export function useComparison(token: string | undefined, revision?: string) {
 const [current, setCurrent] = useState<Current | null>(null), [context, setContext] = useState<Context | null>(null);
 const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined), [loadedRevision, setLoadedRevision] = useState<string | undefined>(undefined);
 const [error, setError] = useState(''), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
 const owner = useRef(token);
 const sourceRevision = useRef(revision);
 const command = useRef<Command | null>(null), sending = useRef(false);
 const lifetime = useRef(new AbortController());
 useEffect(() => {
  const abort = new AbortController(); lifetime.current = abort; sending.current = false;
  if (owner.current !== token) { owner.current = token; command.current = null; setCurrent(null); setContext(null); setLoadedFor(undefined); }
  if (sourceRevision.current !== revision) { sourceRevision.current = revision; command.current = null; }
  setError(''); setBusy(false);
  if (!token) return () => abort.abort();
  let timer: ReturnType<typeof setTimeout>; let sequence = 0;
  async function load() {
   const order = ++sequence;
   try {
    const value = await assessmentApi<Current>('/current', token!, undefined, abort.signal);
    if (!Number.isInteger(value.version) || typeof value.stale !== 'boolean') throw new Error('Your comparison could not be read. Try again.');
    const source = await assessmentApi<Context>('/context', token!, undefined, abort.signal);
    if (abort.signal.aborted || order !== sequence) return;
    if (value.operation?.status === 'failed') {
     const operation = await assessmentApi<{retry_request: Command | null}>('/operation', token!, undefined, abort.signal);
     if (abort.signal.aborted || order !== sequence) return;
     command.current = value.operation.error?.code === 'inputs_changed' ? null : operation.retry_request;
    }
    const next = {...value, evaluation: source.evaluation ?? value.evaluation};
    setCurrent(next); setContext(source); setLoadedFor(token); setLoadedRevision(revision); setError('');
    const phase = comparisonPhase(next, source);
    if (phase === 'updating') timer = setTimeout(load, source.research_pending && !running(value.operation) ? 10000 : 2000);
    else if (value.operation?.retry_after) timer = setTimeout(load, Math.min(value.operation.retry_after, 60) * 1000);
   } catch (cause) { if (!abort.signal.aborted && order === sequence) setError(errorText(cause, 'Your comparison could not be loaded. Try again.')); }
  }
  void load();
  const refresh = () => { clearTimeout(timer); void load(); };
  window.addEventListener('focus', refresh); window.addEventListener(COMPARISON_REFRESH, refresh);
  return () => { abort.abort(); clearTimeout(timer); window.removeEventListener('focus', refresh); window.removeEventListener(COMPARISON_REFRESH, refresh); };
 }, [token, attempt, revision]);
 async function compare() {
  if (!token || !current || sending.current) return;
  const signal = lifetime.current.signal;
  sending.current = true; setBusy(true); setError('');
  command.current ??= { expected_version: current.version, mutation_id: crypto.randomUUID(), allow_partial: true };
  try {
   await assessmentApi('', token, command.current, signal);
   if (!signal.aborted) { command.current = null; setAttempt(value => value + 1); announceInputsChanged(); }
  } catch (cause) { if (!signal.aborted) {
   if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) { command.current = null; setAttempt(value => value + 1); }
   else setError(errorText(cause, 'Could not start the comparison. Retry to recover the same request.'));
  } }
  finally { if (!signal.aborted) { sending.current = false; setBusy(false); } }
 }
 async function refreshRequirements() {
  if (!token || !current || sending.current) return;
  const signal = lifetime.current.signal;
  sending.current = true; setBusy(true); setError('');
  try {
   await refreshGoalRequirements(token, current.version, signal);
   if (!signal.aborted) announceInputsChanged();
  } catch (cause) {
   if (!signal.aborted) setError(errorText(cause, 'Could not update the changed goal skills. Try again.'));
  } finally {
   if (!signal.aborted) { sending.current = false; setBusy(false); }
  }
 }
 const mine = !!token && owner.current === token && loadedFor === token;
 const phase: ComparisonPhase = error ? 'error' : !mine || !current || !context ? 'loading' : revision !== undefined && loadedRevision !== undefined && loadedRevision !== revision ? 'updating' : comparisonPhase(current, context);
 const saved = phase === 'current' ? current!.result : null;
 const changed = new Set(current?.evaluation?.goal_changes?.map(change => change.ref));
 const result = saved && changed.size ? {...saved, job_skill_gaps: saved.job_skill_gaps.filter(skill => !changed.has(skill.ref))} : saved;
 const levelsShown = phase === 'current' || ((phase === 'blocked' || phase === 'empty') && context?.evaluation?.freshness !== 'current');
 const shownContext = mine && context ? (levelsShown ? context : {...context, skill_levels: null}) : null;
 return { phase, current: mine ? current : null, context: shownContext, result, matches: result ? skillMatches(result) : null, outcomes: result ? skillOutcomes(result) : null,
  waitingForResearch: phase === 'updating' && !!context?.research_pending && !running(current?.operation),
  error, busy, compare, refreshRequirements, retry: () => setAttempt(value => value + 1) };
}
export const evaluationPending = (comparison: Pick<Comparison, 'phase'>) => comparison.phase === 'loading' || comparison.phase === 'updating';
export type Comparison = ReturnType<typeof useComparison>;
