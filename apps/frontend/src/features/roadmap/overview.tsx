"use client";
import { Fragment, useState, type CSSProperties } from 'react';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { shortDate } from './roadmap-calendar';
import { lockLabel, weekRuns } from './roadmap-day';
import type { ExpectationStatus, OverviewImportance, OverviewKind, PlanOverview, StudyTimeChange } from './types';
import '@/styles/roadmap-overview.css';

type Expectation = PlanOverview['expectations'][number];
type SyllabusRow = PlanOverview['syllabus'][number];
type Week = PlanOverview['weeks'][number];

const TABLE_ROWS = 3;
const BEHIND_ROWS = 3;
const WEEK_CARDS = 4;
const MILESTONE_ROWS = 3;
const BREAKDOWN_ROWS = 3;
const IMPORTANCE_PIPS: Record<OverviewImportance, number> = { essential: 3, important: 2, supporting: 1 };
const importanceRank = (value: OverviewImportance | null) => value ? IMPORTANCE_PIPS[value] : 0;
const importanceLabel: Record<OverviewImportance, string> = { essential: 'Essential', important: 'Important', supporting: 'Supporting' };
const statusLabel: Record<ExpectationStatus, string> = { on_track: 'On track', at_risk: 'At risk', behind: 'Behind' };
const kindLabel: Record<'job_skill' | 'interview_preparation', string> = { job_skill: 'Job skill', interview_preparation: 'Interview prep' };
const seenKey = (planId: string) => `elo:roadmap-overview-shown:${planId}`;

export function overviewShown(planId: string): boolean {
 try { return window.localStorage.getItem(seenKey(planId)) !== null; } catch { return true; }
}
export function markOverviewShown(planId: string): void {
 try { window.localStorage.setItem(seenKey(planId), '1'); } catch { return; }
}

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const percent = (value: number) => `${Math.round(clamp(value) * 100)}%`;
export const readinessTone = (value: number): 'good' | 'warn' | 'bad' => {
 const rounded = Math.round(clamp(value) * 100);
 return rounded >= 90 ? 'good' : rounded >= 60 ? 'warn' : 'bad';
};
function ReadinessRing({ value }: { value: number }) {
 const share = Math.round(clamp(value) * 100);
 return <svg className={`ov-ring ${readinessTone(value)}`} viewBox="0 0 132 132" aria-hidden="true">
  <circle className="ov-ring-track" cx="66" cy="66" r="54" />
  {share > 0 && <circle className="ov-ring-fill" cx="66" cy="66" r="54" pathLength={100} strokeDasharray={`${share} ${100 - share}`} transform="rotate(-90 66 66)" />}
  <text x="66" y="66" dy=".36em" textAnchor="middle">{share}%</text>
 </svg>;
}
const level = (value: number) => String(Number(value.toFixed(1)));
const clock = (minutes: number) => {
 const total = Math.max(0, Math.round(minutes)); const hours = Math.floor(total / 60); const rest = total % 60;
 return hours ? (rest ? `${hours}h ${rest}m` : `${hours}h`) : `${rest}m`;
};
const weekRange = (first: number, last: number) => first === last ? `week ${first + 1}` : `weeks ${first + 1}–${last + 1}`;
const tone = (status: ExpectationStatus, kind?: OverviewKind) => status === 'on_track' ? (kind === 'interview_preparation' ? 'prep' : 'core') : status;

