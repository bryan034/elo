"use client";
import { useEffect, useState } from 'react';
import type { FirstWeek, Planner, WeeklyObjective } from './types';

export function weekBrief(planner: Planner, weekStart: string): WeeklyObjective | undefined {
 return planner.weeks?.find(week => week.week_start === weekStart) ?? planner.outline_active?.weeks?.find(week => week.week_start === weekStart);
}
export function briefCounts(week: WeeklyObjective) {
 const totals = new Map<string, { quantity: number; unit: string }>();
 for (const item of week.items ?? []) {
  const unit = item.unit?.trim();
  if (!item.quantity || !unit) continue;
  const key = unit.toLowerCase();
  totals.set(key, { quantity: (totals.get(key)?.quantity ?? 0) + item.quantity, unit: totals.get(key)?.unit ?? unit });
 }
 return [...totals.values()];
}

export function WeekBrief({ week, planWeek, frozen = false }: { week: WeeklyObjective; planWeek?: { label: string; run: () => void } | null; frozen?: boolean }) {
 const id = `brief-${week.week_start}`;
 const counts = briefCounts(week);
 const focus = (week.focus ?? []).slice(0, 3);
 return <section className="rv-card rv-brief" aria-labelledby={id}>
  <h2 id={id} className="rv-brief-kicker"><i aria-hidden="true" />This week’s brief</h2>
  <p className="rv-brief-outcome">{week.expected_outcome}</p>
  {counts.length > 0 && <div className="rv-brief-block"><p className="rv-lab">This week you’ll do</p>
   <ul className="rv-brief-counts">{counts.map(count => <li key={count.unit.toLowerCase()}><b>{count.quantity}</b><span>{count.unit}</span></li>)}</ul></div>}
  {focus.length > 0 && <div className="rv-brief-block"><p className="rv-lab">Focus on</p>
   <ul className="rv-brief-focus">{focus.map(point => <li key={point}>{point}</li>)}</ul></div>}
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
