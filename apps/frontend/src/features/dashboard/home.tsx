"use client";
import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { usePhoneLayout } from '@/components/ui/use-phone-layout';
import { Icon } from '@/components/ui/icon';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { useBanner } from '@/components/ui/banner';
import { announceInputsChanged, useComparison, withSavedEvaluation } from '@/features/assessment/comparison';
import { AccountPanel } from '@/features/profile/account-panel';
import { goalSkillLevel, skillImportance } from '@/features/career/career-overview';
import { useProfile } from '@/features/profile/profile-provider';
import { milestoneLockLabel, weekLock, weekRuns, type WeekLock } from '@/features/roadmap/roadmap-day';
import type { Workspace } from '@/features/roadmap/types';
import { roadmapApi } from '@/lib/api/roadmap';
import type { CurrentGoal } from '@/lib/api/career';
import { loadGoal, loadRoadmap, loadSkills, useSection, type Section, type SkillsSummary } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';
import { formatDayMonthYear } from '@/lib/format';
import { startSessionTimer } from '@/features/roadmap/task-timer';
import { PhoneToday, sessionHref, sessionTime } from './phone-today';
import { daysBetween, duration, homeSessions, hours, longDay, monthTicks, nextCheckpoint, orderedCheckpoints, planWeek, plural, shortDate, timeline, todayPlan, weekDays, weekPace, type HomeSession } from './home-data';
import '@/styles/workspace-pages.css';
import './home-phone.css';

type Flag = boolean | 'loading' | 'error';
export type StopState = 'done' | 'next' | 'later' | 'checking' | 'unavailable';
const flag = <T,>(section: Section<T>, test: (data: T) => boolean): Flag => section.status === 'ready' ? test(section.data) : section.status;

const stops = [
 { name: 'Background', href: '/profile', x: 5, y: 88 },
 { name: 'Career Goal', href: '/career-goal', x: 21, y: 68 },
 { name: 'Skills Profile', href: '/cv', x: 37, y: 48 },
 { name: 'Skill evaluation', href: '/career-goal', x: 53, y: 28 },
 { name: 'Roadmap', href: '/roadmap', x: 69, y: 8 },
];
const stateWords: Record<StopState, string> = { done: 'Done', next: 'Up next', later: 'Later', checking: 'Checking', unavailable: 'Not available' };

export function journeyStates(flags: Flag[]): StopState[] {
 const settled = flags.every(value => value !== 'loading');
 const next = settled && !flags.includes('error') ? flags.indexOf(false) : -1;
 return flags.map((value, index) => value === true ? 'done' : value === 'loading' ? 'checking' : value === 'error' ? 'unavailable' : index === next ? 'next' : settled ? 'later' : 'checking');
}

function Unavailable({ message, retry, label }: { message: string; retry: () => void; label: string }) {
 return <div className="ws-error" role="alert"><p>{message}</p><button type="button" className="ws-mini" onClick={retry}>Retry {label}</button></div>;
}

type Step = { when: string; title: string; chips: string[]; go: string; href: string; after: string };

function SetupPath({ states }: { states: StopState[] }) {
 const done = states.filter(state => state === 'done').length;
 return <div className="ws-hero-path">
  <div className="ws-tl-top is-end">{!states.includes('unavailable') && <span>{done} of {stops.length} steps done</span>}</div>
  <div className="ws-journey">
   <svg className="ws-journey-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {stops.slice(1).map((stop, index) => { const from = stops[index], walked = states[index] === 'done' && (states[index + 1] === 'done' || states[index + 1] === 'next');
     return <line key={stop.name} className={walked ? 'is-walked' : ''} x1={from.x} y1={from.y} x2={stop.x} y2={stop.y} vectorEffect="non-scaling-stroke"/>; })}
   </svg>
   <ol aria-label="Setup steps">
    {stops.map((stop, index) => <li key={stop.name} className={`ws-stop is-${states[index]}`} style={{ left: `${stop.x}%`, top: `${stop.y}%` }}>
     <Link href={index === 0 && states[index] === 'next' ? '/profile/edit' : stop.href} aria-current={states[index] === 'next' ? 'step' : undefined}><span className="ws-stop-node">{states[index] === 'done' && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 8.4 2.6 2.6L12 5.4"/></svg>}</span><span className="ws-stop-text"><strong>{stop.name}</strong><small>{stateWords[states[index]]}</small></span></Link>
    </li>)}
   </ol>
  </div>
 </div>;
}

const checkpointHref = (date: string) => `/roadmap?view=day&date=${date}`;

