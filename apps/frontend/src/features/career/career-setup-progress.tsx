import type { ReactNode } from 'react';
import { failedTaskCount, ProcessingCard, type ProcessingRetry, type ProgressTask } from '@/components/ui/processing-card';

export function CareerSetupPage({ role, busy, onBack, children }: {
 role?: string; busy: boolean; onBack: () => void; children: ReactNode;
}) {
 return <section className="page on goal-overview career-briefing" aria-busy={busy}>
  <section className="briefing-target goal-header" aria-label="Your target role">
   <div className="briefing-target-copy">
    <p className="briefing-eyebrow">Working towards</p>
    <h1>{role || 'Working out your career goal'}</h1>
   </div>
   <div className="briefing-target-actions">
    <button type="button" className="btn goal-header-btn" onClick={onBack}>← Career Goal</button>
   </div>
  </section>
  {children}
 </section>;
}

export function CareerSetupProgress({ tasks, retry, error, reconnecting, message = 'You can leave this page while Pip keeps working.' }: {
 tasks: ProgressTask[]; retry: ProcessingRetry; error?: string; reconnecting?: boolean; message?: string;
}) {
 const footer = failedTaskCount(tasks) > 0
  ? <p>Pip kept the finished work. Retrying only redoes what failed.</p>
  : <>
    {reconnecting && <p>Connection interrupted. Reconnecting to task updates…</p>}
    <p>{message}</p>
   </>;
 return <ProcessingCard dark title="Skills needed" tasks={tasks} estimateMinutes={5} retry={retry} footer={footer}>
  {error && <p role="alert">{error}</p>}
 </ProcessingCard>;
}
