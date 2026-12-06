"use client";
import { useEffect, useState } from 'react';
import { shortLength } from './roadmap-day';
import type { FirstWeek, Planner, WeeklyObjective } from './types';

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
  {!!week.items?.length && <ul className="rv-brief-items" aria-label="What this week covers">{week.items.map(item => <li key={item.id}><span>{item.deliverable ?? item.title}</span><strong>{shortLength(item.minutes)}</strong></li>)}</ul>}
  <p className="rv-brief-total">Total: {shortLength(briefMinutes(week))}</p>
  <p className="rv-note">Detailed tasks are written when you plan this week.</p>
  {planWeek && <button type="button" className="rv-btn sm pri rv-brief-action" disabled={frozen} onClick={planWeek.run}>{planWeek.label}</button>}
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
