"use client";
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { shortDate } from './roadmap-calendar';
import type { ExpectationStatus, OverviewKind, PlanOverview, StudyTimeChange } from './types';
import '@/styles/roadmap-overview.css';

type Expectation = PlanOverview['expectations'][number];
type SyllabusRow = PlanOverview['syllabus'][number];
type Week = PlanOverview['weeks'][number];

const TABLE_ROWS = 5;
const PRIORITISED_ROWS = 4;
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
const level = (value: number) => String(Number(value.toFixed(1)));
const clock = (minutes: number) => {
 const total = Math.max(0, Math.round(minutes)); const hours = Math.floor(total / 60); const rest = total % 60;
 return hours ? (rest ? `${hours}h ${rest}m` : `${hours}h`) : `${rest}m`;
};
const hoursOf = (minutes: number) => minutes < 60 ? `${Math.round(minutes)}m` : `${Number((minutes / 60).toFixed(1))}h`;
const taskCount = (done: number, total: number) => `${done} of ${total} ${total === 1 ? 'task' : 'tasks'} done`;
const weekRange = (first: number, last: number) => first === last ? `week ${first + 1}` : `weeks ${first + 1}–${last + 1}`;
const tone = (status: ExpectationStatus, kind?: OverviewKind) => status === 'on_track' ? (kind === 'interview_preparation' ? 'prep' : 'core') : status;

