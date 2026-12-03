import type { ReactNode } from 'react';
import { PipWorking } from './pip-chat';

type StepState = 'done' | 'now' | 'next';

export function stepPercent(steps: StepState[]) {
 if (!steps.length) return 0;
 const score = steps.reduce((sum, step) => sum + (step === 'done' ? 1 : step === 'now' ? 0.5 : 0), 0);
 return Math.round((score / steps.length) * 100);
}

export function ProcessingCard({ title, progressLabel, percent, dark = false, paused = false, footer }: {
 title: string; progressLabel: string; percent: number; dark?: boolean; paused?: boolean; footer: ReactNode;
}) {
 const labelId = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-progress`;
 return <section className={`processing-card${dark ? ' dark' : ''}`} aria-label={title} aria-busy="true">
  <h2>{title}</h2>
  <div className="processing-progress">
   <div className="processing-progress-head"><p id={labelId}>{progressLabel}</p><p className="processing-percent">{percent}%<span> complete</span></p></div>
   <div className="processing-bar" role="progressbar" aria-labelledby={labelId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}% complete`}><i style={{ width: `${percent}%` }} /></div>
  </div>
  <PipWorking paused={paused} />
  <div className="processing-footer" role="status">{footer}</div>
 </section>;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
 const widths = [36, 28, 42, 32, 38];
 return <div className="skeleton-rows" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton-row"><span className="sk dot" /><span className="sk" style={{ width: `${widths[index % widths.length]}%` }} /><span className="sk small" /><span className="sk pill" /></div>)}</div>;
}
