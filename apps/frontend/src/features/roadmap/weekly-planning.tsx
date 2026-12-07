"use client";
import Link from 'next/link';
import { OutlineEditor } from './outline-editor';
import { useEffect, useRef, useState } from 'react';
import { WeekCheckin } from './week-checkin';
import type { Outline, Planner, WeeklyObjective } from './types';
import { hours, longDate } from './settings-panel';
import { CATEGORY_LABELS } from './roadmap-day';
import { SkillTags } from './skill-gains';
import { TaskGuide } from './task-form';
import { openPremium } from '@/lib/api/premium';
type Change = (path: string, data: Record<string, unknown>, method?: 'PATCH') => Promise<boolean>;
export function PartialOutlineNotice({outline}: {outline?: Outline | null}) {
 const review=outline?.partial_review;
 if (!review) return null;
 const unresolved=review.unresolved ?? [];
 return <section className="roadmap-notice" role="status" aria-label="Partial roadmap"><h3>Partial roadmap</h3><p>Two generation attempts didn’t pass every check, so elo repaired this roadmap itself. Review it before you rely on it.</p>{review.omitted_items.length>0 && <details><summary>What was omitted ({review.omitted_items.length})</summary><ul>{review.omitted_items.map((item,i)=><li key={`${item.kind}:${item.id}:${i}`}><strong>{item.title}</strong><p>{item.reason}</p></li>)}</ul></details>}{unresolved.length>0 && <details><summary>Checks still open ({unresolved.length})</summary><ul>{unresolved.map((item,i)=><li key={`${item.code}:${i}`}><p>{item.message}</p></li>)}</ul></details>}{review.uncovered_requirements.length>0 && <p>{review.uncovered_requirements.length} evaluation {review.uncovered_requirements.length===1?'priority is':'priorities are'} not covered. This plan covers only part of your goal.</p>}</section>;
}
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
export function WeeklyPlanning({ planner, frozen, change, settings, acceptBlocked, premium = false, generating = false, failure = null }: {planner: Planner; frozen: boolean; change: Change; settings: () => void; acceptBlocked?: boolean; premium?: boolean; generating?: boolean; failure?: PlanFailure | null}) {
 const [editingOutlineId, setEditingOutlineId] = useState<string | null>(null);
 const [viewingWeek, setViewingWeek] = useState(false);
 const [checkInWeek, setCheckInWeek] = useState<string | null>(null);
 const trigger = useRef<HTMLButtonElement>(null); const refocus = useRef(false);
 useEffect(() => { if (!checkInWeek && refocus.current) { refocus.current = false; trigger.current?.focus(); } }, [checkInWeek]);
 const outline = planner.outline_candidate; const week = planner.week_candidate; const next = planner.week_planning;
 const outlineEditing = !!outline && editingOutlineId === outline.id;
 if (week && !outline && !viewingWeek) return <section className="weekly-continuation review-card plan-next" aria-label="Weekly planning">
  <div className="plan-next-top"><div><h2><span className="plan-next-done" aria-hidden="true">✓</span>Done</h2><p className="plan-next-sub">Week of {longDate(week.week_start)} is planned</p></div>
   <button type="button" className="btn primary" onClick={() => setViewingWeek(true)}>View week</button></div>
 </section>;
 if (outline || week) return <section className="review-card review-section weekly-review" aria-label="Review roadmap preview">
  <PartialOutlineNotice outline={outline || planner.outline_active}/><h2>{outline ? 'Review your roadmap' : 'Review your week'}</h2><p>{outline?.summary || week?.summary}</p>
  {outline && <><p>{outline.deadline_outcome.summary}</p>{outline.beyond_deadline.length > 0 && <details className="weekly-task"><summary>Beyond this roadmap</summary><ul>{outline.beyond_deadline.map(item => <li key={item.title}>{item.title} · {hours(item.estimated_minutes)}<p>{item.reason}</p></li>)}</ul><p className="small">Adjust scope, study time or the deadline if you want to include this work.</p></details>}{outlineEditing ? <OutlineEditor key={outline.id} outline={outline} frozen={frozen} change={change} finishEditing={() => setEditingOutlineId(null)}/> : <button className="btn ghost" disabled={frozen} onClick={() => setEditingOutlineId(outline.id)}>Edit outline</button>}{outline.first_week_error && <p role="alert">{outline.first_week_error}</p>}</>}
  {week && <><h3>Scheduled tasks from {longDate(week.start_date)}</h3>{outline && <p>{week.summary}</p>}<p className="small">{hours(week.tasks.reduce((total, task) => total + task.schedule.reduce((n, slot) => n + slot.duration_minutes, 0), 0) + week.carryover.reduce((total, entry) => total + entry.schedule.reduce((n, slot) => n + slot.duration_minutes, 0), 0))} scheduled of your {hours(week.target.weekly_minutes)} weekly target. Times use {planner.config.time_zone}.</p>{week.target.reasons.map(reason => <p key={reason.code} className="roadmap-notice">{reason.message}</p>)}
   {week.tasks.map(task => <details key={task.id} className="weekly-task"><summary>{task.title}{task.category && <span className="rv-tag sk">{CATEGORY_LABELS[task.category]}</span>}{task.repeat_of && <span className="rv-tag am" title={task.repeat_reason ?? undefined}>Repeat</span>}{task.label && <span className="rv-tag">{task.label}</span>}<SkillTags skills={[]} gains={task.skill_gains} /></summary><p className="weekly-instructions">{task.instructions}</p>{task.repeat_reason && <p className="small">Repeated: {task.repeat_reason}</p>}<TaskGuide description={task.description} materials={task.materials} /><p><strong>Done when:</strong> {task.completion_outcome}</p><ul>{task.schedule.map((slot, i) => <li key={i}>{longDate(slot.date)} at {slot.start_time} · {hours(slot.duration_minutes)}</li>)}</ul></details>)}
   {!!week.carryover.length && <><h3>Unfinished work</h3>{week.carryover.map(item => <div key={item.task_id} className="weekly-task"><strong>{item.title}</strong><p>{item.reason}</p>{item.action === 'split' && <p className="small">{item.minutes} minutes this week. The remaining work stays in your backlog as a linked task.</p>}<label>What happens next <select disabled={frozen} value={item.action} onChange={e => void change(`/planner/weeks/${week.id}/carryover`, {decisions: [{task_id: item.task_id, action: e.target.value}]})}><option value="carry">Carry forward</option>{item.minutes && <option value="split">Split across weeks</option>}<option value="defer">Defer to backlog</option><option value="drop">Drop from plan</option></select></label>{item.schedule.map((slot,i) => <p key={i} className="small">{longDate(slot.date)} at {slot.start_time} · {hours(slot.duration_minutes)}</p>)}</div>)}</>}
   {!!week.objective_changes.length && <><h3>Proposed changes to future weeks</h3>{week.objective_changes.map(item => <div key={item.week_start} className="weekly-task"><p>{longDate(item.week_start)}</p><p>Previously: {item.previous?.objective}</p><p>Proposed: {item.objective}</p><p>{item.expected_outcome}</p><p className="small">{item.reason}</p></div>)}</>}
   {!!week.unplaced?.length && <p role="alert">Some tasks no longer fit. Defer unfinished work or generate a fresh preview before accepting.</p>}
  </>}
  {acceptBlocked && <p role="status">Your goal, evidence or evaluation changed. Update the evaluation and generate a fresh preview before accepting.</p>}
  <p className="small">Your accepted work changes only when you accept this preview. Finishing a task adds its points to your skill levels.</p>
  <div className="plan-actions"><button className="btn primary" disabled={frozen || outlineEditing || acceptBlocked || !!week?.unplaced?.length} onClick={() => void change(outline ? `/planner/outlines/${outline.id}/accept` : `/planner/weeks/${week!.id}/accept`, {})}>{outline ? week ? 'Accept roadmap and first week' : 'Accept weekly outline' : 'Accept week'}</button><button className="btn ghost" disabled={frozen} onClick={() => void change(outline ? `/planner/outlines/${outline.id}/discard` : `/planner/weeks/${week!.id}/discard`, {})}>Discard preview</button><button className="btn ghost" disabled={frozen} onClick={settings}>Plan settings</button></div>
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
  <WeekCheckin planThis={planThis} unfinished={next.unfinished ?? []} focus={next.focus} disabled={frozen} close={() => { refocus.current = true; setCheckInWeek(null); }} submit={feedback => void change('/planner/weeks/generate', {week_start: weekStart, feedback}).then(accepted => { if (accepted) setCheckInWeek(null); })}/>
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
