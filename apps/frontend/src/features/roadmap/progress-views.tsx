"use client";
import { useState } from 'react';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { Tick, type ViewContext } from './day-list';
import { addDays, dayOfMonth, fullDate, shortDate, weekDates, weekStart, weekdayName } from './roadmap-calendar';
import { currentMilestone, daysBetween, inDays, isDone, milestoneLockLabel, milestoneProgress, minutesOf, onDay, progressBars, recentPace, shortLength, skillCounts, studyStreak, weekRuns, weekSummary } from './roadmap-day';
import { weekRange } from './calendar-views';
import { ClosingPlans } from './closing-plans';
import type { SkillLevel } from '@/lib/api/assessment';
import type { PlanGap, PlanMilestone, Planner, PlannedRoadmap, Requirement, Session } from './types';

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

function OutcomeForm({ milestone, frozen, record }: { milestone: PlanMilestone; frozen: boolean; record: (demonstrated: boolean, note: string) => void }) {
 const [open, setOpen] = useState(false); const [note, setNote] = useState('');
 if (milestone.outcome.demonstrated) return <p style={{ marginBottom: 0 }}>You recorded: {milestone.outcome.note} <button type="button" className="rv-link" disabled={frozen} onClick={() => record(false, '')}>Remove</button></p>;
 if (!open) return <button className="rv-btn sm pri" type="button" disabled={frozen} onClick={() => setOpen(true)}>Record how you showed it</button>;
 return <form onSubmit={event => { event.preventDefault(); if (note.trim()) record(true, note.trim()); }}>
  <label htmlFor={`show-${milestone.id}`}>How did you show it?</label>
  <textarea id={`show-${milestone.id}`} className="rv-input" required maxLength={2000} autoFocus value={note} onChange={event => setNote(event.target.value)} />
  <div className="rv-chips"><button className="rv-btn sm pri" disabled={frozen || !note.trim()}>Save</button><button type="button" className="rv-btn sm" onClick={() => setOpen(false)}>Cancel</button></div>
 </form>;
}

function Checkpoints({ milestone, context, readOnly, spacing }: { milestone: PlanMilestone; context: ViewContext; readOnly: boolean; spacing: number }) {
 const items = milestone.checkpoints || []; const { today, actions, frozen } = context;
 const heading = <p className="rv-lab" style={{ marginTop: spacing }}>Checkpoints</p>;
 if (!items.length) return <>{heading}<p className="rv-note" style={{ marginTop: 6 }}>This plan was made before checkpoints. They’ll appear when Pip next updates your roadmap.</p></>;
 const visible = items.filter(item => context.lockedWeek(item.date) === null && item.title.trim());
 const next = visible.find(item => !item.reached_at);
 return visible.length > 0 && <>{heading}<ol className="rv-cps">{visible.map(item => <li key={item.key} className={`rv-cp${item === next ? ' next' : ''}`}>
  <button type="button" className="rv-cp-tick" aria-pressed={!!item.reached_at} aria-label={`${item.reached_at ? 'Mark not reached' : 'Mark reached'}: ${item.title}`} disabled={frozen || readOnly} onClick={() => actions.reachCheckpoint(milestone, item.key, !item.reached_at)}><i>{item.reached_at && <Tick size={11} />}</i></button>
  <div>{item.title}<small>{item.reached_at ? `Reached ${fullDate(item.reached_at.slice(0, 10))}` : `${weekdayName(item.date)}, ${shortDate(item.date)}${item === items.at(-1) ? ' · completes the milestone' : ''}`}</small></div>
  {item === next && <span className="rv-tag am">{inDays(today, item.date)}</span>}
 </li>)}</ol></>;
}

