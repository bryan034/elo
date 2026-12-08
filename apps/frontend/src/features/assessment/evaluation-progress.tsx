"use client";
import type { ReactNode } from 'react';
import { failedTaskCount, ProcessingCard, type ProgressTask } from '@/components/ui/processing-card';
import type { EvaluationOperation } from '@/lib/api/assessment';
import { friendlyOperationError } from '@/lib/errors';
import type { Comparison } from './comparison';

const starting = (label: string, detail?: string): ProgressTask[] => [{ id: 'starting', label, status: 'running', detail }];

export function evaluationRetryLabel(operation: EvaluationOperation | null | undefined) {
 const count = operation?.status === 'failed' && operation.error?.code !== 'inputs_changed' ? failedTaskCount(operation.tasks ?? []) : 0;
 return count ? `Retry ${count} failed ${count === 1 ? 'task' : 'tasks'}` : null;
}

export function EvaluationProcessing({ comparison, title, footer, dark }: { comparison: Pick<Comparison, 'current'> & Partial<Pick<Comparison, 'awaitingRevision'>>; title: string; footer: ReactNode; dark?: boolean }) {
 const current = comparison.current;
 const saved = comparison.awaitingRevision ? null : current?.tasks ?? current?.operation?.tasks;
 const tasks = saved?.length ? saved
  : starting('Gather your evidence', current?.blocked_by === 'research_pending' ? 'Waiting for your Career Goal research' : undefined);
 return <ProcessingCard dark={dark} title={title} tasks={tasks} estimateMinutes={3} footer={footer}/>;
}

export function evaluationHandoffFailed({ phase, current }: Pick<Comparison, 'phase' | 'current'>) {
 return phase === 'error' || (phase === 'blocked' && (current?.blocked_by === 'retry_required' ||
  current?.blocked_by === 'model_unavailable' || current?.blocked_by === 'model_quota' || current?.blocked_by === 'sources_unavailable'));
}

export function evaluationHandoffPending(comparison: Pick<Comparison, 'phase' | 'current'>) {
 return comparison.phase === 'loading' || (comparison.phase === 'updating' && !comparison.current?.skill_refreshing) ||
  evaluationHandoffFailed(comparison);
}

export function EvaluationHandoff({ comparison, title, footer, dark }: { comparison: Comparison; title: string; footer: ReactNode; dark?: boolean }) {
 const { phase, current } = comparison;
 if (phase === 'error' || phase === 'blocked') {
  const canRetryRun = current?.blocked_by === 'retry_required' || current?.blocked_by === 'model_quota';
  const error = canRetryRun
   ? friendlyOperationError(current?.operation?.error, 'Pip couldn’t finish evaluating your skills.')
   : 'Your skills evaluation is temporarily unavailable.';
  return <ProcessingCard dark={dark} title={title} tasks={[{id: 'evaluation', label: 'Compare your skills with your goal', status: 'failed'}]}
   footer={<button type="button" className="btn sm processing-action" disabled={comparison.busy || (canRetryRun && !!current?.operation?.retry_after)}
    onClick={phase === 'blocked' && canRetryRun ? () => void comparison.compare() : comparison.retry}>{phase === 'blocked' && canRetryRun ? 'Retry evaluation' : 'Check evaluation'}</button>}>
   <p role="alert">{phase === 'error' ? comparison.error : error}</p>
  </ProcessingCard>;
 }
 return <EvaluationProcessing comparison={comparison} title={title} footer={footer} dark={dark}/>;
}