function RoadmapTimeline({ planner, today, sessions, lockedWeek }: { planner: NonNullable<Workspace['planner']>; today: string; sessions: HomeSession[]; lockedWeek: WeekLock }) {
 const plan = planner.active!, target = planner.config.target_date ?? planner.runway.resolved.target_date;
 const line = useMemo(() => timeline(plan.milestones, sessions, today, target), [plan, sessions, today, target]);
 const weeks = planner.runway.calendar?.weeks;
 const week = planWeek(planner.active?.first_planning_week ?? planner.runway.resolved.start_date, today, weeks);
 const end = target ?? line.rows[line.rows.length - 1]?.end ?? today;
 const passed = line.rows.filter(row => row.end < today).length;
 const upcoming = line.rows.map((row, index) => ({ row, index })).filter(({ row }) => row.end >= today).slice(0, 4);
 const cls = (index: number) => index <= passed ? 's1' : index === passed + 1 ? 's2' : 's3';
 const lockRuns = weekRuns(upcoming.map(({ row }) => !row.title.trim() && lockedWeek(row.start) !== null ? 1 : null));
 const checkpointsOnlyLocked = !lockRuns.length && upcoming.some(({ row }) => row.checkpoints.some(item => lockedWeek(item.date) !== null));
 return <div className="ws-hero-path">
  <div className="ws-tl-top"><span><b>Today</b> {longDay(today)}</span>{week && weeks ? <span>Week {week} of {weeks}</span> : <span/>}<span><b>Target</b> {formatDayMonthYear(end)}</span></div>
  {line.rows.length > 0 ? <>
   <div className="ws-tl-bar" role="img" aria-label={`Timeline of ${plural(line.rows.length, 'milestone')}${line.buffer ? ` and a ${plural(line.buffer, 'day')} buffer before the target` : ''}`}>
    {line.rows.map((row, index) => <i key={row.id} className={cls(index)} style={{ flex: row.days }}/>)}
    {line.buffer > 0 && <i className="sb" style={{ flex: line.buffer }}/>}
   </div>
   <div className="ws-tl-months" aria-hidden="true">{monthTicks(today, end).map((name, index) => <span key={index}>{name}</span>)}</div>
   <div className="ws-tl-cards">{upcoming.map(({ row, index }, position) => {
    const run = lockRuns.find(item => item.from <= position && position <= item.to);
    if (run) return position === run.from && <PipPlanLock key={row.id} className="ws-tl-lock" label={milestoneLockLabel(index + 1, upcoming[run.to].index + 1)} style={{ '--ws-tl-span': run.to - run.from + 1 } as CSSProperties}/>;
    const primary = row.checkpoints.find(item => !item.reached_at && item.date >= today) ?? row.checkpoints.at(-1);
    const visibleCheckpoints = row.checkpoints.filter(item => lockedWeek(item.date) === null && item.title.trim());
    const primaryOpen = primary && visibleCheckpoints.includes(primary);
    const summary = <>
     <div className="ws-tl-head"><span className={`num${cls(index) === 's2' ? ' n2' : cls(index) === 's3' ? ' n3' : ''}`}>{index + 1}</span><span className="meta">{row.started && row.total ? `${row.done} of ${plural(row.total, 'session')}` : row.started ? hours(row.minutes) : row.startsIn > 0 ? `Starts in ${plural(row.startsIn, 'day')}` : hours(row.minutes)}</span></div>
     <b>{row.title}</b><span className="dates">{shortDate(row.start)} – {shortDate(row.end)}</span>
    </>;
    return <div key={row.id} className={`ws-tl-card${row.id === line.current ? ' now' : ''}`}>
     {primaryOpen ?
      <Link className="ws-tl-summary" href={checkpointHref(primary.date)} aria-label={`${row.title}: open checkpoint on ${shortDate(primary.date)} in Today`}>{summary}</Link> :
      <div className="ws-tl-summary">{summary}</div>}
     {visibleCheckpoints.length > 0 && <div className="ws-cps" role="group" aria-label={`${visibleCheckpoints.filter(item => item.reached_at).length} of ${visibleCheckpoints.length} checkpoints reached`}>
      {visibleCheckpoints.map(item => <Link key={item.key} className={`ws-cp${item.reached_at ? ' on' : ''}`} href={checkpointHref(item.date)} aria-label={`${item.title}, ${shortDate(item.date)}${item.reached_at ? ', reached' : ''}`} title={item.title}/>)}
     </div>}
    </div>;
   })}
    {checkpointsOnlyLocked && <PipPlanLock className="ws-tl-lock is-row" label="Roadmap checkpoint details require Premium"/>}
   </div>
  </> : <p className="ws-sub" style={{ color: '#94a3b8' }}>Your roadmap has no milestones yet.</p>}
 </div>;
}