export function MilestonesView({ context, planner, levels, premium }: { context: ViewContext; planner: Planner; levels?: SkillLevel[] | null; premium: boolean }) {
 const { plan, sessions, today } = context;
 const { list, current, allReached } = currentMilestone(plan);
 const target = plan.config.target_date;
 const reached = list.filter(item => item.outcome.demonstrated).length;
 const lockedWeeks = premium ? [] : planner.overview?.weeks?.filter(week => week.locked) ?? [];
 const lockedKeys = new Set(premium ? [] : planner.overview?.milestones?.filter(milestone => milestone.locked).map(milestone => milestone.key));
 const isLocked = (item: PlanMilestone) => lockedKeys.has(item.key) || (!item.title.trim() && context.lockedWeek(item.projected_start) !== null);
 const lockRuns = weekRuns(list.map(item => isLocked(item) ? 1 : null));
 const checkpointsOnlyLocked = !lockRuns.length && list.some(item => item.checkpoints?.some(checkpoint => context.lockedWeek(checkpoint.date) !== null));
 const marks = list.filter(item => !isLocked(item)).flatMap(item => item.checkpoints || []).filter(item => context.lockedWeek(item.date) === null && item.title.trim());
 const span = Math.max(daysBetween(plan.config.start_date || plan.first_planning_week, target || today), 1);
 const walked = Math.min(Math.max(daysBetween(plan.config.start_date || plan.first_planning_week, today) / span, 0), 1);
 return <>
  <section className="rv-card rv-route" aria-labelledby="route-h">
   <div className="rv-row-between" style={{ alignItems: 'baseline' }}><h2 id="route-h">Your route to {plan.assessment.role}</h2><p>{reached} of {count(list.length, 'milestone')} reached{marks.length ? ` · ${marks.filter(item => item.reached_at).length} of ${count(marks.length, 'checkpoint')}` : ''}</p></div>
   <ol>
    <li aria-hidden="true" className="rv-route-line" /><li aria-hidden="true" className="rv-route-walked" style={{ width: `calc((100% - 36px) * ${walked.toFixed(3)})` }} />
    {list.map((milestone, index) => {
     if (isLocked(milestone)) return <li className="stop" key={milestone.id}><span className="rv-stop">{index + 1}</span><strong>Milestone {index + 1}</strong><small>By {shortDate(milestone.projected_end)}</small></li>;
     const done = milestone.outcome.demonstrated, here = milestone === current && !allReached; const progress = milestoneProgress(milestone, sessions, today);
     return <li className="stop" key={milestone.id}><span className={`rv-stop${done ? ' reached' : here ? ' here' : ''}`}>{done ? <Tick /> : index + 1}</span><strong>{milestone.title}</strong>
      <small>{done ? `Reached${milestone.outcome.recorded_at ? ` ${shortDate(milestone.outcome.recorded_at.slice(0, 10))}` : ''}` : here ? `You are here · ${progress.percent}%` : `By ${shortDate(milestone.projected_end)}`}</small></li>; })}
    <li className="stop"><span className="rv-stop reached" aria-hidden="true">★</span><strong>Ready to apply</strong><small>{target ? fullDate(target) : 'No target date'}</small></li>
   </ol>
  </section>
  <div className="rv-cols">
   <div className="rv-ms-list">
    {!list.length && <p className="rv-empty">No milestones are needed for this plan.</p>}
    {list.map((milestone, index) => {
     const run = lockRuns.find(item => item.from <= index && index <= item.to);
     if (run) return index === run.from && <section className="rv-card rv-ms" key={milestone.id} aria-label={run.from === run.to ? `Milestone ${run.from + 1}` : `Milestones ${run.from + 1}–${run.to + 1}`}>
      <PipPlanLock label={milestoneLockLabel(run.from + 1, run.to + 1)} />
     </section>;
     const progress = milestoneProgress(milestone, sessions, today); const marksHere = marks.filter(item => milestone.checkpoints?.includes(item));
     const gaps = plan.gaps.filter(gap => milestone.gap_ids.includes(gap.id)); const names = gaps.map(gap => gap.name);
     const outcome = <OutcomeForm milestone={milestone} frozen={context.frozen} record={(demonstrated, note) => context.actions.recordOutcome(milestone, demonstrated, note)} />;
     if (milestone !== current || allReached) return <details className="rv-card rv-ms" key={milestone.id}>
      <summary><span className={`rv-stop sm ${milestone.outcome.demonstrated ? 'reached' : 'plain'}`}>{milestone.outcome.demonstrated ? <Tick size={12} /> : index + 1}</span><strong>{milestone.title}</strong>
       {milestone.outcome.demonstrated && <span className="rv-tag sk">Reached</span>}
       <span>{milestone.outcome.demonstrated ? `${progress.done} of ${count(progress.total, 'session')}` : `${shortDate(milestone.projected_start)} – ${shortDate(milestone.projected_end)}${marksHere.length ? ` · ${count(marksHere.length, 'checkpoint')}` : ''}`}</span></summary>
      <div className="rv-ms-body" style={{ marginTop: 12 }}>
       {milestone.demonstrable_outcome && <p className="rv-note" style={{ fontSize: 14 }}>Show this: {milestone.demonstrable_outcome}</p>}
       <ClosingPlans roadmap={plan} gaps={gaps} levels={levels} />
       <Checkpoints milestone={milestone} context={context} readOnly={false} spacing={14} />
       <div className="rv-show">{outcome}</div>
      </div>
     </details>;
     return <section className="rv-card rv-ms current" key={milestone.id} aria-labelledby="ms-current">
      <div className="rv-ms-top"><span className="rv-stop sm ink">{index + 1}</span><h2 id="ms-current">{milestone.title}</h2><span className="rv-tag dk">In progress</span></div>
      <div className="rv-ms-body">
       <p className="rv-note" style={{ marginTop: 8 }}>{shortDate(milestone.projected_start)} – {fullDate(milestone.projected_end)} (projected){names.length ? ` · ${names.join(' · ')}` : ''}</p>
       <div className="rv-ms-figs">
        <div><p>Progress</p><p className="fig">{progress.percent}%</p><div className="rv-bar ink"><i style={{ width: `${progress.percent}%` }} /></div></div>
        <div><p>Tasks</p><p className="fig">{progress.done} <span>of {progress.total}</span></p>{progress.expected > progress.done && <p className="late">{progress.expected} expected by today</p>}</div>
        <div><p>Time</p><p className="fig">{shortLength(progress.doneMinutes)} <span>of {shortLength(progress.totalMinutes)}</span></p></div>
       </div>
       <ClosingPlans roadmap={plan} gaps={gaps} levels={levels} />
       <Checkpoints milestone={milestone} context={context} readOnly={false} spacing={20} />
       <div className="rv-show"><p className="rv-lab">Show this to reach the milestone</p>
        {milestone.demonstrable_outcome && <p>{milestone.demonstrable_outcome}</p>}{outcome}
       </div>
      </div>
     </section>;
    })}
    {checkpointsOnlyLocked && <PipPlanLock label="More checkpoints require Premium" />}
    <p className="rv-note" style={{ margin: '2px 4px 0' }}>Dates after this week are projections. Finishing a task adds its points to your skill levels.</p>
   </div>
   <aside className="rv-rail" aria-label="Outcome and skills">
    <section className="rv-card" aria-labelledby="reach-h">
     <h2 id="reach-h" className="rv-lab">{target ? `By ${weekdayName(target)}, ${shortDate(target)} you can show` : 'What you can show'}</h2>
     {plan.deadline_outcome.summary ? <p className="rv-note" style={{ marginTop: 12, fontSize: 14, color: 'var(--ink)' }}>{plan.deadline_outcome.summary}</p> :
      lockedWeeks.length > 0 && <PipPlanLock label="Target outcome requires Premium" />}
     {plan.deadline_outcome.achievable_by_target.length > 0 && <ul className="rv-bullets">{plan.deadline_outcome.achievable_by_target.map((item, index) => <li key={index}>{item}</li>)}</ul>}
     <p className="rv-note" style={{ marginTop: 12, fontSize: 12 }}>A projection, not a guarantee of readiness.</p>
     {plan.beyond_deadline.length > 0 && <><p className="rv-lab" style={{ marginTop: 16 }}>Doesn’t fit before your date</p><ul className="rv-bullets">{plan.beyond_deadline.map((item, index) => <li key={index}>{item.title}, about {shortLength(item.estimated_minutes)}</li>)}</ul></>}
    </section>
   </aside>
  </div>
  <RequiredSkills skills={requiredSkills(plan, planner, sessions, list, isLocked)} />
 </>;
}

