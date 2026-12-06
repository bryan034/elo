"use client";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { formatLevel } from '@/features/assessment/levels';
import { dayOfMonth, longWeekday, shortDate, weekdayName } from './roadmap-calendar';
import { shortLength } from './roadmap-day';
import type { WeekSkillProjection, WeekSubSkill, WeekSummary, WeekTaskCategory } from './types';
import '@/styles/roadmap-week-overview.css';

type LastWeek = NonNullable<WeekSummary['last_week']>;
type Tone = 'good' | 'bad' | 'flat';
type Delta = { direction: 'up' | 'down' | null; tone: Tone; text: string };

const seenKey = (blockId: string) => `elo:week-overview-shown:${blockId}`;
export function weekOverviewShown(blockId: string): boolean {
 try { return window.localStorage.getItem(seenKey(blockId)) !== null; } catch { return true; }
}
export function markWeekOverviewShown(blockId: string): void {
 try { window.localStorage.setItem(seenKey(blockId), '1'); } catch { return; }
}

const MAX_LEVEL = 10;
const LABEL_SHARE = 0.08;
const categories: Record<WeekTaskCategory, string> = { practice: 'Practice', learn: 'Learning', review: 'Review', project: 'Project', interview_prep: 'Interview prep', other: 'Other' };
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
const percent = (value: number) => `${Math.round(value * 100)}%`;
const share = (value: number, whole: number) => `${Math.min(Math.max(value / whole, 0), 1) * 100}%`;
const weekRange = (start: string, end: string) => start.slice(0, 7) === end.slice(0, 7) ? `${dayOfMonth(start)}–${shortDate(end)}` : `${shortDate(start)} – ${shortDate(end)}`;

function compare(diff: number, show: (size: number) => string, better: 'up' | 'down' | null): Delta {
 if (diff === 0) return { direction: null, tone: 'flat', text: 'No change' };
 const up = diff > 0;
 return { direction: up ? 'up' : 'down', tone: better === null ? 'flat' : up === (better === 'up') ? 'good' : 'bad', text: `${up ? '+' : '−'}${show(Math.abs(diff))}` };
}
const pointsApart = (better: 'up' | 'down') => (value: number, previous: number) => compare(Math.round((value - previous) * 100), size => `${size} pts`, better);

const glance: { key: keyof LastWeek; label: string; show: (value: number) => string; against: (value: number, previous: number) => Delta }[] = [
 { key: 'tasks_completed_rate', label: 'Tasks completed', show: percent, against: pointsApart('up') },
 { key: 'minutes_completed', label: 'Hours of work done', show: shortLength, against: (value, previous) => previous === 0 ? compare(Math.round(value), shortLength, 'up') : compare(Math.round((value - previous) / previous * 100), size => `${size}%`, 'up') },
 { key: 'skill_points', label: 'Skill points gained', show: value => `+${formatLevel(value)}`, against: (value, previous) => compare(Math.round((value - previous) * 10) / 10, formatLevel, 'up') },
 { key: 'rescheduled_rate', label: 'Tasks rescheduled', show: percent, against: pointsApart('down') },
];

function Pill({ delta }: { delta: Delta }) {
 return <span className={`wo-pill ${delta.tone}`} data-direction={delta.direction ?? 'none'}>
  {delta.direction && <svg viewBox="0 0 10 10" aria-hidden="true"><path d={delta.direction === 'up' ? 'M5 1l4.5 8h-9z' : 'M5 9L.5 1h9z'} /></svg>}
  <span>{delta.text}</span>
  {delta.tone !== 'flat' && <span className="rv-vh">{delta.tone === 'good' ? ', better' : ', worse'}</span>}
 </span>;
}

function Card({ id, title, note, className, children }: { id: string; title: string; note?: string; className?: string; children: ReactNode }) {
 return <section className={`rv-card${className ? ` ${className}` : ''}`} aria-labelledby={id}>
  <div className="wo-head"><h2 id={id}>{title}</h2>{note && <span className="wo-small">{note}</span>}</div>
  {children}
 </section>;
}

function Glance({ last }: { last: LastWeek }) {
 return <Card id="wo-glance-h" title="Last week at a glance" note="Compared with the week before. Green means better." className="wo-glance">
  <div className="wo-metrics">{glance.map(({ key, label, show, against }) => {
   const { value, previous } = last[key];
   return <div className="wo-metric" key={key}>
    <span className="wo-small">{label}</span>
    <b>{show(value)}</b>
    {previous !== null && <><Pill delta={against(value, previous)} /><span className="wo-was">was {show(previous)}</span></>}
   </div>;
  })}</div>
 </Card>;
}

