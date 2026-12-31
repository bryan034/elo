"use client";
import type { ReactNode } from 'react';
import { ProcessingCard, type ProgressTask } from '@/components/ui/processing-card';
import { UnretrievedDialog, useUnretrievedNotice } from '@/components/ui/unretrieved-dialog';
import { friendlyOperationError } from '@/lib/errors';
import type { Comparison } from './comparison';

const starting = (label: string, detail?: string): ProgressTask[] => [{ id: 'starting', label, status: 'running', detail }];

export function EvaluationProcessing({ comparison, title, footer, dark }: { comparison: Pick<Comparison, 'current'> & Partial<Pick<Comparison, 'awaitingRevision' | 'startedHere'>>; title: string; footer: ReactNode; dark?: boolean }) {
 const current = comparison.current;
 const active = current?.operation?.status === 'pending' || current?.operation?.status === 'running';
 const saved = comparison.awaitingRevision || (comparison.startedHere && !active) ? null : current?.tasks ?? current?.operation?.tasks;
 const tasks = saved?.length ? saved
  : starting('Gather your evidence', current?.blocked_by === 'research_pending' ? 'Waiting for your Career Goal research' : undefined);
 return <ProcessingCard dark={dark} title={title} tasks={tasks} estimateMinutes={4} footer={footer}/>;
}

export function evaluationHandoffFailed({ phase, current }: Pick<Comparison, 'phase' | 'current'>) {
 return phase === 'error' || (phase === 'blocked' && (current?.blocked_by === 'retry_required' ||
  current?.blocked_by === 'model_unavailable' || current?.blocked_by === 'model_quota' || current?.blocked_by === 'sources_unavailable'));
}

export function evaluationHandoffPending(comparison: Pick<Comparison, 'phase' | 'current'>) {
 return (comparison.phase === 'updating' && !comparison.current?.skill_refreshing) ||
  (comparison.current?.operation?.status === 'failed' && evaluationHandoffFailed(comparison));
}

function handoffMessage({ phase, current, error }: Pick<Comparison, 'phase' | 'current' | 'error'>) {
 if (phase === 'error') return error;
 if (current?.blocked_by === 'retry_required') return friendlyOperationError(current.operation?.error,
  'Pip couldn’t compare any of your skills with your goal.');
 return 'Your skills check isn’t available right now. Check again when the service is back.';
}

export function EvaluationHandoff({ comparison, title, footer, dark }: { comparison: Comparison; title: string; footer: ReactNode; dark?: boolean }) {
 const { phase } = comparison;
 if (phase === 'error' || phase === 'blocked') {
  if (phase === 'blocked' && comparison.current?.blocked_by === 'model_quota') {
   return <section className="card pad">
    <h2>Evaluation paused</h2>
    <p role="status">Pip is waiting for capacity. You can leave this page and check again later.</p>
    <button type="button" className="btn ghost sm" aria-busy={comparison.checking} disabled={comparison.checking} onClick={comparison.retry}>Check availability</button>
   </section>;
  }
  const nothingCompared = phase === 'blocked' && comparison.current?.blocked_by === 'retry_required';
  return <ProcessingCard dark={dark} title={title} tasks={[{ id: 'evaluation', label: 'Compare your skills with your goal', status: 'failed' }]}
   retry={nothingCompared ? { onRetry: () => void comparison.compare(), disabled: comparison.busy, label: 'Retry evaluation' } : undefined}>
   <p role="alert">{handoffMessage(comparison)}</p>
   {!nothingCompared && <button type="button" className="btn ghost sm" onClick={comparison.retry}>Reload evaluation</button>}
  </ProcessingCard>;
 }
 return <EvaluationProcessing comparison={comparison} title={title} footer={footer} dark={dark}/>;
}

export function EvaluationLeftOutNotice({ comparison }: { comparison: Pick<Comparison, 'phase' | 'result'> }) {
 const result = comparison.phase === 'current' ? comparison.result : null;
 const sections = result?.unretrieved ?? [];
 const { open, dismiss } = useUnretrievedNotice(result ? `evaluation:${result.id}` : null, sections);
 return open ? <UnretrievedDialog event="your skills evaluation" sections={sections} onClose={dismiss} title="Pip was unable to score these skills!"
  description="Not enough information was given in your CV for Pip to evaluate these skills! Review them yourself for Pip to assess and provide a score!"/> : null;
}
