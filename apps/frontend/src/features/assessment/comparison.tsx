"use client";
import { useEffect, useRef, useState } from 'react';
import { useTrackActivity } from '@/components/layout/workspace-activity';
import { errorText } from '@/lib/errors';
import type { Evaluation } from '@/features/roadmap/types';
import { assessmentApi, refreshGoalRequirements, skillMatches, skillOutcomes, type CurrentEvaluation, type EvaluationOperation, type EvaluationStatus, type SkillLevel } from '@/lib/api/assessment';

type Command = { expected_version: number; mutation_id: string; allow_partial: boolean };
type Current = CurrentEvaluation;
export type InputRevisions = { cv_id: string | null; goal_id: string; goal_version: number; goal_selection_version?: number };
type Context = { evaluation?: EvaluationStatus; ready: boolean; model_available: boolean; research_coverage?: string; goal?: { role: string; target_type?: string }; cv?: { name: string }; inputs?: InputRevisions; input_hash?: string; legacy_input_hash?: string | null; planning_hash?: string | null; issues?: Current['issues']; cv_reviewed?: boolean | null; research_pending?: boolean | null; skill_levels?: SkillLevel[] | null };
type Snapshot = { current: Current | null; context: Context | null; saved_at: string | null };
export type ComparisonPhase = 'loading' | 'ready' | 'updating' | 'current' | 'blocked' | 'error' | 'empty';

const running = (operation: EvaluationOperation | null | undefined) => !!operation && ['pending', 'running'].includes(operation.status);

export function comparisonPhase(value: Current, source: Context): Exclude<ComparisonPhase, 'loading' | 'error'> {
 if (value.updating || running(value.operation)) return 'updating';
 const hash = value.result?.input_hash;
 if (value.result && !value.stale && !!hash && (hash === source.input_hash || hash === source.legacy_input_hash)) return 'current';
 if (!source.ready) return value.result ? 'blocked' : 'empty';
 if (value.blocked_by) return 'blocked';
 return source.cv_reviewed === false || source.research_pending || !source.model_available || value.skill_refreshing ||
  !!value.operation?.retry_after ? 'blocked' : 'ready';
}