function SkillChips({ skills }: { skills: string[] }) {
 const list = useRef<HTMLUListElement>(null);
 const [open, setOpen] = useState(false);
 const [hidden, setHidden] = useState(0);
 useLayoutEffect(() => {
  const element = list.current; if (!element || open) return;
  const measure = () => {
   const chips = Array.from(element.children) as HTMLElement[];
   setHidden(chips.length ? chips.filter(chip => chip.offsetTop > chips[0].offsetTop).length : 0);
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure); observer.observe(element);
  return () => observer.disconnect();
 }, [open, skills]);
 if (!skills.length) return null;
 return <div className="wo-chip-row">
  <ul ref={list} className={`wo-chips${open ? ' open' : ''}`} aria-label="Skills worked on this week">{skills.map(skill => <li key={skill}>{skill}</li>)}</ul>
  {(hidden > 0 || open) && <button type="button" className="wo-more" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Show less' : `Show ${hidden} more`}</button>}
 </div>;
}

function Banner({ summary }: { summary: WeekSummary }) {
 const { planned_minutes: planned, budget_minutes: budget, carried, tasks_total: tasks, study_days: study, rest_days: rest } = summary;
 const brought = Math.min(carried.minutes, planned);
 const fresh = planned - brought;
 const scale = Math.max(budget ?? 0, planned, 1);
 return <section className="rv-card wo-banner" aria-labelledby="wo-focus-h">
  <div>
   <h2 id="wo-focus-h">{summary.focus}</h2>
   <SkillChips skills={summary.skills} />
  </div>
  <div className="wo-hours">
   <p className="wo-planned"><b>{shortLength(planned)}</b> <span>planned</span></p>
   <div className="wo-meter" role="img" aria-label={`${shortLength(brought)} brought over, ${shortLength(fresh)} new${budget ? `, of a ${shortLength(budget)} weekly budget` : ''}`}>
    <i className="carried" style={{ width: share(brought, scale) }} /><i className="new" style={{ width: share(fresh, scale) }} />
   </div>
   {!!budget && <p className="wo-small">{Math.round(planned / budget * 100)}% of your {shortLength(budget)} weekly budget</p>}
   <p className="wo-small">{count(tasks, 'task')} · {count(study, 'day')} · {count(rest, 'rest day')}</p>
  </div>
 </section>;
}

function SkillText({ item, role = false }: { item: WeekSubSkill; role?: boolean }) {
 return <span className="wo-skill-text">
  <b>{item.name}</b> <span>{item.level === null ? 'Not rated' : formatLevel(item.level)}</span>
  {formatLevel(item.gain) !== '0' && <>{' '}<span className="wo-up">+{formatLevel(item.gain)}</span></>}
  {item.target !== null && <> / {formatLevel(item.target)}{role && ' role target'}</>}
 </span>;
}

function LevelBar({ item }: { item: WeekSubSkill }) {
 const now = Math.min(Math.max(item.level ?? 0, 0), MAX_LEVEL);
 const gain = Math.min(Math.max(item.gain, 0), MAX_LEVEL - now);
 return <div className="wo-bar" aria-hidden="true"><i className="now" style={{ width: share(now, MAX_LEVEL) }} /><i className="gain" style={{ width: share(gain, MAX_LEVEL) }} /></div>;
}

function SkillItem({ skill }: { skill: WeekSkillProjection }) {
 const [open, setOpen] = useState(false);
 const subsId = useId();
 return <li className="wo-skill">
  <div className="wo-skill-head">
   {skill.sub_skills.length > 0
    ? <button type="button" className="wo-chev" aria-expanded={open} aria-controls={open ? subsId : undefined} aria-label={`${open ? 'Hide' : 'Show'} ${skill.name} sub-skills`} onClick={() => setOpen(value => !value)}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4" /></svg></button>
    : <span className="wo-chev-gap" aria-hidden="true" />}
   <SkillText item={skill} role />
  </div>
  <LevelBar item={skill} />
  {open && <ul id={subsId} className="wo-subs">{skill.sub_skills.map(sub => <li key={sub.canonical_skill_id ?? sub.name}><SkillText item={sub} /><LevelBar item={sub} /></li>)}</ul>}
 </li>;
}

function Projection({ skills }: { skills: WeekSkillProjection[] }) {
 return <Card id="wo-proj-h" title="If you finish this week" note="Skill level now, the points you’d gain, and your role target.">
  {skills.length === 0 ? <p className="rv-empty">No skills are planned this week.</p> : <ul className="wo-skills">{skills.map(skill => <SkillItem key={skill.gap_id ?? skill.canonical_skill_id ?? skill.name} skill={skill} />)}</ul>}
  <ul className="wo-legend" aria-label="Legend"><li><i className="sw now" />Level now</li><li><i className="sw gain" />Gain this week</li></ul>
 </Card>;
}

function Priorities({ items }: { items: WeekSummary['priorities'] }) {
 const peak = Math.max(...items.map(item => item.new_minutes + item.carried_minutes), 1);
 const prep = items.some(item => item.kind === 'interview_preparation');
 return <Card id="wo-prio-h" title="Prioritised this week" note="Skills ranked by plan priority, with the time each gets.">
  {items.length === 0 ? <p className="rv-empty">No skills are prioritised this week.</p> : <ul className="wo-prio">{items.map((item, index) => {
   const kind = item.kind === 'interview_preparation' ? ' prep' : '';
   return <li key={`${item.name}-${index}`}>
    <span className="wo-name"><span className="wo-rank">{index + 1}</span>{item.name}</span>
    <span className="wo-track" role="img" aria-label={`${item.name}: ${shortLength(item.new_minutes)} new, ${shortLength(item.carried_minutes)} brought over`}>
     <i className={`new${kind}`} style={{ width: share(item.new_minutes, peak) }} /><i className={`carried${kind}`} style={{ width: share(item.carried_minutes, peak) }} />
    </span>
    <b>{shortLength(item.new_minutes + item.carried_minutes)}</b>
   </li>;
  })}</ul>}
  <ul className="wo-legend" aria-label="Legend"><li><i className="sw new" />New</li><li><i className="sw carried" />Brought over</li>{prep && <li><i className="sw prep" />Interview prep</li>}</ul>
 </Card>;
}

function BroughtOver({ carried }: { carried: WeekSummary['carried'] }) {
 return <Card id="wo-carried-h" title="Brought over from last week">
  <p className="wo-big"><b>{count(carried.tasks.length, 'task')}</b><span className="wo-small">{shortLength(carried.minutes)}</span></p>
  {carried.tasks.length === 0 ? <p className="rv-empty">Nothing was brought over.</p> : <ol className="wo-titles">{carried.tasks.map(task => <li key={task.task_id}>{task.title}</li>)}</ol>}
 </Card>;
}

function Added({ added }: { added: WeekSummary['added'] }) {
 const kinds = added.categories.filter(item => item.tasks > 0);
 const total = Math.max(kinds.reduce((sum, item) => sum + item.tasks, 0), 1);
 return <Card id="wo-added-h" title="Added this week">
  <p className="wo-big"><b>{count(added.tasks, 'new task')}</b><span className="wo-small">{shortLength(added.minutes)}</span></p>
  {kinds.length === 0 ? <p className="rv-empty">No new tasks were added.</p> : <>
   <div className="wo-mix" role="img" aria-label={`Task types: ${kinds.map(item => `${categories[item.category]} ${item.tasks}`).join(', ')}`}>{kinds.map(item => <i key={item.category} className={item.category} style={{ width: share(item.tasks, total) }} />)}</div>
   <ul className="wo-legend" aria-label="Legend">{kinds.map(item => <li key={item.category}><i className={`sw ${item.category}`} />{categories[item.category]} {item.tasks}</li>)}</ul>
  </>}
 </Card>;
}

function Trackers({ summary }: { summary: WeekSummary }) {
 const { longest_session_minutes: longest, days_over_limit: over, new_tasks: added } = summary.trackers;
 const limited = summary.daily_limit_minutes !== null;
 const rows: { label: string; value: ReactNode; delta: Delta | null }[] = [
  { label: 'Longest session', value: shortLength(longest.value), delta: longest.previous === null ? null : compare(longest.value - longest.previous, shortLength, 'down') },
  { label: 'Days over your limit', value: limited ? `${over.value} of ${summary.study_days}` : <span className="wo-small">No daily limit set</span>, delta: !limited || over.previous === null ? null : compare(over.value - over.previous, size => count(size, 'day'), 'down') },
  { label: 'New tasks added', value: added.value, delta: added.previous === null ? null : compare(added.value - added.previous, String, null) },
 ];
 return <section className="rv-card wo-trackers" aria-label="Trackers">{rows.map(row => <div className="wo-stat" key={row.label}>
  <span className="wo-small">{row.label}</span><b>{row.value}</b>{row.delta && <Pill delta={row.delta} />}
 </div>)}</section>;
}

function Workload({ days, limit }: { days: WeekSummary['days']; limit: number | null }) {
 const totals = days.map(day => day.new_minutes + day.carried_minutes);
 const peak = Math.max(...totals, 0);
 const heaviest = peak > 0 ? totals.indexOf(peak) : -1;
 const scale = Math.max(peak, limit ?? 0, 1);
 const note = heaviest < 0 ? 'No study time is planned this week.' : `${longWeekday(days[heaviest].date)} is heaviest at ${shortLength(peak)}${limit !== null && peak > limit ? `, ${shortLength(peak - limit)} over your limit` : ''}.`;
 const description = days.map((day, index) => `${weekdayName(day.date)} ${dayOfMonth(day.date)}: ${totals[index] ? shortLength(totals[index]) : 'rest'}${index === heaviest ? ' (heaviest)' : ''}`).join('; ');
 return <Card id="wo-load-h" title="Workload by day" note={note}>
  <div className="wo-plot" style={{ '--wo-days': days.length } as CSSProperties}>
   <div className="wo-area" role="img" aria-label={`Minutes planned per day. ${description}${limit !== null ? `. Daily limit ${shortLength(limit)}` : ''}`}>
    {limit !== null && <div className="wo-limit" style={{ bottom: share(limit, scale) }}><em>Daily limit {shortLength(limit)}</em></div>}
    {days.map((day, index) => <div className={`wo-day${index === heaviest ? ' heavy' : ''}`} key={day.date}>
     <div className="wo-day-top" style={{ bottom: share(totals[index], scale) }}>
      {index === heaviest && <span className="wo-tag">Heaviest</span>}
      <span className={`wo-val${totals[index] ? '' : ' rest'}`}>{totals[index] ? shortLength(totals[index]) : 'Rest'}</span>
     </div>
     {totals[index] > 0 && <div className="wo-stack" style={{ height: share(totals[index], scale) }}>
      {day.new_minutes > 0 && <i className="new" style={{ flexGrow: day.new_minutes }} />}
      {day.carried_minutes > 0 && <i className="carried" style={{ flexGrow: day.carried_minutes }} />}
     </div>}
    </div>)}
   </div>
   <div className="wo-xs">{days.map((day, index) => <span key={day.date} className={totals[index] ? undefined : 'rest'}><b>{weekdayName(day.date)}</b>{dayOfMonth(day.date)}</span>)}</div>
  </div>
  <ul className="wo-legend" aria-label="Legend"><li><i className="sw new" />New this week</li><li><i className="sw carried" />Brought over</li></ul>
 </Card>;
}

const segments = ['to_do', 'not_done', 'rescheduled', 'completed'] as const;
const segmentLabel = { to_do: 'to do', not_done: 'not done', rescheduled: 'rescheduled', completed: 'completed' };

function History({ history }: { history: WeekSummary['history'] }) {
 const hasCurrent = history.some(entry => entry.current);
 const description = history.map((entry, index) => `W${index + 1}${entry.current ? ' (now)' : ''}: ${segments.filter(key => entry[key] > 0).map(key => `${percent(entry[key])} ${segmentLabel[key]}`).join(', ')}`).join('; ');
 return <Card id="wo-hist-h" title="How each week went" note="Share of planned tasks.">
  {history.length === 0 ? <p className="rv-empty">No earlier weeks to compare yet.</p> : <div className="wo-history" style={{ '--wo-weeks': history.length } as CSSProperties}>
   <div className="wo-hist" role="img" aria-label={`Share of planned tasks per week. ${description}`}>{history.map(entry => <div className={`wo-col${entry.current ? ' cur' : ''}`} key={entry.week_start}>
    {segments.filter(key => entry[key] > 0).map(key => <i key={key} className={key} style={{ height: `${entry[key] * 100}%` }}>{entry[key] >= LABEL_SHARE && percent(entry[key])}</i>)}
   </div>)}</div>
   <div className="wo-hx">{history.map((entry, index) => <span key={entry.week_start} className={entry.current ? 'cur' : undefined}><b>W{index + 1}</b>{entry.current && 'now'}</span>)}</div>
  </div>}
  <ul className="wo-legend" aria-label="Legend"><li><i className="sw completed" />Completed</li><li><i className="sw rescheduled" />Rescheduled</li><li><i className="sw not_done" />Not done</li>{hasCurrent && <li><i className="sw to_do" />To do</li>}</ul>
 </Card>;
}

export function WeekOverview({ summary }: { summary: WeekSummary | null | undefined }) {
 if (!summary) return <section className="rv-card" aria-labelledby="wo-empty-h"><h2 id="wo-empty-h">Week overview</h2><p className="rv-empty">Your week overview appears once a week is planned.</p></section>;
 return <div className="wo">
  <h2 className="wo-week">Week of {weekRange(summary.start_date, summary.end_date)}</h2>
  {summary.last_week && <Glance last={summary.last_week} />}
  <Banner summary={summary} />
  <Projection skills={summary.skills_projection} />
  <Priorities items={summary.priorities} />
  <div className="wo-trio">
   <BroughtOver carried={summary.carried} />
   <Added added={summary.added} />
   <Trackers summary={summary} />
  </div>
  <Workload days={summary.days} limit={summary.daily_limit_minutes} />
  <History history={summary.history} />
 </div>;
}
