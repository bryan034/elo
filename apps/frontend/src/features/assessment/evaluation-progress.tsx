"use client";
import type { ReactNode } from 'react';
import { failedTaskCount, ProcessingCard, type ProgressTask } from '@/components/ui/processing-card';
import type { EvaluationOperation } from '@/lib/api/assessment';
import type { Comparison } from './comparison';

const checking: ProgressTask[] = [{ id: 'checking', label: 'Checking your skills evaluation', status: 'running' }];

export function evaluationRetryLabel(operation: EvaluationOperation | null | undefined) {
 const count = operation?.status === 'failed' && operation.error?.code !== 'inputs_changed' ? failedTaskCount(operation.tasks ?? []) : 0;
 return count ? `Retry ${count} failed ${count === 1 ? 'task' : 'tasks'}` : null;
}

export function EvaluationProcessing({ comparison, title, footer }: { comparison: Pick<Comparison, 'phase' | 'current'>; title: string; footer: ReactNode }) {
 const current = comparison.current;
 const tasks = current?.tasks ?? current?.operation?.tasks ?? (comparison.phase === 'loading' ? checking : []);
 return <ProcessingCard title={title} tasks={tasks} footer={footer}/>;
}
