"use client";
import { failedTaskCount, ProcessingCard } from '@/components/ui/processing-card';
import type { ReactNode } from 'react';
import type { CvSummary } from './types';

export function retryCvTasksLabel(cv: CvSummary) {
 const count = failedTaskCount(cv.tasks ?? []);
 return count ? `Retry ${count} failed ${count === 1 ? 'task' : 'tasks'}` : 'Retry processing';
}

export function CvProcessingProgress({cv, destination = 'review', footer}: {
 cv: CvSummary; destination?: 'review' | 'results'; footer?: ReactNode;
}) {
 const title = cv.status === 'failed' ? 'CV processing failed' : destination === 'review' ? 'Preparing your review' : 'Reading your CV';
 const message = cv.status === 'failed'
  ? cv.error?.message ?? 'This CV could not be processed.'
  : destination === 'review'
   ? 'You can leave this page. Your first question will be here when Pip finishes preparing your review.'
   : 'You can leave this page. Your results will be here when Pip finishes reading your CV.';
 return <div className="cv-processing-progress">
  <ProcessingCard title={title} tasks={cv.tasks ?? []} footer={<><p>{message}</p>{footer}</>}/>
 </div>;
}
