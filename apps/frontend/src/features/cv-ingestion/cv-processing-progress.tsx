"use client";
import { PipWorking } from '@/components/ui/pip-chat';
import { useCreepingPercent } from '@/components/ui/processing-card';
import type { CvSummary } from './types';
import '@/styles/skills.css';

const nextThreshold: Record<string, number> = {
 queued: 10, source_read: 25, document_parse: 45, model_request: 75,
 extraction_validation: 85, model_repair: 95, publication: 100, ready: 100,
};

export function CvProcessingProgress({cv, destination = 'review'}: {cv: CvSummary; destination?: 'review' | 'results'}) {
 return <PreparationProgress key={`${cv.id}:${cv.operation_id}`} cv={cv} destination={destination}/>;
}

export function useProcessingPercent(cv: CvSummary) {
 const progress = cv.processing_progress;
 const ready = cv.status === 'ready';
 const actual = ready ? 100 : Math.min(progress?.percent ?? 0, 99);
 const ceiling = ready ? 100 : Math.max(actual + 1, nextThreshold[progress?.stage ?? ''] ?? actual + 1);
 const estimated = useCreepingPercent(actual, ceiling, cv.status === 'processing' && !!progress);
 const percent = ready ? 100 : Math.min(99, estimated);
 const active = cv.status === 'queued' || cv.status === 'processing';
 const message = progress?.message ?? 'Reading your experience and skills…';
 const retrying = /^(Hit an error:|Retry \d+ of \d+:)/.test(message);
 return {progress, percent, active, message, retrying};
}

function PreparationProgress({cv, destination}: {cv: CvSummary; destination: 'review' | 'results'}) {
 const {progress, percent, active, message, retrying} = useProcessingPercent(cv);
 return <div className="cv-processing-progress">
  <div className="row between"><span>{destination === 'review' ? 'Preparing your review' : 'Reading your CV'}</span><strong>{progress ? `${percent}%` : 'In progress'}</strong></div>
  <div className={`cv-preparation-track${active ? ' is-active' : ''}${!progress ? ' is-indeterminate' : ''}`}
   role="progressbar" aria-label="CV preparation progress" aria-valuemin={0} aria-valuemax={100}
   aria-valuenow={progress ? percent : undefined} aria-valuetext={progress ? `${percent}% estimated. ${message}` : message} aria-busy={active}>
   <span className="cv-preparation-fill" style={{width: progress ? `${percent}%` : '35%'}}/>
  </div>
  <p role="status" className={active && !retrying ? 'cv-visually-hidden' : undefined}>{message}</p>
  <p className="small">Estimated progress. Processing time varies.</p>
  {active && <div className="skills-run-pip">
   <PipWorking paused={cv.status === 'queued' && retrying}/>
   <p className="skills-run-note">You can leave this page. {cv.status === 'queued' && retrying ? 'Pip will try again automatically.' : destination === 'review'
    ? 'Pip keeps preparing your review, and your first question will be here when it’s done.'
    : 'Pip keeps reading your CV, and your results will be here when it’s done.'}</p>
  </div>}
 </div>;
}