export const COMPARISON_REFRESH = 'elo:comparison-refresh';
export function announceInputsChanged() { if (typeof window !== 'undefined') window.dispatchEvent(new Event(COMPARISON_REFRESH)); }
export function useComparison(token: string | undefined, revision?: string, { liveOnly = false } = {}) {
 const [current, setCurrent] = useState<Current | null>(null), [context, setContext] = useState<Context | null>(null);
 const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined), [loadedRevision, setLoadedRevision] = useState<string | undefined>(undefined);
 const [error, setError] = useState(''), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
 const [submitting, setSubmitting] = useState(false);
 const owner = useRef(token);
 const shownFor = useRef<string | undefined>(undefined);
 const sourceRevision = useRef(revision);
 const [checking, setChecking] = useState(false);
 const [reload, setReload] = useState(0);
 const command = useRef<Command | null>(null), sending = useRef(false);
 const submittedId = useRef<string | null>(null);
 const lifetime = useRef(new AbortController());
 useEffect(() => {
  const previous = sourceRevision.current; sourceRevision.current = revision;
  if (previous !== undefined && previous !== revision) { lifetime.current.abort(); command.current = null; setReload(value => value + 1); }
 }, [revision]);
 useEffect(() => {
  const abort = new AbortController(); lifetime.current = abort; sending.current = false;
  if (owner.current !== token) { owner.current = token; shownFor.current = undefined; command.current = null; submittedId.current = null; setCurrent(null); setContext(null); setLoadedFor(undefined); }
  setError(''); setBusy(false); setSubmitting(false);
  if (!token) return () => abort.abort();
  let timer: ReturnType<typeof setTimeout>; let sequence = 0, live = false;
  async function preview() {
   try {
    const saved = await assessmentApi<Snapshot>('/snapshot', token!, undefined, abort.signal);
    if (abort.signal.aborted || live || !saved?.current || !saved.context || !Number.isInteger(saved.current.version)) return;
    setCurrent({...saved.current, evaluation: saved.context.evaluation ?? saved.current.evaluation}); setContext(saved.context);
    setLoadedFor(token); setLoadedRevision(sourceRevision.current);
   } catch {}
  }
  async function load() {
   const order = ++sequence;
   try {
    const [value, source] = await Promise.all([
     assessmentApi<Current>('/current', token!, undefined, abort.signal),
     assessmentApi<Context>('/context', token!, undefined, abort.signal),
    ]);
    if (!Number.isInteger(value.version) || typeof value.stale !== 'boolean') throw new Error('Your comparison could not be read. Try again.');
    if (abort.signal.aborted || order !== sequence) return;
    if (value.operation?.status === 'failed') {
     const operation = await assessmentApi<{operation: EvaluationOperation | null; retry_request: Command | null}>('/operation', token!, undefined, abort.signal);
     if (abort.signal.aborted || order !== sequence) return;
     command.current = operation.operation?.id === value.operation.id && value.operation.error?.code !== 'inputs_changed' ? operation.retry_request : null;
    }
    const next = {...value, evaluation: source.evaluation ?? value.evaluation};
    live = true; shownFor.current = token;
    setCurrent(next); setContext(source); setLoadedFor(token); setLoadedRevision(sourceRevision.current); setError('');
    const phase = comparisonPhase(next, source);
    if (phase === 'updating') timer = setTimeout(load, 2000);
    else if (source.research_pending) timer = setTimeout(load, 10000);
    else if (value.operation?.retry_after) timer = setTimeout(load, Math.min(value.operation.retry_after, 60) * 1000);
   } catch (cause) { if (!abort.signal.aborted && order === sequence) setError(errorText(cause, 'Your comparison could not be loaded. Try again.')); }
   finally { if (!abort.signal.aborted && order === sequence) setChecking(false); }
  }
  if (!liveOnly && shownFor.current !== token) void preview();
  void load();
  const refresh = () => { clearTimeout(timer); void load(); };
  window.addEventListener('focus', refresh); window.addEventListener(COMPARISON_REFRESH, refresh);
  return () => { abort.abort(); clearTimeout(timer); window.removeEventListener('focus', refresh); window.removeEventListener(COMPARISON_REFRESH, refresh); };
 }, [token, attempt, reload, liveOnly]);
 async function compare() {
  if (!token || !current || shownFor.current !== token || sending.current || running(current.operation)) return;
  const signal = lifetime.current.signal;
  sending.current = true; setBusy(true); setSubmitting(true); setError('');
  command.current ??= { expected_version: current.version, mutation_id: crypto.randomUUID(), allow_partial: true };
  try {
   const {version, operation} = await assessmentApi<{version: number; operation: EvaluationOperation | null}>('', token, command.current, signal);
   if (!signal.aborted) {
    command.current = null;
    submittedId.current = operation?.id ?? null;
    if (operation) setCurrent({...current, version, operation, tasks: operation.tasks, updating: running(operation)});
    setAttempt(value => value + 1);
    announceInputsChanged();
   }
  } catch (cause) { if (!signal.aborted) {
   if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) { command.current = null; setAttempt(value => value + 1); }
   else setError(errorText(cause, 'We couldn’t start comparing your skills. Try again.'));
  } }
  finally { if (!signal.aborted) { sending.current = false; setBusy(false); setSubmitting(false); } }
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
 useTrackActivity('evaluation', !mine || !current ? undefined : running(current.operation) ? current.operation?.id : null);
 const awaitingRevision = revision !== undefined && loadedRevision !== undefined && loadedRevision !== revision;
 const localPhase = current && context ? comparisonPhase(current, context) : 'loading';
 const startedHere = Boolean(mine && (submitting || (submittedId.current && current?.operation?.id === submittedId.current)));
 const phase: ComparisonPhase = error ? 'error' : !mine || awaitingRevision ? 'loading' : submitting ? 'updating' :
  (localPhase === 'ready' && shownFor.current !== token) ? 'loading' : localPhase;
 const changed = new Set(current?.evaluation?.goal_changes?.map(change => change.ref));
 const withoutChanged = (saved: Evaluation | null) => saved && changed.size ? {...saved, job_skill_gaps: saved.job_skill_gaps.filter(skill => !changed.has(skill.ref))} : saved;
 const result = withoutChanged(phase === 'current' ? current!.result : null);
 const lastResult = withoutChanged(mine ? current?.result ?? null : null);
 const levelsShown = phase === 'current' || ((phase === 'ready' || phase === 'blocked' || phase === 'empty') && context?.evaluation?.freshness !== 'current');
 const shownContext = mine && context ? (levelsShown ? context : {...context, skill_levels: null}) : null;
 return { phase, current: mine ? current : null, context: shownContext, result, matches: result ? skillMatches(result) : null, outcomes: result ? skillOutcomes(result) : null,
  saved: { result: lastResult, skill_levels: mine ? context?.skill_levels ?? null : null }, awaitingRevision: mine && awaitingRevision,
  error, busy, checking, startedHere, compare, refreshRequirements, retry: () => { setChecking(true); setAttempt(value => value + 1); } };
}
export type Comparison = ReturnType<typeof useComparison>;

type Scoped = Pick<Comparison, 'phase' | 'current' | 'startedHere'>;
const GOAL_REASONS = ['goal_changed', 'research_changed'], SKILLS_REASONS = ['cv_changed', 'evidence_changed'];
function scopedPending(comparison: Scoped, drivers: string[]) {
 if (comparison.phase !== 'updating' || comparison.current?.skill_refreshing) return false;
 if (comparison.startedHere || !comparison.current?.result) return true;
 return (comparison.current.evaluation?.reasons ?? []).some(reason => drivers.includes(reason));
}
export const readyToEvaluate = (comparison: Pick<Comparison, 'phase' | 'context'>) => comparison.phase === 'ready' && Boolean(comparison.context?.inputs?.cv_id);
export const goalEvaluationPending = (comparison: Scoped) => scopedPending(comparison, GOAL_REASONS);
export const skillsEvaluationPending = (comparison: Scoped) => scopedPending(comparison, SKILLS_REASONS);

export function withSavedEvaluation(comparison: Comparison): Comparison {
 if (comparison.phase !== 'updating') return comparison;
 const result = comparison.saved.result;
 return {...comparison, result, matches: result ? skillMatches(result) : null, outcomes: result ? skillOutcomes(result) : null,
  context: comparison.context && {...comparison.context, skill_levels: comparison.context.skill_levels ?? comparison.saved.skill_levels}};
}