function NextStep({ step }: { step: Step }) {
 return <div className="ws-hero-next" data-tour="home-next"><div className="ws-next">
  <div className="ws-next-top"><span className="when">{step.when}</span></div>
  <h2>{step.title}</h2>
  {step.chips.length > 0 && <div className="ws-chips">{step.chips.map(chip => <span key={chip} className="ws-chip sm">{chip}</span>)}</div>}
  <div className="ws-actions"><Link className="ws-btn primary" href={step.href}>{step.go}</Link></div>
 </div><p className="ws-after">{step.after}</p></div>;
}

const Tick = () => <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 8.4 2.6 2.6L12 5.4"/></svg>;
const backlogHref = '/roadmap?view=day';

export function TodayCard({ section, retry, sessions, workspace, reload, show, phone }: {
 section: Section<Workspace>; retry: () => void; sessions: HomeSession[]; workspace: Workspace | null;
 reload: (saved?: Workspace) => void; show: (message: string, tone?: 'success' | 'error') => void; phone?: boolean;
}) {
 const { token } = useProfile();
 const planner = workspace?.planner ?? null;
 const today = planner?.runway.resolved.today;
 const day = useMemo(() => today ? todayPlan(sessions, today, phone ? 'time' : 'unfinished') : null, [sessions, today, phone]);
 const [pending, setPending] = useState<Record<string, boolean>>({});
 const writes = useRef(Promise.resolve());
 const version = useRef(0);
 const [error, setError] = useState<{ sessionId: string; done: boolean; message: string } | null>(null);
 const errorId = useId();
 const failure = useRef<HTMLDivElement>(null);
 useEffect(() => {
  if (phone && error) failure.current?.scrollIntoView({ block: 'nearest' });
 }, [phone, error]);
 const commands = useRef(new Map<string, { key: string; id: string }>());
 function toggle(session: HomeSession) {
  if (!token || !session.taskId || !workspace || session.id in pending) return;
  setPending(current => ({ ...current, [session.id]: !session.done }));
  setError(null);
  writes.current = writes.current.then(async () => {
   const expected = Math.max(workspace.version, version.current);
   const status = session.done ? 'not_started' : 'completed';
   const key = `${expected}:${session.taskId}:${status}`;
   const previous = commands.current.get(session.id);
   const id = previous?.key === key ? previous.id : crypto.randomUUID();
   commands.current.set(session.id, { key, id });
   try {
    const saved = await roadmapApi<Workspace>('/planner/tasks/status', token, { expected_version: expected, mutation_id: id, task_id: session.taskId, session_id: session.id, status });
    commands.current.delete(session.id);
    if (saved.planner) version.current = saved.version;
    reload(saved);
    show(session.done ? 'Marked as not done' : 'Marked as done');
    announceInputsChanged();
   } catch (cause) {
    const message = errorText(cause, phone ? 'Couldn’t save this change.' : 'This could not be saved. Try again.');
    if (message) {
     setError({ sessionId: session.id, done: session.done, message });
     show('Task status couldn’t be saved.', 'error');
    }
    if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) {
     commands.current.delete(session.id);
     reload();
    }
   } finally {
    setPending(current => { const next = { ...current }; delete next[session.id]; return next; });
   }
  });
 }
 const upcoming = day?.items.find(item => !item.done);
 const featured = phone && planner?.active ? upcoming : undefined;
 const controls = (item: HomeSession) => {
  const checked = pending[item.id] ?? item.done;
  const failed = error?.sessionId === item.id && error.done === item.done;
  return <>
   <button type="button" role="checkbox" className="ws-check" aria-checked={checked} aria-busy={item.id in pending} aria-label={item.title} aria-describedby={failed ? errorId : undefined}
    disabled={item.id in pending || !item.taskId} onClick={() => void toggle(item)}>{checked && <Tick/>}</button>
   {failed && <div className="phone-save-error" ref={failure}>
    <span role="alert" id={errorId}>{error.message}</span>
    <button type="button" aria-label={`Retry saving ${item.title}`} onClick={() => void toggle(item)}>Retry</button>
   </div>}
  </>;
 };
 const tasks = day && day.items.length > (featured ? 1 : 0) && <ul className="ws-todo" aria-label="Today’s tasks">{day.items.map(item => {
  if (item === featured) return null;
  const time = phone ? sessionTime(item.startTime, planner?.config.time_format) : item.startTime;
  const body = <>
   <span className="t">{item.title}</span>
   <span className="ws-todo-meta">
    {time && <span>{time}</span>}
    <span className="task-duration">{duration(item.minutes)}</span>
    {item.skills.slice(0, 2).map(name => <span key={name} className="ws-pill have">{name}</span>)}
   </span>
  </>;
  return <li key={item.id} className={item.done ? 'done' : undefined}>
   {controls(item)}
   <Link className="ws-todo-body" href={sessionHref(item)}>{body}{phone && <Icon name="chevron"/>}</Link>
   {!phone && item === upcoming && <Link className="ws-mini solid" href={sessionHref(item)} onNavigate={() => startSessionTimer(item.id)}>Start session</Link>}
  </li>;
 })}</ul>;
 if (phone && planner?.active && day) return <PhoneToday planner={planner} day={day} session={featured} controls={featured && controls(featured)}>{tasks}</PhoneToday>;
 const next = day?.next;
 const nextLine = next ? <span className="ws-sub">Next: <b>{next.title}</b>, {shortDate(next.date)}{next.startTime ? `, ${next.startTime}` : ''}</span> : null;
 return <article className="ws-card" aria-labelledby="home-today-title" data-tour="home-today">
  <div className="ws-k"><span id="home-today-title">Today{today ? ` · ${shortDate(today)}` : ''}</span>{planner?.active && <Link href={backlogHref}>Open Roadmap</Link>}</div>
  {section.status === 'loading' && <CardSkeleton label="Loading today’s tasks…"/>}
  {section.status === 'error' && <Unavailable message={section.message} retry={retry} label="roadmap"/>}
  {section.status === 'ready' && !planner?.active && <>
   <h3>Your daily tasks appear here</h3>
   <p className="ws-sub">When your first week is ready, you can start a session here and tick it off when you finish.</p>
  </>}
  {planner?.active && day && (!day.items.length ? <div className="ws-daydone rest">
   <h3>Rest day</h3>
   <span className="ws-sub">Nothing is planned for today.</span>
   {nextLine}
  </div> : day.done === day.items.length ? <><div className="ws-daydone" role="status">
   <span className="ws-okdot" aria-hidden="true"><Tick/></span>
   <h3>You’re done for today</h3>
   <span className="ws-sub">{day.done} of {plural(day.items.length, 'task')} · {duration(day.doneMinutes)} studied</span>
   {nextLine}
  </div>{tasks}</> : <>
   <div className="ws-today-top"><div className="ws-big">{day.done}<small>of {day.items.length} done</small></div><span className="ws-sub">{duration(day.minutes)} planned</span></div>
   <div className="ws-track" role="progressbar" aria-label="Today’s tasks done" aria-valuemin={0} aria-valuemax={day.items.length} aria-valuenow={day.done}><i style={{ width: `${day.done / day.items.length * 100}%` }}/></div>
   {tasks}
  </>)}
 </article>;
}

