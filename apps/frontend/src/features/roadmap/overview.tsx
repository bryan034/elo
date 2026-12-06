"use client";
import { useState } from 'react';
import { formatDuration } from '@/lib/format';
import { fullDate, shortDate } from './roadmap-calendar';
import type { OverviewStatus, PlanOverview } from './types';
import '@/styles/roadmap-overview.css';

type Expectation = PlanOverview['expectations'][number];
type Milestone = PlanOverview['milestones'][number];
type Week = PlanOverview['weeks'][number];

const SCALE = 10;
const WEEKS_SHOWN = 12;
const milestoneLabel: Record<OverviewStatus, string> = { completed: 'Reached', in_progress: 'In progress', upcoming: 'Coming up', overdue: 'Behind schedule' };
const seenKey = (planId: string) => `elo:roadmap-overview-shown:${planId}`;

export function overviewShown(planId: string): boolean {
 try { return window.localStorage.getItem(seenKey(planId)) !== null; } catch { return true; }
}
export function markOverviewShown(planId: string): void {
 try { window.localStorage.setItem(seenKey(planId), '1'); } catch { return; }
}

const level = (value: number | null) => value === null ? null : value.toFixed(1);
const percent = (value: number) => `${Math.round(Math.min(Math.max(value, 0), 1) * 100)}%`;
const at = (value: number) => `${(Math.min(Math.max(value, 0), SCALE) / SCALE) * 100}%`;
const names = (list: string[]) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

function SkillRow({ item, target }: { item: Expectation; target: string | null }) {
 const known = item.baseline !== null && item.projected !== null && item.target !== null;
 const by = target ? ` by ${shortDate(target)}` : '';
 const summary = known
  ? `${item.name}: now ${level(item.baseline)}, likely about ${level(item.projected)}${by}, target ${level(item.target)}${item.closes ? ', on track to reach it' : ', likely to fall short'}.`
  : `${item.name}: about ${percent(item.coverage)} of the plan fits${by}${item.closes ? ', on track to finish it' : ', likely to fall short'}.`;
 return <li className="ov-skill">
  <div className="ov-skill-name"><strong>{item.name}</strong><span className={`ov-flag ${item.closes ? 'on' : 'short'}`}>{item.closes ? 'On track' : 'Likely to fall short'}</span></div>
  {known ? <div className="ov-ruler" role="img" aria-label={summary}>
   <span className="ov-track" />
   <span className="ov-gain" style={{ left: at(item.baseline!), width: `calc(${at(item.projected!)} - ${at(item.baseline!)})` }} />
   {!item.closes && item.target! > item.projected! && <span className="ov-miss" style={{ left: at(item.projected!), width: `calc(${at(item.target!)} - ${at(item.projected!)})` }} />}
   <span className="ov-from" style={{ left: at(item.baseline!) }} />
   <span className="ov-goal" style={{ left: at(item.target!) }} />
  </div> : <div className="ov-ruler" role="img" aria-label={summary}>
   <span className="ov-track" /><span className="ov-gain" style={{ left: 0, width: percent(item.coverage) }} />
  </div>}
  <p className="ov-figs" aria-hidden={known ? true : undefined}>
   {known ? <><span>Now <b>{level(item.baseline)}</b></span><span>Likely{by} <b>about {level(item.projected)}</b></span><span>Target <b>{level(item.target)}</b></span></>
    : <span>About <b>{percent(item.coverage)}</b> of the plan fits{by}</span>}
  </p>
  {!item.closes && item.needed_minutes > 0 && <p className="ov-why">{formatDuration(item.needed_minutes)} of plan work remains.{item.beyond_minutes > 0 ? ` ${formatDuration(item.beyond_minutes)} of it falls after your target date.` : ''}</p>}
 </li>;
}

function MilestoneItem({ item }: { item: Milestone }) {
 return <li className={`ov-stop ${item.status}`}>
  <span className="ov-pin" aria-hidden="true">{item.status === 'completed' ? '✓' : ''}</span>
  <div>
   <p className="ov-when">{shortDate(item.start_date)} – {fullDate(item.target_date)}</p>
   <h3>{item.name}</h3>
   <p className="ov-outcome">You will be able to show: {item.outcome}</p>
   <p className="ov-meta">
    <span className={`ov-flag ${item.status}`}>{milestoneLabel[item.status]}</span>
    {item.gap_names.length > 0 && <span>Covers {names(item.gap_names)}</span>}
    {item.tasks_total > 0 && <span>{item.tasks_completed} of {item.tasks_total} {item.tasks_total === 1 ? 'task' : 'tasks'} done</span>}
   </p>
  </div>
 </li>;
}

function WeekItem({ item, today }: { item: Week; today: string }) {
 const now = item.start_date <= today && today <= item.end_date;
 return <li className={`ov-week ${item.status}${now ? ' now' : ''}`} aria-current={now ? 'date' : undefined}>
  <div className="ov-week-date"><strong>{shortDate(item.start_date)}</strong><span>to {shortDate(item.end_date)}</span></div>
  <div className="ov-week-body">
   <h3>{item.objective}</h3>
   <p>{item.expected_outcome}</p>
   <p className="ov-meta">
    {now && <span className="ov-flag on">This week</span>}
    <span className="ov-flag plain">{item.planned ? 'Tasks planned' : 'Outline only'}</span>
    {item.milestone_name && <span>{item.milestone_name}</span>}
    {item.planned && item.tasks_total > 0 && <span>{item.tasks_completed} of {item.tasks_total} {item.tasks_total === 1 ? 'task' : 'tasks'} done</span>}
   </p>
  </div>
  <p className="ov-week-min">{item.minutes > 0 ? formatDuration(item.minutes) : 'No study time'}</p>
 </li>;
}

