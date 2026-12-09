"use client";
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { WeekCheckin } from './week-checkin';
import type { Planner, WeeklyObjective } from './types';
import { longDate } from './settings-panel';
import { openPremium } from '@/lib/api/premium';
type Change = (path: string, data: Record<string, unknown>, method?: 'PATCH') => Promise<boolean>;
const FREE_DETAIL_WEEKS = 2;
export function detailLocked(planner: Planner, premium: boolean, weekStart: string) {
 return !premium && !planner.free_week_available && !(planner.week_tokens ?? 0) && !(planner.outline_active?.weeks || []).map(week => week.week_start).sort().slice(0, FREE_DETAIL_WEEKS).includes(weekStart);
}
export function LockedWeek({ weekStart, objective, action = 'Plan this week' }: { weekStart: string; objective?: WeeklyObjective; action?: string }) {
 return <div className="locked-week" role="group" aria-label={`Task breakdown for the week of ${longDate(weekStart)}`}>
  {objective && <p><strong>Week goal:</strong> {objective.objective}</p>}
  <p className="small">You can generate another week of task details next Singapore calendar month. You can add your own tasks now. <Link className="text-link" href="/profile/buy-week">Buy an extra week</Link></p>
  <button type="button" className="btn primary" onClick={() => openPremium('roadmap')}>{action}</button>
 </div>;
}
const PLAN_STEPS = ["This week's performance", 'Reschedule unfinished work', 'Recalibrated workload & difficulty'];
type PlanFailure = { message: string; retry: () => void; disabled?: boolean };
function Lock() {
 return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>;
}
export function WeeklyPlanning({ planner, frozen, change, premium = false, generating = false, failure = null, viewWeek }: {planner: Planner; frozen: boolean; change: Change; premium?: boolean; generating?: boolean; failure?: PlanFailure | null; viewWeek?: (weekStart: string) => void}) {
 const [plannedWeek, setPlannedWeek] = useState<string | null>(null);
 const [checkInWeek, setCheckInWeek] = useState<string | null>(null);
 const trigger = useRef<HTMLButtonElement>(null); const refocus = useRef(false);
 useEffect(() => { if (!checkInWeek && refocus.current) { refocus.current = false; trigger.current?.focus(); } }, [checkInWeek]);
 const next = planner.week_planning;
 if (plannedWeek && viewWeek && planner.week_blocks?.some(block => block.week_start === plannedWeek)) return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  <div className="plan-next-top"><div><h2><span className="plan-next-done" aria-hidden="true">✓</span>Done</h2><p className="plan-next-sub">Week of {longDate(plannedWeek)} is planned</p></div>
   <button type="button" className="btn primary" onClick={() => { setPlannedWeek(null); viewWeek(plannedWeek); }}>View week</button></div>
 </section>;
 const revisions = (planner.week_blocks || []).filter(b => b.week_start > planner.runway.resolved.today);
 if (!next?.action && !revisions.length) return null;
 const planThis = next?.action === 'plan_this';
 const title = planThis ? 'Plan this week' : 'Plan next week';
 const locked = !!next?.week_start && detailLocked(planner, premium, next.week_start);
 const open = !!next?.available && !locked;
 if (generating) return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning" aria-busy="true"><div><h2>Planning {planThis ? 'this' : 'next'} week…</h2><p className="plan-next-sub">Reading your week, rescheduling and recalibrating</p></div><div className="plan-next-bar" aria-hidden="true"><i /></div></section>;
 const failed = failure && <div className="plan-next-error" role="alert"><p>{failure.message}</p><button type="button" className="btn" disabled={frozen || failure.disabled} onClick={failure.retry}>Try again</button></div>;
 const weekStart = next?.week_start;
 if (open && weekStart && checkInWeek === weekStart) return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  <WeekCheckin planThis={planThis} unfinished={next.unfinished ?? []} focus={next.focus} disabled={frozen} close={() => { refocus.current = true; setCheckInWeek(null); }} submit={feedback => void change('/planner/weeks/generate', {week_start: weekStart, feedback}).then(accepted => { if (accepted) { setCheckInWeek(null); setPlannedWeek(weekStart); } })}/>
  {failed}
 </section>;
 return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  {next && <div className="plan-next-top"><div><h2>{title}</h2>
   <p className="plan-next-sub">{open || locked ? `Week of ${longDate(next.week_start ?? next.plan_day)}` : `Opens ${longDate(next.plan_day)}, or when this week is done`}</p>
   {(open || locked) && <p className="plan-next-caption">Let Pip personalise your {planThis ? 'this' : 'next'} week's plan!</p>}</div>
   <button ref={trigger} type="button" className="btn primary plan-next-action" disabled={!locked && (frozen || !open)} onClick={() => locked ? openPremium('roadmap') : setCheckInWeek(next.week_start)}>{locked && <Lock />}{title}</button></div>}
  {next?.notice && <p role="status">{next.notice}</p>}
  {next && (open || locked) && <ol className="plan-next-steps">{PLAN_STEPS.map((step, index) => <li key={step}><span className="plan-next-num" aria-hidden="true">{index + 1}</span>{step}</li>)}</ol>}
  {failed}
  {revisions.map(block => <div key={block.id} className="plan-actions"><button className="btn ghost" disabled={frozen} onClick={() => detailLocked(planner, premium, block.week_start) ? openPremium('roadmap') : void change('/planner/weeks/generate', {week_start:block.week_start,revision:true})}>Review revised week of {longDate(block.week_start)}</button></div>)}
  {!!planner.week_blocks?.some(b => b.needs_review) && <p className="small">Your outline changed. Review affected accepted weeks before replacing future tasks.</p>}
 </section>;
}