function PaceCard({ section, retry, sessions, compact }: { compact: boolean; section: Section<Workspace>; retry: () => void; sessions: HomeSession[] }) {
 const planner = section.status === 'ready' ? section.data.planner : null;
 const today = planner?.runway.resolved.today;
 const pace = useMemo(() => planner?.active && today ? weekPace(sessions, today) : null, [planner, sessions, today]);
 const strip = today ? weekDays(sessions, today) : [];
 if (compact && pace && pace.total) return <section className="phone-week">
  <Link href="/roadmap?view=progress"><h2>This week</h2><span>{pace.done} of {plural(pace.total, 'session')} <Icon name="chevron"/></span></Link>
  <div className="ws-track"><i style={{ width: `${pace.done / pace.total * 100}%` }}/></div>
  {pace.backlog.count > 0 && <Link href={backlogHref}>{plural(pace.backlog.count, 'session')} in backlog <Icon name="chevron"/></Link>}
 </section>;
 const badge = pace && (pace.status === 'behind' ? <span className="ws-pill soon">{pace.backlog.count} behind</span> : <span className="ws-pill ok">{pace.status === 'ahead' ? 'Ahead' : 'On target'}</span>);
 return <article className="ws-card" aria-labelledby="home-pace-title">
  <div className="ws-k"><span id="home-pace-title">This week</span>{badge}</div>
  {section.status === 'loading' && <CardSkeleton label="Loading your week…"/>}
  {section.status === 'error' && <Unavailable message={section.message} retry={retry} label="roadmap"/>}
  {section.status === 'ready' && !pace && <p className="ws-sub">Your weekly progress will appear here when you have a study schedule.</p>}
  {pace && strip.length > 0 && <>
   {pace.total ? <div className="ws-big">{pace.done}<small>of {plural(pace.total, 'session')} done</small></div> : <h3>No sessions this week</h3>}
   {pace.total > 0 && <div className="ws-track" role="progressbar" aria-label="Sessions done this week" aria-valuemin={0} aria-valuemax={pace.total} aria-valuenow={pace.done}><i style={{ width: `${pace.done / pace.total * 100}%` }}/></div>}
   <div className="ws-week" role="img" aria-label={`${shortDate(strip[0].date)} to ${shortDate(strip[6].date)}: ${strip.filter(day => day.state === 'missed').length} days with missed sessions`}>{strip.map(day => <span key={day.date} className={`ws-day${day.today ? ' today' : ''}${day.state === 'none' ? '' : ` ${day.state === 'planned' ? 'has' : day.state}`}`}><b>{day.letter}</b><i/></span>)}</div>
   <span className="ws-sub">{pace.total ? `${duration(pace.doneMinutes)} of ${duration(pace.minutes)} studied, ${shortDate(strip[0].date)} to ${shortDate(strip[6].date)}` : pace.next ? `Your next session is ${shortDate(pace.next.date)}.` : 'Nothing else is planned yet.'}</span>
   {pace.backlog.count > 0 ? <div className="ws-backlog">
    <h3>{plural(pace.backlog.count, 'session')} in your backlog</h3>
    <span className="ws-sub">Missed since {shortDate(pace.backlog.since!)} · {duration(pace.backlog.minutes)} in total</span>
    <Link className="ws-mini solid" href={backlogHref}>Reschedule in roadmap</Link>
   </div> : <span className="ws-sub">{pace.status === 'ahead' ? 'You’re ahead of plan this week.' : 'Nothing to catch up on.'}</span>}
  </>}
 </article>;
}