export function Overview({ overview, today, openSettings }: { overview: PlanOverview | null | undefined; today: string; openSettings: () => void }) {
 const [allWeeks, setAllWeeks] = useState(false);
 if (!overview) return <section className="rv-card ov-empty" aria-labelledby="ov-empty-h"><h2 id="ov-empty-h">Overview</h2><p className="rv-empty" style={{ margin: 0 }}>Your overview appears once your roadmap and its first week are ready.</p></section>;
 const { time, target_date: target } = overview;
 const shown = allWeeks ? overview.weeks : overview.weeks.slice(0, WEEKS_SHOWN);
 const short = time.shortfall_minutes > 0;
 return <div className="ov">
  <section className="ov-lead" aria-labelledby="ov-lead-h">
   <h2 id="ov-lead-h">{target ? `Where you are likely to be on ${fullDate(target)}` : 'Where you are likely to be by your target date'}</h2>
   {overview.summary && <p className="ov-headline">{overview.summary}</p>}
   <p className="rv-note">These are estimates from your plan and the study time you have set. They are not a guarantee.</p>
   {overview.achievable_by_target.length > 0 && <>
    <h3 className="ov-sub">What you should be able to show</h3>
    <ul className="ov-list">{overview.achievable_by_target.map(line => <li key={line}>{line}</li>)}</ul>
   </>}
  </section>

  {short && <section className="ov-time" aria-labelledby="ov-time-h">
   <h2 id="ov-time-h">{time.recommendation ? 'More study time would help' : 'Your plan needs more time than you have set'}</h2>
   <p className="ov-time-text">{time.recommendation ?? 'Adding weekly study time or moving your target date later would close the difference.'}</p>
   <dl className="ov-time-figs">
    <div><dt>The plan still needs</dt><dd>{formatDuration(time.needed_minutes)}</dd></div>
    <div><dt>Your settings leave</dt><dd>{formatDuration(time.available_minutes)}</dd></div>
    {time.blocked_minutes > 0 && <div><dt>Blocked-out time takes</dt><dd>{formatDuration(time.blocked_minutes)}</dd></div>}
    <div><dt>Difference</dt><dd>{formatDuration(time.shortfall_minutes)}</dd></div>
    {time.recommended_minutes_per_week !== null && <div><dt>Suggested per week</dt><dd>{formatDuration(time.recommended_minutes_per_week)}</dd></div>}
   </dl>
   <button type="button" className="rv-btn pri" onClick={openSettings}>Change study time</button>
  </section>}
  {!short && time.needed_minutes > 0 && <p className="ov-fits">Your study time of {formatDuration(time.budget_minutes_per_week)} a week covers what the plan asks for.</p>}

  <section className="rv-card" aria-labelledby="ov-skills-h">
   <h2 id="ov-skills-h" className="rv-title">What you can reach{target ? ` by ${shortDate(target)}` : ''}</h2>
   <p className="rv-note">Skill levels run from 0 to 10. The bar shows where you start, how far your study time is likely to take you, and the level you are aiming for.</p>
   {overview.expectations.length === 0 ? <p className="rv-empty">Skill targets are not available for this roadmap.</p> : <ul className="ov-skills">{overview.expectations.map(item => <SkillRow key={item.gap_id} item={item} target={target} />)}</ul>}
   {overview.beyond_deadline.length > 0 && <div className="ov-beyond">
    <h3 className="ov-sub">Work that falls after your target date</h3>
    <ul className="ov-list">{overview.beyond_deadline.map(entry => <li key={entry.title}><strong>{entry.title}</strong>{entry.gap_names.length > 0 && ` (${names(entry.gap_names)})`}. {entry.reason}</li>)}</ul>
   </div>}
  </section>

  <section className="rv-card" aria-labelledby="ov-ms-h">
   <h2 id="ov-ms-h" className="rv-title">Milestones</h2>
   {overview.milestones.length === 0 ? <p className="rv-empty">This roadmap has no milestones.</p> : <ol className="ov-stops">{overview.milestones.map(item => <MilestoneItem key={item.key} item={item} />)}</ol>}
  </section>

  <section className="rv-card" aria-labelledby="ov-weeks-h">
   <h2 id="ov-weeks-h" className="rv-title">Week by week</h2>
   <p className="rv-note">What each week should achieve. Later weeks are an outline; their tasks are written when you plan them.</p>
   {overview.weeks.length === 0 ? <p className="rv-empty">No weekly outline is available for this roadmap.</p> : <>
    <ol className="ov-weeks">{shown.map(item => <WeekItem key={item.week_start} item={item} today={today} />)}</ol>
    {overview.weeks.length > WEEKS_SHOWN && <button type="button" className="rv-btn sm" aria-expanded={allWeeks} onClick={() => setAllWeeks(open => !open)}>{allWeeks ? 'Show fewer weeks' : `Show all ${overview.weeks.length} weeks`}</button>}
   </>}
  </section>
 </div>;
}
