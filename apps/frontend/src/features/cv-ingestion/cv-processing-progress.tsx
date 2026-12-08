"use client";
import { failedTaskCount, ProcessingCard } from '@/components/ui/processing-card';
import type { ReactNode } from 'react';
import type { CvSummary } from './types';

export function retryCvTasksLabel(cv: CvSummary) {
 const count = failedTaskCount(cv.tasks ?? []);
 return count ? `Retry ${count} failed ${count === 1 ? 'task' : 'tasks'}` : 'Retry processing';
}

export function CvProcessingProgress({cv, destination = 'review', footer}: {
 cv: CvSummary; destination?: 'review' | 'results' | 'skills-profile'; footer?: ReactNode;
}) {
 const failed = cv.status === 'failed';
 const title = failed ? 'CV processing failed' : destination === 'review' ? 'Preparing your review' : 'Reading your CV';
 const next: Record<'review' | 'results', string> = {
  review: 'Your first question will be here when Pip finishes preparing your review.',
  results: 'Your results will be here when Pip finishes reading your CV.',
 };
 const message = failed ? cv.error?.message ?? 'This CV could not be processed.' : destination === 'skills-profile' ? null : `You can leave this page. ${next[destination]}`;
 return <div className="cv-processing-progress">
  <ProcessingCard dark={!failed} title={title} tasks={cv.tasks ?? []} estimateMinutes={2} footer={message || footer ? <>{message && <p>{message}</p>}{footer}</> : undefined}/>
 </div>;
}