function RoadmapCard({ section, retry, sessions, lockedWeek }: { section: Section<Workspace>; retry: () => void; sessions: HomeSession[]; lockedWeek: WeekLock }) {
 const planner = section.status === 'ready' ? section.data.planner : null;
 const plan = planner?.active ?? null;
 const target = planner?.config.target_date ?? planner?.runway.resolved.target_date ?? null;
 const today = planner?.runway.resolved.today;
 const days = target && today ? Math.max(0, daysBetween(today, target)) : null;
 const weeks = planner?.runway.calendar?.weeks ?? null;
 const start = plan?.first_planning_week ?? planner?.runway.resolved.start_date ?? null;
 const week = start && today ? planWeek(start, today, weeks) : null;
 const checkpoint = plan && today ? nextCheckpoint(plan.milestones, sessions, today) : null;
 const span = start && target ? Math.max(1, daysBetween(start, target)) : 1;
 const marks = plan && start && target ? orderedCheckpoints(plan.milestones).map(row => ({ ...row, at: Math.min(100, Math.max(0, daysBetween(start, row.checkpoint.date) / span * 100)) })) : [];
 const nextLocked = !!checkpoint && lockedWeek(checkpoint.date) !== null;
 const checkpointSummary = checkpoint && !nextLocked && checkpoint.title.trim() && <>
  <div className="ws-k" style={{ color: 'var(--ws-mint-ink)' }}>Next checkpoint {checkpoint.number} <span className="ws-pill soon">{checkpoint.days <= 0 ? 'Due' : `In ${plural(checkpoint.days, 'day')}`}</span></div>
  <h3>{checkpoint.title}</h3>
  <span className="ws-sub">{shortDate(checkpoint.date)}, {checkpoint.milestone.title}</span>
  {checkpoint.total > 0 && <><div className="ws-track" role="progressbar" aria-label="Milestone progress" aria-valuemin={0} aria-valuemax={checkpoint.total} aria-valuenow={checkpoint.done}><i style={{ width: `${checkpoint.done / checkpoint.total * 100}%` }}/></div><span className="ws-sub">{checkpoint.done} of {plural(checkpoint.total, 'session')} done</span></>}
 </>;
 return <article className="ws-card" aria-labelledby="home-roadmap-title">
  <div className="ws-k"><span id="home-roadmap-title">Roadmap</span><Link href="/roadmap">Open Roadmap</Link></div>
  {section.status === 'loading' && <CardSkeleton label="Loading your roadmap…"/>}
  {section.status === 'error' && <Unavailable message={section.message} retry={retry} label="roadmap"/>}
  {planner && <>
   {days !== null && target ? <div className="ws-big">{days}<small>{days === 1 ? 'day' : 'days'} to {formatDayMonthYear(target)}</small></div>
    : <><h3>Plan your roadmap</h3><p className="ws-sub">Choose a target date and the hours you can give each week.</p></>}
   {week && weeks && start && target ? <>
    <div className="ws-cptl">
     <div className="ws-cptl-nums">{marks.map(mark => {
      const locked = lockedWeek(mark.checkpoint.date) !== null;
      const className = mark.number === checkpoint?.number ? 'next' : '';
      const style = { left: `${mark.at}%` };
      return locked
       ? <span key={mark.number} className={className} style={style} aria-label={`Checkpoint ${mark.number}, ${shortDate(mark.checkpoint.date)}, requires Premium`}>{mark.number}</span>
       : <Link key={mark.number} className={className} style={style} href={checkpointHref(mark.checkpoint.date)} aria-label={`Checkpoint ${mark.number}: ${mark.checkpoint.title}, ${shortDate(mark.checkpoint.date)}`}>{mark.number}</Link>;
     })}</div>
     <div className="ws-cptl-bar" role="progressbar" aria-label="Weeks into your roadmap" aria-valuemin={0} aria-valuemax={weeks} aria-valuenow={week}><i style={{ width: `${week / weeks * 100}%` }}/></div>
     {marks.map(mark => <i key={mark.number} className={`ws-cptl-tick${mark.reached ? ' done' : ''}${mark.number === checkpoint?.number ? ' next' : ''}`} style={{ left: `${mark.at}%` }} aria-hidden="true"/>)}
    </div>
    <div className="ws-cptl-dates"><span>{shortDate(start)}</span><span>{shortDate(target)}</span></div>
    <span className="ws-sub">Week {week} of {weeks}</span>
   </> : week && weeks ? <><div className="ws-track thin" role="progressbar" aria-label="Weeks into your roadmap" aria-valuemin={0} aria-valuemax={weeks} aria-valuenow={week}><i style={{ width: `${week / weeks * 100}%` }}/></div><span className="ws-sub">Week {week} of {weeks}</span></> : null}
   {checkpoint && checkpointSummary && <Link className="ws-checkpoint ws-next-checkpoint" href={checkpointHref(checkpoint.date)} aria-label={`Next checkpoint ${checkpoint.number}: ${checkpoint.title}, ${shortDate(checkpoint.date)}`}>{checkpointSummary}</Link>}
   {(nextLocked || marks.some(({ checkpoint }) => lockedWeek(checkpoint.date) !== null)) && <PipPlanLock className="ws-next-checkpoint" label={nextLocked ? 'Next checkpoint requires Premium' : 'More checkpoints require Premium'} />}
  </>}
 </article>;
}

