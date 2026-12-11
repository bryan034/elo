"use client";
import Image from 'next/image';
import { useId, type ReactNode } from 'react';
import type { Comparison } from './comparison';

export function ReadyBanner({ title, action }: { title: string; action: ReactNode }) {
 const titleId = useId();
 return <section className="ws-ready" aria-labelledby={titleId}>
  <Image src="/brand/pip-the-sprout.svg?pose=thumbs-up#thumbs-up" alt="" width={76} height={76} unoptimized/>
  <h2 id={titleId}>{title}</h2>
  {action}
 </section>;
}

export function EvaluationReadyBanner({ comparison }: { comparison: Comparison }) {
 if (comparison.phase !== 'ready' || !comparison.context?.inputs?.cv_id) return null;
 return <ReadyBanner title="Your skills are ready to evaluate"
  action={<button type="button" className="go" onClick={() => void comparison.compare()}>Evaluate skills</button>}/>;
}
