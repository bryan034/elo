"use client";
import '@/styles/workspace-pages.css';
import Image from 'next/image';
import { useId, type ReactNode } from 'react';
import type { Comparison } from './comparison';

export function ReadyBanner({ title, action, description, label, pose = 'thumbs-up' }: {
 title: string; action: ReactNode; description?: ReactNode; label?: string; pose?: 'thumbs-up' | 'outdated' | 'thinking';
}) {
 const titleId = useId();
 return <section className="ws-ready" aria-label={label} aria-labelledby={label ? undefined : titleId}>
  <Image src={`/brand/pip-the-sprout.svg?pose=${pose}#${pose}`} alt="" width={76} height={76} unoptimized/>
  <div className="ws-ready-copy"><h2 id={titleId}>{title}</h2>{description && <p>{description}</p>}</div>
  {action}
 </section>;
}

export function EvaluationReadyBanner({ comparison }: { comparison: Comparison }) {
 if (comparison.phase !== 'ready' || !comparison.context?.inputs?.cv_id) return null;
 return <ReadyBanner title="Your skills are ready to evaluate"
  action={<button type="button" className="go" onClick={() => void comparison.compare()}>Evaluate skills</button>}/>;
}
