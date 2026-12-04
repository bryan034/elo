'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PipWorking } from './pip-chat';

type StepState = 'done' | 'now' | 'next';

export function stepPercent(steps: StepState[]) {
 if (!steps.length) return 0;
 const score = steps.reduce((sum, step) => sum + (step === 'done' ? 1 : step === 'now' ? 0.5 : 0), 0);
 return Math.round((score / steps.length) * 100);
}

export function stepProgress(steps: StepState[], next?: StepState[]) {
 return { percent: stepPercent(steps), ceiling: next ? stepPercent(next) : 100 };
}

/** Shows a stage's percent, then adds one percentage point every 1500 ms while running, stopping just below the next stage's threshold. */
export function useCreepingPercent(floor: number, ceiling: number, running = true) {
 const [shown, setShown] = useState(floor);
 const [reducedMotion, setReducedMotion] = useState(false);
 const lastFloor = useRef(floor);
 const cap = Math.max(floor, ceiling - 1);
 useEffect(() => {
  const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (!media) return;
  const update = () => setReducedMotion(media.matches);
  update(); media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
 }, []);
 useEffect(() => {
  const restarted = floor < lastFloor.current;
  lastFloor.current = floor;
  setShown(previous => restarted ? floor : Math.max(previous, floor));
 }, [floor]);
 useEffect(() => {
  if (!running || reducedMotion) return;
  const timer = window.setInterval(() => setShown(previous => Math.min(Math.max(previous, floor) + 1, cap)), 1500);
  return () => window.clearInterval(timer);
 }, [floor, cap, running, reducedMotion]);
 return Math.round(Math.min(Math.max(shown, floor), cap));
}

export function ProcessingCard({ title, progressLabel, percent: floor, ceiling, dark = false, paused = false, footer, children }: {
 title: string; progressLabel: string; percent: number; ceiling: number; dark?: boolean; paused?: boolean; footer: ReactNode; children?: ReactNode;
}) {
 const percent = useCreepingPercent(floor, ceiling, !paused);
 const labelId = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-progress`;
 return <section className={`processing-card${dark ? ' dark' : ''}`} aria-label={title} aria-busy="true">
  <h2>{title}</h2>
  <div className="processing-progress">
   <div className="processing-progress-head"><p id={labelId}>{progressLabel}</p><p className="processing-percent">{percent}%<span> complete</span></p></div>
   <div className="processing-bar" role="progressbar" aria-labelledby={labelId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}% complete`}><i style={{ width: `${percent}%` }} /></div>
  </div>
  {children}
  <PipWorking paused={paused} />
  <div className="processing-footer" role="status">{footer}</div>
 </section>;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
 const widths = [36, 28, 42, 32, 38];
 return <div className="skeleton-rows" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton-row"><span className="sk dot" /><span className="sk" style={{ width: `${widths[index % widths.length]}%` }} /><span className="sk small" /><span className="sk pill" /></div>)}</div>;
}