type RequiredSkill = { name: string; gap: PlanGap | null; milestone: { number: number; title: string } | null; requirement: Requirement | null; open: boolean; done: number; total: number };
const nameKey = (name: string) => `name:${name.trim().toLowerCase()}`;

function requiredSkills(plan: PlannedRoadmap, planner: Planner, sessions: Session[], milestones: PlanMilestone[], isLocked: (milestone: PlanMilestone) => boolean): RequiredSkill[] {
 const rows: RequiredSkill[] = []; const index = new Map<string, RequiredSkill>();
 const find = (...keys: (string | null)[]) => keys.map(key => key && index.get(key)).find(Boolean) || null;
 const remember = (row: RequiredSkill, ...keys: (string | null)[]) => keys.forEach(key => { if (key && !index.has(key)) index.set(key, row); });
 const canonical = (id?: string | null) => id ? `id:${id}` : null;
 [...plan.gaps].sort((a, b) => a.priority - b.priority).forEach(gap => {
  const keys = [`gap:${gap.id}`, gap.requirement_ref && `ref:${gap.requirement_ref}`, nameKey(gap.name)];
  const known = find(...keys.slice(1)); if (known) { remember(known, ...keys); return; }
  const at = milestones.findIndex(item => !isLocked(item) && item.gap_ids.includes(gap.id));
  const row: RequiredSkill = { name: gap.name, gap, milestone: at < 0 ? null : { number: at + 1, title: milestones[at].title }, requirement: null, open: false, done: 0, total: 0 };
  rows.push(row); remember(row, ...keys);
 });
 plan.assessment.job_skill_gaps.forEach(requirement => {
  const keys = [`ref:${requirement.ref}`, canonical(requirement.canonical_skill_id), nameKey(requirement.name)];
  const known = find(...keys);
  const row = known || { name: requirement.name, gap: null, milestone: null, requirement: null, open: false, done: 0, total: 0 };
  if (!known) rows.push(row);
  row.requirement ||= requirement; row.open ||= requirement.match_status !== 'supported';
  remember(row, ...keys);
 });
 planner.inputs.goal?.skills?.forEach(skill => {
  if (!skill.name?.trim() || find(nameKey(skill.name))) return;
  const row: RequiredSkill = { name: skill.name.trim(), gap: null, milestone: null, requirement: null, open: false, done: 0, total: 0 };
  rows.push(row); remember(row, nameKey(skill.name));
 });
 for (const session of sessions) {
  const hit = new Set<RequiredSkill>();
  session.skills.forEach(skill => { const row = find(skill.gap_id ? `gap:${skill.gap_id}` : null, canonical(skill.canonical_skill_id), nameKey(skill.name)); if (row) hit.add(row); });
  hit.forEach(row => { row.total += 1; if (isDone(session)) row.done += 1; });
 }
 const rank = (row: RequiredSkill) => row.gap ? 0 : row.open ? 1 : 2;
 const order = new Map(rows.map((row, at) => [row, at]));
 return rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? a.name.localeCompare(b.name) : order.get(a)! - order.get(b)!));
}

