"use client";
import { useEffect, useState } from 'react';
import { isDone, listOrder, shortLength } from './roadmap-day';
import { weekdayName } from './roadmap-calendar';
import type { FirstWeek, Planner, PlannedRoadmap, Session, WeeklyObjective } from './types';

export function weekBrief(planner: Planner, weekStart: string): WeeklyObjective | undefined {
 return planner.weeks?.find(week => week.week_start === weekStart) ?? planner.outline_active?.weeks?.find(week => week.week_start === weekStart);
}
const briefMinutes = (week: WeeklyObjective) => week.items?.length ? week.items.reduce((total, item) => total + item.minutes, 0) : week.estimated_minutes;

export function WeekBrief({ week, planWeek, frozen = false }: { week: WeeklyObjective; planWeek?: { label: string; run: () => void } | null; frozen?: boolean }) {
 const id = `brief-${week.week_start}`;
 return <section className="rv-card rv-brief" aria-labelledby={id}>
  <h2 id={id} className="rv-kicker">This week’s brief</h2>
  <p className="rv-glance-title">{week.objective}</p>
  {week.expected_outcome && <p className="rv-brief-outcome"><span className="rv-lab">Expected outcome</span>{week.expected_outcome}</p>}
  {!!week.items?.length && <ul className="rv-brief-items" aria-label="What this week covers">{week.items.map(item => <li key={item.id}><span>{item.title}</span><strong>{shortLength(item.minutes)}</strong></li>)}</ul>}
  <p className="rv-brief-total">Total: {shortLength(briefMinutes(week))}</p>
  <p className="rv-note">Detailed tasks are written when you plan this week.</p>
  {planWeek && <button type="button" className="rv-btn sm pri rv-brief-action" disabled={frozen} onClick={planWeek.run}>{planWeek.label}</button>}
 </section>;
}

type Group = { key: string; title: string; minutes: number | null; sessions: Session[] };
/** Groups a planned week's sessions under the brief item their task carries out, or the task's label when it has none. */
export function briefGroups(plan: PlannedRoadmap, week: WeeklyObjective | undefined, sessions: Session[]): Group[] {
 const groups = new Map<string, Group>();
 for (const session of [...sessions].sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b))) {
  const task = plan.editable_tasks?.find(item => item.id === session.task_id);
  const item = task?.brief_item_id ? week?.items?.find(entry => entry.id === task.brief_item_id) : undefined;
  const label = session.label || task?.label || null;
  const key = item ? `item:${item.id}` : label ? `label:${label}` : 'other';
  const group = groups.get(key) ?? { key, title: item?.title ?? label ?? 'Other tasks', minutes: item?.minutes ?? null, sessions: [] };
  group.sessions.push(session); groups.set(key, group);
 }
 return [...groups.values()];
}

export function BriefGroups({ plan, week, sessions }: { plan: PlannedRoadmap; week: WeeklyObjective | undefined; sessions: Session[] }) {
 const groups = briefGroups(plan, week, sessions);
 if (!groups.length) return null;
 const id = `plan-${week?.week_start ?? sessions[0].date}`;
 return <section className="rv-card rv-brief" aria-labelledby={id}>
  <h2 id={id} className="rv-kicker">This week’s plan</h2>
  {groups.map(group => <div key={group.key} className="rv-brief-group" role="group" aria-label={group.title}>
   <h3>{group.title}{group.minutes !== null && <span>{shortLength(group.minutes)}</span>}</h3>
   <ul className="rv-plan-tasks">{group.sessions.map(session => { const done = isDone(session);
    return <li key={session.id} className={done ? 'done' : undefined}><span aria-hidden="true">{done ? '●' : '○'}</span><span>{session.title}<span className="rv-vh">{done ? ', done' : ', not done'}</span><small>{weekdayName(session.date)} · {shortLength(session.duration_minutes)}</small></span></li>; })}</ul>
  </div>)}
 </section>;
}

const dismissKey = (outlineId: string) => `elo:first-week-failed-dismissed:${outlineId}`;
function wasDismissed(outlineId: string) { try { return window.localStorage.getItem(dismissKey(outlineId)) === '1'; } catch { return false; } }
function rememberDismissed(outlineId: string) { try { window.localStorage.setItem(dismissKey(outlineId), '1'); return true; } catch { return false; } }

export function FirstWeekFailed({ firstWeek }: { firstWeek: FirstWeek | null | undefined }) {
 const outlineId = firstWeek?.status === 'failed' ? firstWeek.outline_id : null;
 const [open, setOpen] = useState(false);
 useEffect(() => { setOpen(!!outlineId && !wasDismissed(outlineId)); }, [outlineId]);
 if (!outlineId || !open) return null;
 const dismiss = () => { rememberDismissed(outlineId); setOpen(false); };
 return <div className="rv-dialog-veil" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); dismiss(); } }}>
  <div className="rv-dialog" role="alertdialog" aria-modal="true" aria-labelledby="first-week-failed-h" aria-describedby="first-week-failed-p">
   <h2 id="first-week-failed-h">Week 1 wasn’t planned</h2>
   <p id="first-week-failed-p">Week 1 failed to generate. Try again later.</p>
   <div className="rv-dialog-actions"><button className="rv-btn sm pri" type="button" autoFocus onClick={dismiss}>Dismiss</button></div>
  </div>
 </div>;
}