function TimeSummary({ overview, openSettings }: { overview: PlanOverview; openSettings: (change?: StudyTimeChange) => void }) {
 const { time, readiness, target_date: target } = overview;
 const by = target ? shortDate(target) : 'your target date';
 const ready = percent(readiness);
 const recommended = time.recommended_minutes_per_day;
 const ring = <span className="ov-ring" aria-hidden="true" style={{ '--ov-ready': ready } as CSSProperties}><i>{ready}</i></span>;
 if (time.shortfall_minutes <= 0) {
  return <section className="ov-time ok" aria-labelledby="ov-time-h">
   {ring}
   <div><h2 id="ov-time-h">Your study time covers the plan</h2><p>{clock(time.budget_minutes_per_day)} a day is enough to reach your target by {by}.</p></div>
  </section>;
 }
 const extra = recommended === null ? 0 : Math.max(recommended - time.budget_minutes_per_day, 0);
 const filled = recommended ? percent(time.budget_minutes_per_day / recommended) : '100%';
 return <section className="ov-time" aria-labelledby="ov-time-h">
  <div className="ov-time-top">
   <div><h2 id="ov-time-h">More study time would help</h2><p>Your current plan reaches about {ready} of the target by {by}.</p></div>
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

function Syllabus({ overview, today }: { overview: PlanOverview; today: string }) {
 const { weeks, syllabus } = overview;
 const rows = syllabus.filter(row => row.first_week <= row.last_week && row.last_week >= 0 && row.first_week < weeks.length);
 const nowIndex = weeks.findIndex(week => week.start_date <= today && today <= week.end_date);
 const interview = overview.interview_date ? weeks.findIndex(week => week.start_date <= overview.interview_date! && overview.interview_date! <= week.end_date) : -1;
 const span = weeks.length ? `${shortDate(weeks[0].start_date)} – ${shortDate(weeks[weeks.length - 1].end_date)}` : '';
 return <section className="rv-card" aria-labelledby="ov-syl-h">
  <div className="ov-head"><h2 id="ov-syl-h">Syllabus</h2>{span && <span className="ov-small">{span}</span>}</div>
  {rows.length === 0 || weeks.length === 0 ? <p className="rv-empty">No syllabus is available for this roadmap.</p> : <>
   <div className="ov-gantt-scroll" role="region" aria-label="Syllabus by week" tabIndex={0}>
    <div className="ov-gantt" style={{ '--ov-weeks': weeks.length } as CSSProperties}>
     <div className="ov-g-line ov-g-head" aria-hidden="true">
      <span />
      {weeks.map((week, index) => <span key={week.week_start} className={index === nowIndex ? 'now' : undefined} title={`${shortDate(week.start_date)} – ${shortDate(week.end_date)}`}>{index === interview ? '◆' : `W${index + 1}`}</span>)}
     </div>
     <ul className="ov-g-rows">{rows.map(row => <GanttRow key={row.gap_id} row={row} weeks={weeks} nowIndex={nowIndex} interview={interview} />)}</ul>
    </div>
   </div>
   <ul className="ov-legend" aria-label="Legend">
    <li><i className="sw core" />Job skill</li><li><i className="sw prep" />Interview prep</li><li><i className="sw at_risk" />At risk</li><li><i className="sw behind" />Behind</li>
    {nowIndex >= 0 && <li><i className="sw now" />This week</li>}
    {interview >= 0 && <li><span aria-hidden="true">◆ </span>Interview {shortDate(overview.interview_date!)}</li>}
   </ul>
  </>}
 </section>;
}

function GanttRow({ row, weeks, nowIndex, interview }: { row: SyllabusRow; weeks: Week[]; nowIndex: number; interview: number }) {
 const first = Math.max(row.first_week, 0); const last = Math.min(row.last_week, weeks.length - 1);
 const dates = `${shortDate(weeks[first].start_date)} – ${shortDate(weeks[last].end_date)}`;
 const kind = row.kind ? `${kindLabel[row.kind]}. ` : '';
 return <li className="ov-g-line ov-g-row">
  <span className="ov-g-name" style={{ gridColumn: 1 }} title={row.name}>{row.name}</span>
  {weeks.map((week, index) => <i key={week.week_start} className={`ov-g-cell${index === nowIndex ? ' now' : ''}${index === interview ? ' interview' : ''}`} style={{ gridColumn: index + 2 }} aria-hidden="true" />)}
  <span className={`ov-g-bar ${tone(row.status, row.kind)}`} role="img" style={{ gridColumn: `${first + 2} / ${last + 3}` }} aria-label={`${row.name}: ${weekRange(first, last)} (${dates}). ${kind}${statusLabel[row.status]}.`} />
 </li>;
}

function Prioritised({ expectations }: { expectations: Expectation[] }) {
 const top = [...expectations].sort((a, b) => a.priority - b.priority).slice(0, PRIORITISED_ROWS);
 const peak = Math.max(...top.map(item => item.planned_minutes), 1);
 return <section className="rv-card" aria-labelledby="ov-pri-h">
  <h2 id="ov-pri-h">Prioritised in this plan</h2>
  {top.length === 0 ? <p className="rv-empty">No skills are prioritised yet.</p> : <ul className="ov-bars">{top.map(item => <li key={item.gap_id}>
   <span className="ov-bar-name">{item.name}</span>
   <span className="ov-track" aria-hidden="true"><i className={tone('on_track', item.kind)} style={{ width: `${Math.max(item.planned_minutes / peak, 0.03) * 100}%` }} /></span>
   <b>{hoursOf(item.planned_minutes)}</b>
  </li>)}</ul>}
 </section>;
}

function Behind({ expectations, target }: { expectations: Expectation[]; target: string | null }) {
 const behind = expectations.filter(item => item.status !== 'on_track').sort((a, b) => a.coverage - b.coverage);
 return <section className="rv-card" aria-labelledby="ov-behind-h">
  <h2 id="ov-behind-h">Likely to fall behind</h2>
  {behind.length === 0 ? <p className="rv-empty">Nothing looks likely to fall behind at your current pace.</p> : <>
   <ul className="ov-bars">{behind.map(item => <li key={item.gap_id}>
    <span className="ov-bar-name">{item.name}<small>{statusLabel[item.status]}</small></span>
    <span className="ov-track" aria-hidden="true"><i className={item.status} style={{ width: percent(item.coverage) }} /></span>
    <b>{percent(item.coverage)}</b>
   </li>)}</ul>
   <p className="ov-small">% of target reached by {target ? shortDate(target) : 'your target date'} at current pace</p>
  </>}
 </section>;
}

function SkillsTable({ expectations, target }: { expectations: Expectation[]; target: string | null }) {
 const [all, setAll] = useState(false);
 const sorted = [...expectations].sort((a, b) => a.coverage - b.coverage || a.priority - b.priority);
 const shown = all ? sorted : sorted.slice(0, TABLE_ROWS);
 return <section className="rv-card" aria-labelledby="ov-skills-h">
  <h2 id="ov-skills-h">What you can reach{target ? ` by ${shortDate(target)}` : ''}</h2>
  {sorted.length === 0 ? <p className="rv-empty">Skill targets are not available for this roadmap.</p> : <>
   <div className="ov-table-scroll">
    <table className="ov-table">
     <caption className="visually-hidden">Skill levels from 0 to 10, now and projected at your target date</caption>
     <thead><tr><th scope="col">Skill</th><th scope="col">Now</th><th scope="col">Target</th><th scope="col">Projected</th><th scope="col">Hours left</th><th scope="col">Status</th></tr></thead>
     <tbody>{shown.map(item => <tr key={item.gap_id}>
      <th scope="row">{item.name}</th>
      <td>{item.baseline === null ? '–' : level(item.baseline)}</td>
      <td>{item.target === null ? '–' : level(item.target)}</td>
      <td><span className="ov-mini" aria-hidden="true"><i className={item.status} style={{ width: percent(item.coverage) }} /></span> {item.projected === null ? percent(item.coverage) : level(item.projected)}</td>
      <td>{hoursOf(item.needed_minutes)}</td>
      <td><span className={`ov-chip ${item.status}`}>{statusLabel[item.status]}</span></td>
     </tr>)}</tbody>
    </table>
   </div>
   {sorted.length > TABLE_ROWS && <button type="button" className="rv-btn sm" aria-expanded={all} onClick={() => setAll(open => !open)}>{all ? 'Show fewer skills' : `Show all ${sorted.length} skills`}</button>}
  </>}
 </section>;
}

function WeekChart({ weeks, today }: { weeks: Week[]; today: string }) {
 const [active, setActive] = useState<number | null>(null);
 const box = useRef<HTMLDivElement>(null);
 const id = useId();
 useEffect(() => {
  if (active === null) return;
  const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setActive(null); };
  document.addEventListener('pointerdown', away);
  return () => document.removeEventListener('pointerdown', away);
 }, [active]);
 const peak = Math.max(...weeks.map(week => week.minutes), 1);
 const leave = (index: number) => setActive(current => current === index ? null : current);
 return <div className="ov-chart" ref={box} onKeyDown={event => { if (event.key === 'Escape') setActive(null); }}>
  <div className="ov-chart-scroll">
   <ol className="ov-cols">{weeks.map((week, index) => {
    const now = week.start_date <= today && today <= week.end_date;
    const popup = `${id}-${index}`;
    return <li key={week.week_start} className={`ov-col${week.planned ? '' : ' outline'}${now ? ' now' : ''}`}>
     <button type="button" className="ov-col-btn" aria-describedby={active === index ? popup : undefined} aria-current={now ? 'date' : undefined}
      aria-label={`Week ${index + 1}, ${shortDate(week.start_date)} to ${shortDate(week.end_date)}: ${week.topic}. ${week.minutes > 0 ? hoursOf(week.minutes) : 'No study time'}${week.planned ? '' : ', outline only'}${now ? ', this week' : ''}`}
      onMouseEnter={() => setActive(index)} onMouseLeave={() => leave(index)} onFocus={() => setActive(index)} onBlur={() => leave(index)} onClick={() => setActive(index)}>
      <span className="ov-col-hours" aria-hidden="true">{week.minutes > 0 ? hoursOf(week.minutes) : '–'}</span>
      <span className="ov-col-plot" aria-hidden="true"><i style={{ height: week.minutes > 0 ? `${Math.max(week.minutes / peak, 0.03) * 100}%` : 0 }} /></span>
      <span className="ov-col-week" aria-hidden="true">W{index + 1}</span>
      <span className="ov-col-topic" aria-hidden="true">{week.topic}</span>
     </button>
     {active === index && <div role="tooltip" id={popup} className={`ov-pop${index >= weeks.length / 2 ? ' end' : ''}`}>
      <strong>{shortDate(week.start_date)} – {shortDate(week.end_date)}</strong>
      <span>{week.objective}</span>
      {week.expected_outcome && <span className="ov-pop-sub">{week.expected_outcome}</span>}
      <span className="ov-pop-meta">{week.planned ? (week.tasks_total > 0 ? taskCount(week.tasks_completed, week.tasks_total) : 'Tasks planned') : 'Outline only'}{week.milestone_name && ` · ${week.milestone_name}`}</span>
     </div>}
    </li>;
   })}</ol>
  </div>
 </div>;
}

export function Overview({ overview, today, openSettings }: { overview: PlanOverview | null | undefined; today: string; openSettings: (change?: StudyTimeChange) => void }) {
 if (!overview) return <section className="rv-card ov-empty" aria-labelledby="ov-empty-h"><h2 id="ov-empty-h">Overview</h2><p className="rv-empty" style={{ margin: 0 }}>Your overview appears once your roadmap and its first week are ready.</p></section>;
 return <div className="ov">
  <TimeSummary overview={overview} openSettings={openSettings} />
  <Syllabus overview={overview} today={today} />
  <div className="ov-pair">
   <Prioritised expectations={overview.expectations} />
   <Behind expectations={overview.expectations} target={overview.target_date} />
  </div>
  <SkillsTable expectations={overview.expectations} target={overview.target_date} />
  <section className="rv-card" aria-labelledby="ov-weeks-h">
   <div className="ov-head"><h2 id="ov-weeks-h">Week by week</h2><span className="ov-small">Study time per week. Select a week for detail.</span></div>
   {overview.weeks.length === 0 ? <p className="rv-empty">No weekly outline is available for this roadmap.</p> : <WeekChart weeks={overview.weeks} today={today} />}
  </section>
 </div>;
}