function RequiredSkills({ skills }: { skills: RequiredSkill[] }) {
 return <section className="rv-card" aria-labelledby="req-h">
  <h2 id="req-h">Skills required</h2>
  {!skills.length ? <p className="rv-note rv-req-empty">Your career goal doesn’t list required skills yet.</p> : <ul className="rv-req-list">{skills.map(skill => {
   const current = skill.requirement?.competence_score, required = skill.requirement?.required_score;
   const level = typeof current === 'number' && typeof required === 'number' && required > 0;
   return <li key={skill.name}>
    <div className="rv-req-top"><strong>{skill.name}</strong>{skill.gap ? <span className="rv-tag sk">In your plan</span> : skill.open ? <span className="rv-tag am">Gap</span> : null}</div>
    {skill.milestone && <p className="rv-req-meta">Milestone {skill.milestone.number}: {skill.milestone.title}</p>}
    {level && <div className="rv-req-level"><span>Level {current} / {required}</span><div className="rv-bar thin" aria-hidden="true"><i style={{ width: `${Math.min(current / required, 1) * 100}%` }} /></div></div>}
    {skill.total > 0 && <p className="rv-req-meta">{skill.done} of {count(skill.total, 'session')} done</p>}
   </li>;
  })}</ul>}
 </section>;
}

