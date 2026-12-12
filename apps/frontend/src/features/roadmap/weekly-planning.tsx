"use client";
import { useEffect, useRef, useState } from 'react';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { ProcessingCard } from '@/components/ui/processing-card';
import { WeekCheckin } from './week-checkin';
import type { Planner } from './types';
import { longDate } from './settings-panel';
import { openPremium } from '@/lib/api/premium';
import { singaporeDayMonth } from './roadmap-calendar';
type Change = (path: string, data: Record<string, unknown>, method?: 'PATCH') => Promise<boolean>;
const FREE_DETAIL_WEEKS = 2;
export function detailLocked(planner: Planner, premium: boolean, weekStart: string) {
 const allowance = planner.week_allowance;
 if (premium || (allowance?.week_tokens ?? planner.week_tokens ?? 0) > 0) return false;
 const accessEnd = allowance?.premium_acc_access;
 const start = planner.week_planning?.week_start === weekStart ? planner.week_planning.start_date ?? weekStart : weekStart;
 if (accessEnd && start < accessEnd) return false;
 return !(planner.outline_active?.weeks || []).map(week => week.week_start).sort().slice(0, FREE_DETAIL_WEEKS).includes(weekStart);
}
function nextTokenLabel(nextTokenAt?: string) {
 return nextTokenAt ? `Next free week token on ${singaporeDayMonth(nextTokenAt)}.` : 'You get one free week token each month.';
}
export function LockedWeek({ weekStart, showPreview, nextTokenAt, buyWeek }: { buyWeek: () => void; weekStart: string; showPreview: boolean; nextTokenAt?: string }) {
 return <div className="locked-week" role="group" aria-label={`Task breakdown for the week of ${longDate(weekStart)}`}>
  <p className="small">{nextTokenLabel(nextTokenAt)} <button type="button" className="text-link" aria-haspopup="dialog" onClick={buyWeek}>Buy an extra week</button></p>
  {showPreview && <PipPlanLock label="Task details require Premium" feature="roadmap" />}
 </div>;
}
const PLAN_STEPS = ["This week's performance", 'Reschedule unfinished work', 'Recalibrated workload & difficulty'];
type PlanFailure = { message: string };
export function WeeklyPlanning({ planner, frozen, change, premium = false, generationId, failure = null, viewWeek, buyWeek }: {buyWeek: () => void; planner: Planner; frozen: boolean; change: Change; premium?: boolean; generationId?: string; failure?: PlanFailure | null; viewWeek?: (weekStart: string) => void}) {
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
 const allowance = planner.week_allowance;
 const needsToken = !premium && next?.action !== 'review' && !!allowance?.needs_token;
 const locked = !!next?.available && !!next.week_start && (allowance
  ? needsToken && allowance.week_tokens === 0
  : detailLocked(planner, premium, next.week_start));
 const tokenNote = needsToken ? locked ? nextTokenLabel(allowance?.next_token_at) : 'Planning uses 1 week token.' : null;
 const open = !!next?.available && !locked;
 if (generationId) return <div className="weekly-continuation">
  <ProcessingCard dark title={`Planning ${planThis ? 'this' : 'next'} week`} estimateMinutes={3}
   tasks={[{ id: generationId, label: 'Prepare your weekly plan', detail: 'Reading your week, rescheduling and recalibrating', status: 'running' }]} />
 </div>;
 const failed = failure && <div className="plan-next-error" role="alert"><p>{failure.message}</p></div>;
 const weekStart = next?.week_start;
 if (open && weekStart && checkInWeek === weekStart) return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  <WeekCheckin planThis={planThis} unfinished={next.unfinished ?? []} focus={next.focus} disabled={frozen} tokenNote={tokenNote} close={() => { refocus.current = true; setCheckInWeek(null); }} submit={feedback => void change('/planner/weeks/generate', {week_start: weekStart, feedback}).then(accepted => { if (accepted) { setCheckInWeek(null); setPlannedWeek(weekStart); } })}/>
  {failed}
 </section>;
 return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  {next && <div className="plan-next-top"><div><h2>{title}</h2>
   <p className="plan-next-sub">{open || locked ? `Week of ${longDate(next.week_start ?? next.plan_day)}` : `Opens ${longDate(next.plan_day)}, or when this week is done`}</p>
   {(open || locked) && <p className="plan-next-caption">{locked ? 'You need 1 week token for this plan.' : `Let Pip personalise your ${planThis ? 'this' : 'next'} week's plan!`}</p>}
   {(open || locked) && tokenNote && <p id="plan-week-token-note" className="small">{tokenNote}</p>}</div>
   {locked ? <div className="plan-token-actions">
    <button className="btn primary" type="button" aria-haspopup="dialog" aria-describedby={tokenNote ? 'plan-week-token-note' : undefined} onClick={buyWeek}>Buy a week token</button>
    <button className="btn ghost" type="button" onClick={() => openPremium('roadmap')}>See Premium</button>
   </div> : <button ref={trigger} type="button" className="btn primary plan-next-action" aria-describedby={open && tokenNote ? 'plan-week-token-note' : undefined} disabled={frozen || !open} onClick={() => setCheckInWeek(next.week_start)}>{title}</button>}</div>}
  {next?.notice && <p role="status">{next.notice}</p>}
  {next && (open || locked) && <ol className="plan-next-steps">{PLAN_STEPS.map((step, index) => <li key={step}><span className="plan-next-num" aria-hidden="true">{index + 1}</span>{step}</li>)}</ol>}
  {failed}
  {revisions.map(block => <div key={block.id} className="plan-actions"><button className="btn ghost" disabled={frozen} onClick={() => detailLocked(planner, premium, block.week_start) ? openPremium('roadmap') : void change('/planner/weeks/generate', {week_start:block.week_start,revision:true})}>Review revised week of {longDate(block.week_start)}</button></div>)}
  {!!planner.week_blocks?.some(b => b.needs_review) && <p className="small">Your outline changed. Review affected accepted weeks before replacing future tasks.</p>}
 </section>;
}
