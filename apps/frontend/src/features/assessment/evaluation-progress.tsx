"use client";
import type { ReactNode } from 'react';
import { ProcessingCard } from '@/components/ui/processing-card';
import type { Comparison } from './comparison';

const evaluationStages = {
 assessed: { label: 'Comparing your evidence with your goal', start: 15, step: 2, end: 50, ceiling: 55 },
 skills: { label: 'Scoring your skills', start: 55, step: 5, end: 75, ceiling: 80 },
 links: { label: 'Linking your skills to your goal', start: 80, step: 2, end: 88, ceiling: 90 },
};

export function evaluationProgress(stage?: string | null) {
 const [, kind, count] = /^(assessed|skills|links)_(\d+)$/.exec(stage ?? '') ?? [];
 const known = evaluationStages[kind as keyof typeof evaluationStages];
 if (!known) return { label: 'Getting your evidence ready', percent: 5, ceiling: 15 };
 return { label: known.label, percent: Math.min(known.start + known.step * Number(count), known.end), ceiling: known.ceiling };
}

export function EvaluationProcessing({ comparison, title, footer }: { comparison: Pick<Comparison, 'phase' | 'current' | 'waitingForResearch'>; title: string; footer: ReactNode }) {
 const operation = comparison.current?.operation;
 const progress = evaluationProgress(operation && ['pending', 'running'].includes(operation.status) ? operation.stage : null);
 const label = comparison.phase === 'loading' ? 'Checking your skills evaluation' : comparison.waitingForResearch ? 'Waiting for your Career Goal research' : progress.label;
 return <ProcessingCard title={title} progressLabel={label} percent={progress.percent} ceiling={progress.ceiling} footer={footer}/>;
}