function TimeSummary({ overview, openSettings }: { overview: PlanOverview; openSettings: (change?: StudyTimeChange) => void }) {
 const { time, readiness, target_date: target } = overview;
 const by = target ? shortDate(target) : 'your target date';
 const ready = percent(readiness);
 const recommended = time.recommended_minutes_per_day;
 const ring = <ReadinessRing value={readiness} />;
 const tier = readinessTone(readiness);
 if (time.shortfall_minutes <= 0) {
  return <section className={`ov-time ok ${tier}`} aria-labelledby="ov-time-h">
   {ring}
   <div><h2 id="ov-time-h">Your study time covers the plan</h2><p>{clock(time.budget_minutes_per_day)} a day is enough to reach your target by {by}.</p></div>
  </section>;
 }
 const extra = recommended === null ? 0 : Math.max(recommended - time.budget_minutes_per_day, 0);
 const filled = recommended ? percent(time.budget_minutes_per_day / recommended) : '100%';
 return <section className={`ov-time ${tier}`} aria-labelledby="ov-time-h">
  <div className="ov-time-top">
   <div><h2 id="ov-time-h">More study time would help</h2><p>{extra > 0 ? `Adding about ${clock(extra)} a day would reach your target by ${by}.` : `Your current plan reaches about ${ready} of the target by ${by}.`}</p></div>
   <button type="button" className="rv-btn pri" onClick={() => openSettings(recommended === null ? undefined : { dailyMinutes: recommended })}>Change study time</button>
  </div>
  <div className="ov-tiles">
   <div className="ov-tile">
    <h3>Daily study</h3>
    {recommended === null ? <p className="ov-nums"><span className="ov-big">{clock(time.budget_minutes_per_day)}</span><span className="ov-unit">a day</span></p> : <>
     <p className="ov-nums"><span className="ov-was">{clock(time.budget_minutes_per_day)}</span><span aria-hidden="true">→</span><span className="ov-big">{clock(recommended)}</span><span className="ov-pill">+{clock(extra)}</span></p>
     <div className="ov-daily" role="img" aria-label={`Studying ${clock(time.budget_minutes_per_day)} a day now, ${clock(recommended)} a day recommended`}><i style={{ width: filled }} /></div>
     <p className="ov-scale" aria-hidden="true"><span>Now</span><span>Recommended</span></p>
    </>}
   </div>
   <div className="ov-tile">
    <h3>Readiness by {by}</h3>
    <div className="ov-ready">{ring}<div><p className="ov-big">{ready} of your target</p>{recommended !== null && <p className="ov-small">Reaches 100% at {clock(recommended)} a day</p>}</div></div>
   </div>
  </div>
 </section>;
}

function Milestones({ overview, today }: { overview: PlanOverview; today: string }) {
 const { milestones, target_date: target } = overview;
 const current = milestones.find(item => item.start_date <= today && today <= item.target_date)
  ?? milestones.find(item => today <= item.target_date);
 const visible = milestones.filter(item => !item.locked);
 const [more, setMore] = useState(false);
 const shown = more ? visible : visible.slice(0, MILESTONE_ROWS);
 const hidden = visible.length - MILESTONE_ROWS;
 const lockedCount = milestones.length - visible.length;
 const count = `${milestones.length} ${milestones.length === 1 ? 'milestone' : 'milestones'}`;
 return <section className="rv-card" aria-labelledby="ov-milestones-h">
  <div className="ov-head ov-ms-head"><h2 id="ov-milestones-h">Milestones</h2>{milestones.length > 0 && <span className="ov-small">{count}{target && ` · ready by ${shortDate(target)}`}</span>}</div>
  {milestones.length === 0 && <p className="rv-empty">Milestones appear once your roadmap is ready.</p>}
  {shown.length > 0 && <ol className="ov-ms-route" role="list">{shown.map((item, index) => {
   const here = item === current;
   return <li key={item.key} aria-current={here ? 'step' : undefined}>
    <span className="ov-ms-dot" aria-hidden="true">{index + 1}</span>
    <div className="ov-ms-detail">
     <p className="ov-small">{shortDate(item.start_date)} – {shortDate(item.target_date)}{here && <span className="ov-ms-here"> · You are here</span>}</p>
     <div><h3>{item.name}</h3>{item.outcome && <p className="ov-small">{item.outcome}</p>}</div>
    </div>
   </li>;
  })}</ol>}
  {hidden > 0 && <div className="ov-more"><button type="button" className="rv-btn sm" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? 'Show fewer milestones' : `Show ${hidden} more ${hidden === 1 ? 'milestone' : 'milestones'}`}</button></div>}
  {lockedCount > 0 && <div className="ov-ms-locked"><PipPlanLock label={lockedCount === 1 ? 'One more milestone requires Premium' : `${lockedCount} more milestones require Premium`} /></div>}
 </section>;
}