const matchPill = { supported: 'have', covered: 'have', partial: 'part', confirmed_shortfall: 'gap', uncertain: 'unk' } as const;
const importanceRank = { essential: 0, unclear: 1, nice: 2 } as const;
const byImportance = (a: { rank: number; points: number }, b: { rank: number; points: number }) => a.rank - b.rank || b.points - a.points;
const levelText = (value: number) => String(Math.round(value * 10) / 10);

function SkillsCard({ goal, skills, comparison, retry }: { goal: Section<CurrentGoal>; skills: Section<SkillsSummary>; comparison: ReturnType<typeof useComparison>; retry: () => void }) {
 const current = goal.status === 'ready' ? goal.data.goal : null;
 const matches = comparison.matches;
 const total = current?.skills.length ?? 0;
 const summary = skills.status === 'ready' ? skills.data : null;
 const ready = summary?.reviewNeeded ? null : summary;
 const onTrack = current && matches ? current.skills.filter(skill => skill.item_id && ['supported', 'covered'].includes(matches[skill.item_id] ?? '')).length : 0;
 const ranked = current && matches && ready ? current.skills.flatMap(skill => {
  const outcome = skill.item_id ? comparison.outcomes?.[skill.item_id] : undefined;
  const { level, target } = goalSkillLevel(skill, outcome, ready.levels, comparison.context?.skill_levels);
  if (target == null || target <= 0) return [];
  const match = skill.item_id ? matches[skill.item_id] : undefined;
  return [{
   key: skill.canonical_skill_id || skill.name.trim().toLowerCase(),
   name: skill.name,
   level: level ?? 0,
   target,
   progress: Math.min((level ?? 0) / target, 1),
   rank: importanceRank[skillImportance(skill)],
   points: comparison.outcomes?.[skill.item_id ?? '']?.importance_points ?? skill.importance_points ?? 0,
   pill: match ? matchPill[match] : 'unk',
  }];
 }).sort((a, b) => b.progress - a.progress || byImportance(a, b)) : [];
 const unique = new Map<string, (typeof ranked)[number]>();
 for (const skill of ranked) {
  if (!unique.has(skill.key)) unique.set(skill.key, skill);
 }
 const rankedSkills = [...unique.values()];
 const behindCount = rankedSkills.filter(skill => skill.progress < 1).length;
 const reservedForBehind = Math.min(3, Math.floor(rankedSkills.length / 2), behindCount);
 const closest = rankedSkills.slice(0, Math.min(3, rankedSkills.length - reservedForBehind));
 const furthest = rankedSkills.slice(closest.length).filter(skill => skill.progress < 1)
  .sort((a, b) => a.progress - b.progress || byImportance(a, b)).slice(0, 3);
 return <article className="ws-card" aria-labelledby="home-skills-title">
  <div className="ws-k"><span id="home-skills-title">Skills on track</span><Link href="/cv">Skills Profile</Link></div>
  {(skills.status === 'loading' || goal.status === 'loading') && <CardSkeleton label="Loading your skills…"/>}
  {skills.status === 'error' && <Unavailable message={skills.message} retry={retry} label="skills profile"/>}
  {summary?.reviewNeeded && <>
   <div className="ws-big">{summary.total}<small>{summary.total === 1 ? 'skill' : 'skills'} in your profile</small></div>
   <p className="ws-sub">Check the skills Pip found in your CV before comparing them with your goal.</p>
  </>}
  {ready && ready.total === 0 && <>
   <h3>Build your Skills Profile</h3>
   <p className="ws-sub">Upload your CV to see which skills match your goal and which ones need practice.</p>
  </>}
  {ready && ready.total > 0 && goal.status === 'error' && <Unavailable message={goal.message} retry={retry} label="career goal"/>}
  {ready && ready.total > 0 && goal.status === 'ready' && !current && <>
   <div className="ws-big">{ready.total}<small>{ready.total === 1 ? 'skill' : 'skills'} in your profile</small></div>
   <p className="ws-sub">Choose a career goal to see which of your skills are on track for it.</p>
  </>}
  {ready && ready.total > 0 && current && !matches && <>
   <div className="ws-big">{ready.total}<small>{ready.total === 1 ? 'skill' : 'skills'} in your profile</small></div>
   {comparison.phase === 'error' ? <p className="ws-sub">{comparison.error}</p>
    : <p className="ws-sub">{comparison.phase === 'loading' ? 'Checking your skill comparison…' : comparison.phase === 'updating' ? 'Pip is evaluating your skills.' : 'Your skills have not been compared with this role yet.'}</p>}
  </>}
  {ready && ready.total > 0 && current && matches && <>
   <div className="ws-big">{onTrack}<small>of {plural(total, 'goal skill')} on track</small></div>
   {total > 0 && <div className="ws-track" role="progressbar" aria-label="Goal skills on track" aria-valuemin={0} aria-valuemax={total} aria-valuenow={onTrack}><i style={{ width: `${onTrack / total * 100}%` }}/></div>}
   {total > 0 && rankedSkills.length === 0 && <p className="ws-sub">No goal skills have a target yet.</p>}
   {rankedSkills.length > 0 && <div className="ws-skill-rankings">{[{ title: 'Closest to target', rows: closest }, { title: 'Furthest behind', rows: furthest }].map(({ title, rows }) => rows.length > 0 && (
    <section key={title} aria-label={title}>
     <h3>{title}</h3>
     <ol className="ws-todo">{rows.map(skill => (
      <li key={skill.key}>
       <span className="ws-todo-body"><span className="t">{skill.name}</span></span>
       <span className={`ws-pill ${skill.pill}`} aria-label={`Level ${levelText(skill.level)} of ${levelText(skill.target)}`}>{levelText(skill.level)} / {levelText(skill.target)}</span>
      </li>
     ))}</ol>
    </section>
   ))}</div>}
  </>}
 </article>;
}

