"use client";
import type { ReactNode } from 'react';
import { failedTaskCount, ProcessingCard, type ProgressTask } from '@/components/ui/processing-card';
import type { EvaluationOperation } from '@/lib/api/assessment';
import type { Comparison } from './comparison';

const starting = (label: string, detail?: string): ProgressTask[] => [{ id: 'starting', label, status: 'running', detail }];

export function evaluationRetryLabel(operation: EvaluationOperation | null | undefined) {
 const count = operation?.status === 'failed' && operation.error?.code !== 'inputs_changed' ? failedTaskCount(operation.tasks ?? []) : 0;
 return count ? `Retry ${count} failed ${count === 1 ? 'task' : 'tasks'}` : null;
}

export function EvaluationProcessing({ comparison, title, footer, dark }: { comparison: Pick<Comparison, 'current'>; title: string; footer: ReactNode; dark?: boolean }) {
 const current = comparison.current;
 const saved = current?.tasks ?? current?.operation?.tasks;
 const tasks = saved?.length ? saved
  : starting('Gather your evidence', current?.blocked_by === 'research_pending' ? 'Waiting for your Career Goal research' : undefined);
 return <ProcessingCard dark={dark} title={title} tasks={tasks} footer={footer}/>;
}