function TaskBreakdown({ overview, today }: { overview: PlanOverview; today: string }) {
 const { weeks, syllabus } = overview;
 const rows = syllabus.flatMap(row => {
  const bars = weekRuns(weeks.map((week, index) => !week.locked && index >= row.first_week && index <= row.last_week ? index + 1 : null));
  const labelOnly = row.first_week === -1 && row.last_week === -1;
  return (bars.length > 0 || labelOnly) && row.name.trim() ? [{ row, bars }] : [];
 });
 const [all, setAll] = useState(false);
 const shown = all ? rows : rows.slice(0, BREAKDOWN_ROWS);
 const nowIndex = weeks.findIndex(week => week.start_date <= today && today <= week.end_date);
 const interview = overview.interview_date ? weeks.findIndex(week => week.start_date <= overview.interview_date! && overview.interview_date! <= week.end_date) : -1;
 const span = weeks.length ? `${shortDate(weeks[0].start_date)} – ${shortDate(weeks[weeks.length - 1].end_date)}` : '';
 const locks = weekRuns(weeks.map((week, index) => week.locked ? index + 1 : null));
 const narrowLocks = new Set(locks.filter(run => run.from === run.to).map(run => run.from));
 const columns = weeks.map((_, index) => narrowLocks.has(index) ? 'minmax(104px,1fr)' : 'minmax(38px,1fr)').join(' ');
 return <section className="rv-card" aria-labelledby="ov-syl-h">
  <div className="ov-head"><h2 id="ov-syl-h">Task breakdown</h2>{span && <span className="ov-small">{span}</span>}</div>
  {rows.length === 0 && locks.length === 0 ? <p className="rv-empty">No task breakdown is available for this roadmap.</p> : <>
   <div className="ov-gantt-scroll" role="region" aria-label="Task breakdown by week" tabIndex={0}>
    <div className="ov-gantt" style={{ '--ov-columns': columns, '--ov-min-width': `${weeks.length * 38 + narrowLocks.size * 66}px` } as CSSProperties}>
     <div className="ov-g-line ov-g-head" aria-hidden="true">
      <span />
      {weeks.map((week, index) => week.locked ? <span key={week.week_start} /> : <span key={week.week_start} className={index === nowIndex ? 'now' : undefined} title={`${shortDate(week.start_date)} – ${shortDate(week.end_date)}`}>W{index + 1}{index === interview && ' ◆'}</span>)}
     </div>
     <ul className="ov-g-rows">{shown.map(({ row, bars }) => <GanttRow key={row.gap_id} row={row} bars={bars} weeks={weeks} nowIndex={nowIndex} />)}</ul>
     {locks.length > 0 && <div className="ov-g-locks">{locks.map(run => <PipPlanLock key={run.from} frost="strong" label={lockLabel(run.firstWeek, run.lastWeek)} style={{ gridColumn: `${run.from + 2} / ${run.to + 3}` }} />)}</div>}
    </div>
   </div>
   {rows.length > BREAKDOWN_ROWS && <div className="ov-more"><button type="button" className="rv-btn sm" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer skills' : `Show all ${rows.length} skills`}</button></div>}
   <ul className="ov-legend" aria-label="Legend">
    <li><i className="sw core" />Job skill</li><li><i className="sw prep" />Interview prep</li><li><i className="sw at_risk" />At risk</li><li><i className="sw behind" />Behind</li>
    {nowIndex >= 0 && <li><i className="sw now" />This week</li>}
    {interview >= 0 && <li><span aria-hidden="true">◆ </span>Interview {shortDate(overview.interview_date!)}</li>}
   </ul>
  </>}
 </section>;
}

function GanttRow({ row, bars, weeks, nowIndex }: { row: SyllabusRow; bars: ReturnType<typeof weekRuns>; weeks: Week[]; nowIndex: number }) {
 const kind = row.kind ? `${kindLabel[row.kind]}. ` : '';
 const spans = bars.map(run => `${weekRange(run.from, run.to)} (${shortDate(weeks[run.from].start_date)} – ${shortDate(weeks[run.to].end_date)})`).join(', ');
 const label = `${row.name}: ${spans}. ${kind}${statusLabel[row.status]}.`;
 return <li className="ov-g-line ov-g-row">
  <span className="ov-g-name" style={{ gridColumn: 1 }} title={row.name}>{row.name}</span>
  {weeks.map((week, index) => !week.locked && <i key={week.week_start} className={`ov-g-cell${index === nowIndex ? ' now' : ''}`} style={{ gridColumn: index + 2 }} aria-hidden="true" />)}
  {bars.map((run, index) => <span key={run.from} className={`ov-g-bar ${tone(row.status, row.kind)}`} style={{ gridColumn: `${run.from + 2} / ${run.to + 3}` }} {...(index === 0 ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />)}
 </li>;
}

function Chevron({ open }: { open: boolean }) {
 return <svg className={`ov-chev${open ? ' open' : ''}`} width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Behind({ expectations, target }: { expectations: Expectation[]; target: string | null }) {
 const behind = expectations.filter(item => item.status !== 'on_track').sort((a, b) => a.coverage - b.coverage);
 const [more, setMore] = useState(false);
 const [open, setOpen] = useState<Set<string>>(() => new Set(behind[0]?.sub_skills.length ? [behind[0].gap_id] : []));
 const toggle = (id: string) => setOpen(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
 const shown = more ? behind : behind.slice(0, BEHIND_ROWS);
 return <section className="rv-card" aria-labelledby="ov-behind-h">
  <h2 id="ov-behind-h">Likely to fall behind</h2>
  {behind.length === 0 ? <p className="rv-empty">Nothing looks likely to fall behind at your current pace.</p> : <>
   <ul className="ov-fall">{shown.map(item => {
    const subs = [...item.sub_skills].sort((a, b) => a.coverage - b.coverage);
    const expanded = open.has(item.gap_id);
    const panel = `ov-fall-${item.gap_id}`;
    const bar = <>
     <span className="ov-fall-name">{item.name}</span>
     <span className="ov-track" aria-hidden="true"><i className={item.status} style={{ width: percent(item.coverage) }} /></span>
     <b>{percent(item.coverage)}</b>
     <span className={`ov-chip ${item.status}`}>{statusLabel[item.status]}</span>
    </>;
    return <li key={item.gap_id}>
     {subs.length === 0 ? <div className="ov-fall-row">{bar}</div> : <button type="button" className="ov-fall-row ov-fall-toggle" aria-expanded={expanded} aria-controls={panel} onClick={() => toggle(item.gap_id)}><Chevron open={expanded} />{bar}</button>}
     {subs.length > 0 && expanded && <ul className="ov-fall-subs" id={panel}>{subs.map(sub => <li key={sub.name} className="ov-fall-row sub">
      <span className="ov-fall-name">{sub.name}</span>
      <span className="ov-track thin" aria-hidden="true"><i className={sub.status} style={{ width: percent(sub.coverage) }} /></span>
      <b>{percent(sub.coverage)}</b>
     </li>)}</ul>}
    </li>;
   })}</ul>
   {behind.length > BEHIND_ROWS && <div className="ov-more"><button type="button" className="rv-btn sm" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? 'Show fewer' : `Show ${behind.length - BEHIND_ROWS} more`}</button></div>}
   <p className="ov-small">% of target reached by {target ? shortDate(target) : 'your target date'} at current pace</p>
  </>}
 </section>;
}

function Importance({ value, weight }: { value: OverviewImportance | null; weight?: number }) {
 if (!value) return <>–</>;
 const filled = IMPORTANCE_PIPS[value];
 return <span className="ov-imp"><span className="ov-pips" aria-hidden="true">{[1, 2, 3].map(pip => <i key={pip} className={pip <= filled ? 'on' : undefined} />)}</span>{importanceLabel[value]}{weight === undefined ? '' : ` · ${Math.round(weight * 100)}%`}</span>;
}

function SkillsTable({ expectations, target }: { expectations: Expectation[]; target: string | null }) {
 const [all, setAll] = useState(false);
 const [open, setOpen] = useState<Set<string>>(() => new Set());
 const toggle = (id: string) => setOpen(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
 const sorted = [...expectations].sort((a, b) => importanceRank(b.importance) - importanceRank(a.importance) || b.coverage - a.coverage || a.priority - b.priority);
 const shown = all ? sorted : sorted.slice(0, TABLE_ROWS);
 return <section className="rv-card" aria-labelledby="ov-skills-h">
  <h2 id="ov-skills-h">What you can reach{target ? ` by ${shortDate(target)}` : ''}</h2>
  {sorted.length === 0 ? <p className="rv-empty">Skill targets are not available for this roadmap.</p> : <>
   <div className="ov-table-scroll">
    <table className="ov-table">
     <caption className="visually-hidden">Skill levels from 0 to 10, now and projected at your target date</caption>
     <thead><tr><th scope="col">Skill</th><th scope="col">Importance to goal</th><th scope="col">Now</th><th scope="col">Target</th><th scope="col">Projected</th><th scope="col">Status</th></tr></thead>
     <tbody>{shown.map(item => {
      const subs = [...item.sub_skills].sort((a, b) => importanceRank(b.importance) - importanceRank(a.importance) || a.coverage - b.coverage);
      const expanded = open.has(item.gap_id);
      return <Fragment key={item.gap_id}>
       <tr className="ov-skill-row">
        <th scope="row">{subs.length === 0 ? <span className="ov-skill-name">{item.name}</span> : <button type="button" className="ov-skill-toggle" aria-expanded={expanded} aria-label={`${item.name}, ${expanded ? 'hide' : 'show'} sub-skills`} onClick={() => toggle(item.gap_id)}><Chevron open={expanded} />{item.name}</button>}</th>
        <td><Importance value={item.importance} /></td>
        <td>{item.baseline === null ? '–' : level(item.baseline)}</td>
        <td>{item.target === null ? '–' : level(item.target)}</td>
        <td><span className="ov-mini" aria-hidden="true"><i className={item.status} style={{ width: percent(item.coverage) }} /></span> {item.projected === null ? percent(item.coverage) : level(item.projected)}</td>
        <td><span className={`ov-chip ${item.status}`}>{statusLabel[item.status]}</span></td>
       </tr>
       {expanded && subs.map(sub => <tr key={`${item.gap_id}:${sub.name}`} className="ov-sub-row">
        <th scope="row"><span className="ov-sub-name">{sub.name}</span></th>
        <td><Importance value={sub.importance} weight={sub.weight} /></td>
        <td>{sub.baseline === null ? '–' : level(sub.baseline)}</td>
        <td>{sub.target === null ? '–' : level(sub.target)}</td>
        <td><span className="ov-mini" aria-hidden="true"><i className={sub.status} style={{ width: percent(sub.coverage) }} /></span> {sub.projected === null ? percent(sub.coverage) : level(sub.projected)}</td>
        <td><span className={`ov-chip ${sub.status}`}>{statusLabel[sub.status]}</span></td>
       </tr>)}
      </Fragment>;
     })}</tbody>
    </table>
   </div>
   {sorted.length > TABLE_ROWS && <div className="ov-more"><button type="button" className="rv-btn sm" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer skills' : `Show all ${sorted.length} skills`}</button></div>}
  </>}
 </section>;
}

function WeekCards({ weeks, today }: { weeks: Week[]; today: string }) {
 const [more, setMore] = useState(false);
 const runs = weekRuns(weeks.map((week, index) => week.locked ? index + 1 : null));
 const cells: { week: Week; from: number; to: number; span: number; locked: boolean }[] = [];
 for (let from = 0, column = 0; from < weeks.length;) {
  const run = runs.find(item => item.from === from);
  const to = run?.to ?? from, span = run ? WEEK_CARDS - column : 1;
  cells.push({ week: weeks[from], from, to, span, locked: !!run });
  column = (column + span) % WEEK_CARDS; from = to + 1;
 }
 const collapsed = cells.filter(cell => cell.from < WEEK_CARDS);
 const hidden = weeks.length - 1 - collapsed[collapsed.length - 1].to;
 return <>
  <ol className="ov-weeks">{(more ? cells : collapsed).map(({ week, from, to, span, locked }) => {
   const number = from + 1;
   if (locked) return <li key={week.week_start} className="ov-wk-run" style={{ '--ov-span': span } as CSSProperties}>
    <PipPlanLock className="ov-wk-locked" label={lockLabel(number, to + 1)} />
   </li>;
   const now = week.start_date <= today && today <= week.end_date;
   return <li key={week.week_start}>
    <article className={`ov-wk${now ? ' now' : ''}`} aria-current={now ? 'date' : undefined}>
     <p className="ov-wk-when">W{number} · {shortDate(week.start_date)} – {shortDate(week.end_date)}</p>
     {week.topic && <h3>{week.topic}</h3>}
     {week.objective && <p className="ov-wk-obj">{week.objective}</p>}
     {week.covers.length > 0 && <p className="ov-wk-covers">Covers: {week.covers.join(', ')}</p>}
    </article>
   </li>;
  })}</ol>
  {hidden > 0 && <div className="ov-more"><button type="button" className="rv-btn sm" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? 'Show fewer weeks' : `Show ${hidden} more ${hidden === 1 ? 'week' : 'weeks'}`}</button></div>}
 </>;
}

export function Overview({ overview, today, openSettings }: { overview: PlanOverview | null | undefined; today: string; openSettings: (change?: StudyTimeChange) => void }) {
 if (!overview) return <section className="rv-card ov-empty" aria-labelledby="ov-empty-h"><h2 id="ov-empty-h">Overview</h2><p className="rv-empty" style={{ margin: 0 }}>Your overview appears once your roadmap and its first week are ready.</p></section>;
 return <div className="ov">
  <TimeSummary overview={overview} openSettings={openSettings} />
  <Milestones overview={overview} today={today} />
  <TaskBreakdown overview={overview} today={today} />
  <Behind expectations={overview.expectations} target={overview.target_date} />
  <SkillsTable expectations={overview.expectations} target={overview.target_date} />
  <section className="rv-card" aria-labelledby="ov-weeks-h">
   <div className="ov-head"><h2 id="ov-weeks-h">Week by week</h2><span className="ov-small">What each week covers.{overview.weeks.some(week => week.locked) ? ' Free plan shows the first 2 weeks.' : ''}</span></div>
   {overview.weeks.length === 0 ? <p className="rv-empty">No weekly outline is available for this roadmap.</p> : <WeekCards weeks={overview.weeks} today={today} />}
  </section>
 </div>;
}