export function HomeDashboard() {
 const { profile, loading, account, token, configError, loadError } = useProfile();
 const premium = account?.account_type === 'premium';
 const comparison = withSavedEvaluation(useComparison(token));
 const goal = useSection(loadGoal, token), skills = useSection(loadSkills, token), roadmap = useSection(loadRoadmap, token);
 const [banner, show] = useBanner();
 const workspace = roadmap.state.status === 'ready' ? roadmap.state.data : null;
 const planner = workspace?.planner ?? null;
 const reviewNeeded = skills.state.status === 'ready' && skills.state.data.reviewNeeded;
 const hasPlan = Boolean(planner?.active);
 const skillsReady = flag(skills.state, data => data.total > 0 && (!data.reviewNeeded || hasPlan));
 const goalReady = flag(goal.state, data => Boolean(data.goal));
 const needsEvaluation = !hasPlan && goalReady === true && skillsReady === true;
 const evaluationReady = comparison.phase === 'loading' || comparison.phase === 'error' ? comparison.phase : comparison.phase === 'current';
 const flags: Flag[] = [
  loading ? 'loading' : configError || loadError ? 'error' : Boolean(profile?.occupational_status),
  goalReady,
  skillsReady,
  needsEvaluation ? evaluationReady : hasPlan,
  flag(roadmap.state, data => Boolean(data.planner.active)),
 ];
 const states = journeyStates(flags);
 const settled = !flags.includes('loading');
 const today = planner?.runway.resolved.today ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
 const lockedWeek = weekLock(planner?.overview, premium);
 const sessions = useMemo(() => homeSessions(planner, premium), [planner, premium]);
 const allSet = states.every(state => state === 'done');
 const todayFirst = usePhoneLayout() && allSet;
 const reload = (saved?: Workspace) => saved?.planner ? roadmap.replace(saved) : roadmap.retry();

 const open = states.indexOf('next');
 const step: Step | null = (() => {
  if (open < 0) return null;
  const base = { when: `Step ${open + 1} of ${stops.length}`, href: stops[open].href, chips: [] as string[] };
  if (open === 0) return { ...base, title: 'Tell Pip about your background', go: 'Add your background', href: '/profile/edit', after: 'Add your current work or study details to get started.' };
  if (open === 1) return { ...base, title: 'Choose the role you’re aiming for', go: 'Set Career Goal', after: 'Bring a job description or explore possible roles with Pip.' };
  if (open === 2) return reviewNeeded
   ? { ...base, title: 'Finish your CV review', go: 'Continue CV review', after: 'Confirm what you’ve done so Pip can compare your skills with your goal.' }
   : { ...base, title: 'Add your CV to your Skills Profile', go: 'Build Skills Profile', after: 'Pip will find your skills and ask you to check them.' };
  if (open === 3) {
   if (comparison.phase === 'updating') return { ...base, title: 'Pip is evaluating your skills', go: 'View progress', after: 'You can plan your roadmap once the evaluation is ready.' };
   if (comparison.context?.research_pending) return { ...base, title: 'Pip is researching your goal', go: 'Open Career Goal', after: 'Once the research is ready, you can compare your skills.' };
   return { ...base, title: 'Compare your skills with your career goal', go: 'Compare my skills', after: 'The comparison helps Pip decide what to include in your roadmap.' };
  }
  if (open === 4) {
   return { ...base, title: 'Turn your gaps into a study plan', go: 'Generate roadmap', after: 'Choose your dates and study hours before Pip builds your plan.', chips: goal.state.status === 'ready' && goal.state.data.goal ? [[goal.state.data.goal.role, goal.state.data.goal.company].filter(Boolean).join(', ')] : [] };
  }
  return null;
 })();
 const firstName = account?.name?.trim().split(/\s+/)[0];
 const failed = [{ section: goal, label: 'career goal' }, { section: skills, label: 'skills profile' }, { section: roadmap, label: 'roadmap' }].filter(item => item.section.state.status === 'error');
 const overview = <section className={`ws-hero${settled && allSet && planner?.active ? ' is-timeline' : ''}`} aria-labelledby={todayFirst ? 'home-milestones' : 'home-hi'}>
   {todayFirst ? <h2 className="ws-hero-head" id="home-milestones">Milestones</h2> : <div className="ws-hero-head"><div className="ws-eyebrow">{longDay(today)}</div><h1 id="home-hi">Welcome back{firstName ? `, ${firstName}` : ''}.</h1></div>}
   {step && <NextStep step={step}/>}
   {!settled && <p role="status" data-tour-pending className="ws-hero-next ws-sub">Checking your progress…</p>}
   {settled && flags.includes('error') && <div className="ws-hero-next ws-hero-error" role="alert">
    <span>We couldn’t check your progress.</span>
    {failed.map(item => <button key={item.label} type="button" className="ws-chip warn" onClick={item.section.retry}>Retry {item.label}</button>)}
    {needsEvaluation && comparison.phase === 'error' && <button type="button" className="ws-chip warn" onClick={comparison.retry}>Retry comparison</button>}
   </div>}
   {settled && (allSet && planner?.active ? <RoadmapTimeline planner={planner} today={today} sessions={sessions} lockedWeek={lockedWeek}/> : <SetupPath states={states}/>)}
  </section>;
 const skillsCard = <SkillsCard goal={goal.state} skills={skills.state} comparison={comparison} retry={() => { goal.retry(); skills.retry(); }}/>;
 const showPlan = roadmap.state.status === 'loading' || hasPlan || Boolean(planner?.config.target_date || planner?.runway.resolved.target_date);
 return <section className="page on ws-page ws-home">
  {banner}
  {!todayFirst && <>{overview}<AccountPanel/></>}
  <section className="ws-grid2" aria-label="Today">
   <TodayCard section={roadmap.state} retry={roadmap.retry} sessions={sessions} workspace={workspace} reload={reload} show={show} phone={todayFirst}/>
   {showPlan ? <PaceCard compact={todayFirst} section={roadmap.state} retry={roadmap.retry} sessions={sessions}/> : skillsCard}
  </section>
  {todayFirst && <>{overview}<AccountPanel/></>}
  {showPlan && <section className="ws-grid2 even" aria-label="Roadmap">
   <RoadmapCard section={roadmap.state} retry={roadmap.retry} sessions={sessions} lockedWeek={lockedWeek}/>
   {skillsCard}
  </section>}
 </section>;
}
