"use client";
import { useEffect, useId, useRef, useState } from 'react';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { ProcessingCard } from '@/components/ui/processing-card';
import { WeekCheckin, WeekDialog } from './week-checkin';
import type { Planner } from './types';
import { longDate } from './settings-panel';
import { openPremium } from '@/lib/api/premium';
import { longWeekday, shortDate, singaporeDayMonth } from './roadmap-calendar';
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
type PlanFailure = { message: string };
export function WeeklyPlanning({ planner, frozen, paused = null, change, premium = false, generationId, failure = null, requestError, viewWeek, viewedWeek, buyWeek }: {viewedWeek?: string | null; buyWeek: () => void; planner: Planner; frozen: boolean; paused?: string | null; change: Change; premium?: boolean; generationId?: string; failure?: PlanFailure | null; requestError?: string; viewWeek?: (weekStart: string) => void}) {
 const [checkIn, setCheckIn] = useState<{ week: string } | null>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const tipId = useId();
 const submitting = useRef(false);
 const next = planner.week_planning;
 const future = (planner.week_blocks ?? []).filter(block => block.week_start > planner.runway.resolved.today)
  .sort((a,b) => a.week_start.localeCompare(b.week_start));
 const revision = next?.action ? undefined : future.find(block => block.week_start === viewedWeek) ?? future[0];
 const week = revision ? revision.week_start : next?.week_start;
 const available = !!revision || !!next?.available;
 const planThis = next?.action === 'plan_this';
 const title = revision ? 'Update week' : planThis ? 'Plan this week' : 'Plan next week';
 const allowance = planner.week_allowance;
 const balance = allowance?.week_tokens ?? planner.week_tokens;
 const needsToken = !revision && !premium && next?.action !== 'review' && (allowance?.needs_token ?? (!!week && detailLocked(planner, premium, week)));
 const locked = needsToken && !balance;
 const close = () => { setCheckIn(null); trigger.current?.focus(); };
 const blocked = frozen || !available;
 const reason = !available && next?.plan_day
  ? `You can plan next week from ${longWeekday(next.plan_day)}, ${shortDate(next.plan_day)}, the replan day in Plan settings, or as soon as you finish all of this week’s tasks.`
  : frozen ? paused : null;
 useEffect(() => {
  if (checkIn && (week !== checkIn.week || !available || generationId)) setCheckIn(null);
 }, [week, available, generationId, checkIn]);
 if (generationId) return <div className="weekly-continuation">
  <ProcessingCard dark title={`Planning ${planThis ? 'this' : 'next'} week`} estimateMinutes={3}
   tasks={[{ id: generationId, label: 'Prepare your weekly plan', detail: 'Reading your week, rescheduling and recalibrating', status: 'running' }]} />
 </div>;
 if (!next?.action && !revision && !failure) return null;
 return <section className="week-action" aria-label="Weekly planning">
  {revision && viewedWeek !== week && viewWeek ? <button type="button" className="rv-btn pri" onClick={() => viewWeek(revision.week_start)}>View next week</button>
   : week && <span className="rv-tip-wrap"><button ref={trigger} className="rv-btn pri" type="button" disabled={blocked && !reason} aria-disabled={blocked || undefined}
   aria-describedby={blocked && reason ? tipId : undefined} aria-haspopup="dialog" onClick={() => { if (!blocked) setCheckIn({ week }); }}>
   <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/>
   </svg>{title}
  </button>{blocked && reason && <span role="tooltip" id={tipId} className="rv-tip">{reason}</span>}</span>}
  {week && checkIn?.week === week && <WeekDialog title={title} close={close}>
   <p className="week-dates">Week of {longDate(revision ? week : next?.start_date ?? week)}</p>
   {revision && <p>Updating replaces the remaining planned work for this week.</p>}
   {locked ? <>
    <p>{balance === 0 ? 'You have 0 week tokens.' : 'You need 1 week token for this plan.'} Upgrade to Premium to plan every week, or buy an extra week.</p>
    <p className="small" id="next-token">{nextTokenLabel(allowance?.next_token_at)}</p>
    <div className="checkin-nav">
     <button className="rv-btn" type="button" aria-describedby="next-token" onClick={() => { close(); buyWeek(); }}>Buy a week token</button>
     <button className="rv-btn pri" type="button" onClick={() => { close(); openPremium('plan'); }}>See Premium</button>
    </div>
   </> : <WeekCheckin planThis={planThis} unfinished={next?.unfinished ?? []} focus={next?.focus}
    disabled={frozen} tokens={needsToken ? balance : undefined} buyMore={() => { close(); buyWeek(); }} close={close} error={requestError || failure?.message}
    submit={async feedback => {
     if (submitting.current) return;
     submitting.current = true;
     try {
      if (await change('/planner/weeks/generate', { week_start: week, feedback, ...(revision && { revision: true }), ...(needsToken && { confirm_token: true }) })) close();
     } finally { submitting.current = false; }
    }} />}
  </WeekDialog>}
  {failure && !checkIn && <p role="alert">{failure.message}</p>}
  {next?.notice && <p role="status">{next.notice}</p>}
  {revision && revision.needs_review && <p>Your outline changed. Review this week before replacing future tasks.</p>}
 </section>;
}