export function ProgressView({ context }: { context: ViewContext }) {
 const { plan, sessions, today, go } = context;
 const [measure, setMeasure] = useState<'tasks' | 'hours'>('tasks'); const [group, setGroup] = useState<'day' | 'week'>('day');
 const goal = plan.config.weekly_minutes || 0;
 const week = weekSummary(sessions, today, today, goal);
 const todays = onDay(sessions, today); const doneToday = todays.filter(isDone);
 const logged = sessions.filter(isDone); const start = plan.config.start_date || plan.first_planning_week;
 const streak = studyStreak(sessions, today);
 const bars = progressBars(sessions, today, measure, group, start, plan.config.target_date || today)
  .map(bar => bar.when === 'ahead' ? { ...bar, done: 0 } : bar);
 const doneByToday = bars.find(bar => bar.when === 'now')?.done ?? 0;
 const studyDays = weekDates(today).filter(day => plan.config.blocks.some(block => block.day === (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7)).length || 7;
 const line = measure === 'hours' && goal ? (group === 'day' ? goal / studyDays : goal) : 0;
 const top = Math.max(...bars.map(bar => Math.max(bar.planned, bar.done)), line, 1) * 1.15;
 const show = (value: number) => measure === 'tasks' ? String(value) : shortLength(value);
 const label = (bar: (typeof bars)[number]) => group === 'day' ? `${weekdayName(bar.label)} ${dayOfMonth(bar.label)}` : weekRange(bar.label);
 const pace = recentPace(sessions, today, start); const { current, index, allReached } = currentMilestone(plan);
 const left = current ? current.estimated_minutes : 0;
 const finish = current && !allReached && pace.minutes > 0 ? addDays(today, Math.ceil(left / pace.minutes * 7)) : null;
 const backlog = sessions.filter(item => item.missed);
 const bySkill = skillCounts(sessions).filter(item => item.minutes > 0).sort((a, b) => b.minutes - a.minutes);
 const shownSkills = bySkill.slice(0, 5); const skillTotal = shownSkills.reduce((total, item) => total + item.minutes, 0);
 const dueSoFar = sessions.filter(item => item.date <= today);
 return <>
  <dl className="rv-kpis">
   <div className="rv-card rv-kpi"><dt>This week</dt><dd>{shortLength(week.doneMinutes)}{goal > 0 && <span> / {shortLength(goal)}</span>}</dd>{goal > 0 && <div className="rv-bar"><i style={{ width: `${Math.min(week.doneMinutes / goal, 1) * 100}%` }} /></div>}<p>{goal ? week.toGo > 0 ? `${shortLength(week.toGo)} to your weekly goal` : 'Weekly goal reached' : 'No weekly goal set'}</p></div>
   <div className="rv-card rv-kpi"><dt>Tasks this week</dt><dd>{week.done}<span> / {week.total}</span></dd>
    {week.total > 0 && <div className="rv-kpi-pips" aria-hidden="true">{Array.from({ length: week.total }, (_, position) => <i key={position} className={position < week.done ? 'done' : position < week.due ? 'due' : undefined} />)}</div>}
    <p>{week.total ? `${week.due} ${week.due === 1 ? 'was' : 'were'} due by tonight${week.behind ? `, so you’re ${week.behind} behind` : ''}` : 'Nothing planned this week yet'}</p></div>
   <div className="rv-card rv-kpi"><dt>Today</dt><dd>{shortLength(minutesOf(doneToday))}<span> / {shortLength(minutesOf(todays))}</span></dd><p>{todays.length ? `${count(todays.length - doneToday.length, 'session')} left today` : 'Nothing planned today'}</p></div>
   <div className="rv-card rv-kpi"><dt>Logged since {shortDate(start)}</dt><dd>{shortLength(minutesOf(logged))}</dd><p>Across {count(logged.length, 'session')}</p></div>
   <div className="rv-card rv-kpi"><dt>Study streak</dt><dd>{count(streak, 'day')}</dd><p>Days with nothing planned don’t break it</p></div>
  </dl>
  <div className="rv-cols even">
   <section className="rv-card rv-main" style={{ padding: '24px 28px', flexBasis: 560 }} aria-labelledby="hrs-h">
    <div className="rv-row-between">
     <h2 id="hrs-h" style={{ fontSize: 18 }}>{measure === 'tasks' ? group === 'day' ? 'Tasks done against expected, this week' : 'Tasks done against planned, by week' : group === 'day' ? 'Hours this week, by day' : 'Hours by week'}</h2>
     <div className="rv-chips"><div className="rv-seg" role="group" aria-label="Measure"><button type="button" aria-pressed={measure === 'tasks'} onClick={() => setMeasure('tasks')}>Tasks</button><button type="button" aria-pressed={measure === 'hours'} onClick={() => setMeasure('hours')}>Hours</button></div>
      <div className="rv-seg" role="group" aria-label="Group by"><button type="button" aria-pressed={group === 'day'} onClick={() => setGroup('day')}>By day</button><button type="button" aria-pressed={group === 'week'} onClick={() => setGroup('week')}>By week</button></div></div>
    </div>
    <p className="rv-note" style={{ marginTop: 6 }}>{measure === 'tasks' && group === 'day' ? `Bars show running totals. ${week.due} ${week.due === 1 ? 'task is' : 'tasks are'} due by tonight and ${doneByToday} ${doneByToday === 1 ? 'is' : 'are'} done. Dashed bars show expected totals for upcoming days.` : group === 'week' ? 'Later weeks may have no dated tasks yet. Plan the next week from your milestone outline.' : `${shortLength(week.doneMinutes)} logged of ${shortLength(week.planned)} planned this week.`}</p>
    <div className="rv-chart" role="img" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }} aria-label={`${measure === 'tasks' ? 'Tasks' : 'Hours'} ${group === 'day' ? 'by day this week' : 'by week'}: ${bars.map(bar => `${label(bar)} ${show(bar.done)} of ${show(bar.planned)}`).join(', ')}`}>
     {line > 0 && <div className="rv-chart-goal" aria-hidden="true" style={{ bottom: line / top * 200 }}><span>{group === 'day' ? `${shortLength(Math.round(line))} a day` : `${shortLength(goal)} goal`}</span></div>}
     {bars.map(bar => <div className="rv-chart-col" key={bar.key}><span>{bar.when === 'ahead' ? bar.planned ? show(bar.planned) : measure === 'tasks' ? 'Not planned' : '–' : measure === 'tasks' ? `${bar.done} / ${bar.planned}` : show(bar.done)}</span>
      <div className={`rv-chart-plan${bar.when === 'ahead' ? ' ahead' : ''}`} style={{ height: Math.max(Math.max(bar.planned, bar.done) / top * 200, 2) }}>{bar.done > 0 && <i style={{ height: `${bar.done / Math.max(bar.planned, bar.done) * 100}%` }} />}</div></div>)}
    </div>
    <div className="rv-chart-labels" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>{bars.map(bar => <span key={bar.key} className={bar.when === 'now' ? 'now' : undefined}>{label(bar)}</span>)}</div>
    <p className="rv-legend" style={{ marginTop: 16 }}><span><i className="rv-sw done" />{measure === 'tasks' ? 'Done' : 'Logged'}</span><span><i className="rv-sw" />{measure === 'tasks' && group === 'day' ? 'Expected by that day' : 'Planned'}</span>{line > 0 && <span><i className="rv-sw line" />Goal</span>}</p>
   </section>
   <aside className="rv-rail" aria-label="Pace and time by skill">
    <section className="rv-card rv-pace" aria-labelledby="pace-h">
     <h2 id="pace-h" className="rv-lab">Pace check</h2>
     <p><strong>{pace.weeks ? `Your recent pace is ${shortLength(pace.minutes)} a week.` : `You’ve logged ${shortLength(pace.minutes)} so far this week.`}</strong>{finish && current ? ` At that pace Milestone ${index + 1} finishes around ${fullDate(finish)}${finish > current.projected_end ? `, after its projected ${shortDate(current.projected_end)}` : ', on or before its projected date'}.` : ''}</p>
     <p>By tasks, you’ve finished {dueSoFar.filter(isDone).length} of the {dueSoFar.length} due since {shortDate(start)}.</p>
     {(goal > 0 || backlog.length > 0) && <p className="rv-note">{goal > 0 ? `Your weekly goal is ${shortLength(goal)}. ` : ''}{backlog.length > 0 ? `Clearing the ${count(backlog.length, 'backlog session')} adds ${shortLength(minutesOf(backlog))}.` : ''}</p>}
     {backlog.length > 0 && <button className="rv-btn sm" type="button" style={{ marginTop: 14 }} onClick={() => go('week', weekStart(today))}>Plan the backlog</button>}
    </section>
    <section className="rv-card" aria-labelledby="skill-h">
     <h2 id="skill-h" className="rv-lab">Time by skill</h2>
     {shownSkills.length ? <>
      <div className="rv-split" role="img" aria-label={`Time logged by skill: ${shownSkills.map(item => `${item.name} ${shortLength(Math.round(item.minutes))}`).join(', ')}`}>{shownSkills.map((item, position) => <span key={item.name} className={`rv-tone-${position}`} style={{ width: `${item.minutes / skillTotal * 100}%` }} />)}</div>
      <ul className="rv-split-key">{shownSkills.map((item, position) => <li key={item.name}><i className={`rv-sw rv-tone-${position}`} /><span>{item.name}</span><strong>{shortLength(Math.round(item.minutes))}</strong></li>)}</ul>
     </> : <p className="rv-note" style={{ marginTop: 12 }}>Tick off a session to see where your time goes.</p>}
    </section>
   </aside>
  </div>
 </>;
}
