"use client";
import { hasFailedTask, ProcessingCard, type ProcessingRetry } from '@/components/ui/processing-card';
import type { ReactNode } from 'react';
import type { CvSummary } from './types';

export function CvProcessingProgress({cv, destination = 'review', footer, retry}: {
 cv: CvSummary; destination?: 'review' | 'results' | 'skills-profile'; footer?: ReactNode; retry?: ProcessingRetry;
}) {
 const failed = cv.status === 'failed';
 const title = failed ? 'CV processing failed' : destination === 'review' ? 'Preparing your review' : 'Reading your CV';
 const next: Record<'review' | 'results', string> = {
  review: 'Your first question will be here when Pip finishes preparing your review.',
  results: 'Your results will be here when Pip finishes reading your CV.',
 };
 const message = failed ? cv.error?.message ?? 'This CV could not be processed.' : destination === 'skills-profile' ? null : `You can leave this page. ${next[destination]}`;
 const saved = cv.tasks ?? [];
 const tasks = failed && !hasFailedTask(saved) ? [...saved, {id: 'process', label: 'Process your CV', status: 'failed' as const}] : saved;
 return <div className="cv-processing-progress">
  <ProcessingCard dark={!failed} title={title} tasks={tasks} estimateMinutes={2} retry={retry} footer={message || footer ? <>{message && <p>{message}</p>}{footer}</> : undefined}/>
 </div>;
}
