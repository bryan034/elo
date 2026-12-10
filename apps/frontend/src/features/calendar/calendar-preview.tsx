"use client";
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { blockedOn } from '@/features/roadmap/blackout-rules';
import { Flag } from '@/features/roadmap/day-checkpoints';
import { useNowMinute } from '@/features/roadmap/day-list';
import { addDays, addMonths, clockRange, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekColumns, weekDates, weekStart, weekdayName } from '@/features/roadmap/roadmap-calendar';
import { daysBetween, isDone, listOrder, minutesOf, onDay, orderedMilestones, planSessions, shortLength, toMinutes, weekLock, weekRuns } from '@/features/roadmap/roadmap-day';
import { LockOverlay } from '@/features/roadmap/week-lock';
import type { BlackoutRule, PlanMilestone, Session } from '@/features/roadmap/types';
import { loadGoal, loadRoadmap, loadApplications, useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import '@/styles/roadmap-views.css';
import '@/styles/calendar.css';

const views = ['Day', 'Week', 'Month'] as const;
type View = typeof views[number];
export type DatedMark = { date: string; label: string; kind: 'deadline' | 'interview' | 'milestone' | 'checkpoint' | 'target' };
const dateKinds: Record<string, string> = { application_deadline: 'Application deadline', interview: 'Interview', job_start: 'Job starts' };
const markKinds: Record<DatedMark['kind'], string> = { deadline: 'Deadline', interview: 'Interview', milestone: 'Milestone', checkpoint: 'Checkpoint', target: 'Target date' };
const UPCOMING_DAYS = 14;
const MONTH_CHIPS = 2;
const FULL_HOUR = 48;
const MIN_SPAN = 6 * 60;
const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const longDay = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = (value: string) => `${weekdayName(value)} ${shortDate(value)}`;
const year = (value: string) => value.slice(0, 4);
const hourLabel = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:00`;
const weekdayIndex = (value: string) => (new Date(`${value}T12:00:00Z`).getUTCDay() + 6) % 7;
const blockedDay = (rules: BlackoutRule[], day: string) => rules.some(rule => !rule.start_time && !rule.end_time && day >= rule.start_date && (!rule.end_date || day <= rule.end_date) && (rule.frequency === 'once' ? day === rule.start_date : blockedOn(rule, weekdayIndex(day))));
const relative = (today: string, day: string) => { const count = daysBetween(today, day); return count === 0 ? 'Today' : count === 1 ? 'Tomorrow' : count === -1 ? 'Yesterday' : null; };
const sessionState = (item: Session) => isDone(item) ? 'done' : item.missed ? 'missed' : '';
const roadmapDay = (date: string) => `/roadmap?view=day&date=${date}`;

function rangeTitle(view: View, focus: string, startDay: number) {
 if (view === 'Day') return longDay(focus);
 if (view === 'Month') return monthTitle(focus);
 const first = weekStart(focus, startDay), last = addDays(first, 6);
 if (monthKey(first) === monthKey(last)) return `${dayOfMonth(first)}–${dayOfMonth(last)} ${monthName(last)} ${year(last)}`;
 return year(first) === year(last) ? `${shortDate(first)} – ${shortDate(last)} ${year(last)}` : `${shortDate(first)} ${year(first)} – ${shortDate(last)} ${year(last)}`;
}

function hourWindow(timed: (Session & { start_time: string })[]) {
 if (!timed.length) return { start: 8 * 60, end: 22 * 60 };
 let start = Math.max(0, Math.floor(Math.min(...timed.map(item => toMinutes(item.start_time))) / 60) * 60 - 60);
 const end = Math.min(1440, Math.ceil(Math.max(...timed.map(item => toMinutes(item.start_time) + item.duration_minutes)) / 60) * 60 + 60);
 if (end - start < MIN_SPAN) start = Math.max(0, end - MIN_SPAN);
 return { start, end: Math.max(end, start + MIN_SPAN) };
}

function escapeIcs(value: string) { return value.replace(/[\\,;]/g, match => `\\${match}`).replace(/\n/g, '\\n'); }
function icsStamp(date: string, minutes: number) { const day = addDays(date, Math.floor(minutes / 1440)), rest = minutes % 1440; return `${day.replace(/-/g, '')}T${String(Math.floor(rest / 60)).padStart(2, '0')}${String(rest % 60).padStart(2, '0')}00`; }
/** Builds an iCalendar file of upcoming timed sessions in the roadmap's local time. */
export function sessionsIcs(sessions: Session[], today: string, timeZone: string | null) {
 const zone = timeZone ? `;TZID=${timeZone}` : '';
 const events = sessions.filter(item => !isDone(item) && item.start_time && item.date >= today).sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b)).map(item => {
  const start = toMinutes(item.start_time!);
  return ['BEGIN:VEVENT', `UID:${item.id}@elo`, `DTSTAMP:${today.replace(/-/g, '')}T000000Z`, `DTSTART${zone}:${icsStamp(item.date, start)}`, `DTEND${zone}:${icsStamp(item.date, start + item.duration_minutes)}`, `SUMMARY:${escapeIcs(item.title)}`, ...(item.completion_criterion ? [`DESCRIPTION:${escapeIcs(`Done when: ${item.completion_criterion}`)}`] : []), 'END:VEVENT'].join('\r\n');
 });
 return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//elo//Study sessions//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n');
}

function Mark({ mark }: { mark: DatedMark }) {
 return <span className={`cal-mark is-${mark.kind}`} title={`${markKinds[mark.kind]}: ${mark.label}`}>{mark.kind === 'checkpoint' && <Flag size={11} />}{mark.label}</span>;
}

type GridProps = { days: string[]; today: string; sessions: Session[]; marks: DatedMark[]; blackouts: BlackoutRule[]; nowMinute: number | null; selected: string; openId: string | null; onPick: (day: string, id?: string) => void };

function WeekGrid({ days, today, sessions, marks, blackouts, nowMinute, selected, openId, onPick }: GridProps) {
 const [full, setFull] = useState(false);
 const visible = sessions.filter(item => days.includes(item.date));
 const timed = visible.filter((item): item is Session & { start_time: string } => !!item.start_time);
 const untimed = visible.filter(item => !item.start_time);
 const fitted = hourWindow(timed);
 const { start, end } = full ? { start: 0, end: 1440 } : fitted;
 const span = end - start;
 const hours = Array.from({ length: Math.floor(span / 60) }, (_, index) => start + index * 60).filter(value => value > start || value === 0);
 const folded = fitted.start > 0 || fitted.end < 1440;
 const allDay = days.some(day => marks.some(mark => mark.date === day) || untimed.some(item => item.date === day));
 const columns = { gridTemplateColumns: `56px repeat(${days.length},minmax(0,1fr))` };
 return <div className={`cal-week${full ? ' is-full' : ''}${days.length === 1 ? ' is-single' : ''}`}>
  <div className="cal-week-head" style={columns}><span />{days.map(day => <button key={day} type="button" className={`cal-head${day === today ? ' is-today' : ''}${day === selected ? ' is-selected' : ''}`} aria-current={day === today ? 'date' : undefined} aria-pressed={day === selected} aria-label={longDay(day)} onClick={() => onPick(day)}><small>{weekdayName(day)}</small><b>{dayOfMonth(day)}</b></button>)}</div>
  {allDay && <div className="cal-allday-row" style={columns}><span className="cal-gutter-label">All day</span>{days.map(day => <div key={day} className="cal-allday">
   {marks.filter(mark => mark.date === day).map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}
   {untimed.filter(item => item.date === day).map(item => <button key={item.id} type="button" className={`cal-mark is-session ${sessionState(item)}`} onClick={() => onPick(day, item.id)}>{item.title}</button>)}
  </div>)}</div>}
  {folded && <button type="button" className="cal-fold" aria-expanded={full} onClick={() => setFull(!full)}>{full ? 'Show study hours only' : `Showing ${hourLabel(fitted.start)} to ${fitted.end === 1440 ? '24:00' : hourLabel(fitted.end)}. Show the full day`}</button>}
  <div className="cal-week-scroll"><div className="cal-week-body" style={{ ...columns, ...(full ? { height: `${24 * FULL_HOUR}px` } : {}) }}>
   <div className="cal-hours">{hours.map(value => <span key={value} style={{ top: `${(value - start) / span * 100}%` }}>{hourLabel(value)}</span>)}</div>
   {days.map(day => { const blocked = blockedDay(blackouts, day); return <div key={day} className={`cal-column${day === today ? ' is-today' : ''}${blocked ? ' is-blocked' : ''}`} style={{ backgroundSize: `100% ${60 / span * 100}%` }}>
    {blocked && <em className="cal-blocked-label">Blocked out</em>}
    {timed.filter(item => item.date === day).map(item => { const from = toMinutes(item.start_time); const height = item.duration_minutes / span * 100; const short = item.duration_minutes < 45;
     return <button key={item.id} type="button" className={`cal-session ${sessionState(item)}${short ? ' is-short' : ''}${item.id === openId ? ' is-open' : ''}`} style={{ top: `${(from - start) / span * 100}%`, height: `calc(${height}% - 3px)` }} title={`${clockRange(item.start_time, item.duration_minutes)} ${item.title}`} onClick={() => onPick(day, item.id)}>
      <small>{isDone(item) ? 'Done' : item.missed ? 'Missed' : clockRange(item.start_time, item.duration_minutes)}</small><span>{item.title}</span>
     </button>; })}
    {day === today && nowMinute !== null && nowMinute >= start && nowMinute <= end && <i className="cal-now" style={{ top: `${(nowMinute - start) / span * 100}%` }} aria-hidden="true" />}
   </div>; })}
  </div></div>
 </div>;
}

function DayList({ day, today, sessions, marks, blocked }: { day: string; today: string; sessions: Session[]; marks: DatedMark[]; blocked: boolean }) {
 const items = onDay(sessions, day).sort(listOrder);
 const dayMarks = marks.filter(mark => mark.date === day);
 const done = items.filter(isDone);
 return <div className="cal-daylist">
  <p className="cal-daylist-sum">{items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'}, ${shortLength(minutesOf(items))}${done.length ? `. ${done.length} done` : ''}` : blocked ? 'Blocked out for study' : 'Nothing planned'}</p>
  {dayMarks.length > 0 && <div className="cal-daylist-marks">{dayMarks.map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}</div>}
  {items.length ? <ol>{items.map(item => <li key={item.id} className={`cal-dayrow ${sessionState(item)}`}>
   <time>{item.start_time ?? 'Anytime'}<small>{shortLength(item.duration_minutes)}</small></time>
   <div className="cal-daytask"><div><h3>{item.title}</h3>{item.completion_criterion && <p>Done when {item.completion_criterion.replace(/^./, letter => letter.toLowerCase())}</p>}</div>
    {isDone(item) ? <span className="cal-pill is-done">Done</span> : item.missed ? <span className="cal-pill is-missed">Missed</span> : null}
   </div>
  </li>)}</ol> : <p className="cal-empty">{blocked ? 'You blocked this day out for study.' : day < today ? 'No sessions were planned for this day.' : 'No study sessions on this day.'}</p>}
  <Link className="cal-open" href={roadmapDay(day)}>Open this day in Roadmap</Link>
 </div>;
}

type MonthProps = { focus: string; today: string; sessions: Session[]; marks: DatedMark[]; milestones: PlanMilestone[]; startDay: number; lockedWeek: (date: string) => number | null; selected: string; onPick: (day: string, id?: string) => void };

function MonthGrid({ focus, today, sessions, marks, milestones, startDay, lockedWeek, selected, onPick }: MonthProps) {
 const viewed = monthKey(focus);
 const rows = monthWeeks(focus, startDay).map(monday => ({ monday, dates: weekDates(monday, startDay) }));
 const groups: { key: string; rows: ((typeof rows)[number] & { locks: ReturnType<typeof weekRuns> })[] }[] = [];
 for (const row of rows) {
  const locks = weekRuns(row.dates.map(lockedWeek));
  const key = locks.map(run => `${run.from}-${run.to}`).join();
  const group = groups[groups.length - 1];
  if (group?.key === key) group.rows.push({ ...row, locks }); else groups.push({ key, rows: [{ ...row, locks }] });
 }
 return <div className="rv cal-month-wrap"><div className="rv-month-scroll"><div className="rv-month">
  <div className="rv-month-head" aria-hidden="true">{rows[0].dates.map(date => <span key={date}>{weekdayName(date)}</span>)}</div>
  {groups.map(group => { const weekRows = group.rows.map(({ monday, dates }) => {
   const bars = milestones.flatMap((milestone, index) => { const shown = dates.filter(date => lockedWeek(date) === null && date >= milestone.projected_start && date <= milestone.projected_end); const columns = shown.length ? weekColumns(monday, shown[0], shown[shown.length - 1]) : null; return columns ? [{ milestone, index, ...columns, startsHere: milestone.projected_start >= monday }] : []; });
   return <div className="rv-month-week" key={monday}>
    {bars.length > 0 && <div className="rv-month-bars">{bars.map(({ milestone, index, from, to, startsHere }) => <Link key={milestone.id} href="/roadmap?view=milestones" className={`rv-mbar${startsHere ? '' : ' cont'}${milestone.outcome.demonstrated ? ' reached' : ''}`} style={{ gridColumn: `${from} / ${to + 1}` }}>{index + 1} · {milestone.title}{milestone.outcome.demonstrated ? ' ✓' : startsHere ? '' : ' (continues)'}</Link>)}</div>}
    <div className="rv-month-days">{dates.map(date => {
     const cellClass = `rv-cell${monthKey(date) !== viewed ? ' outside' : ''}${date === today ? ' today' : ''}${date === selected ? ' cal-selected' : ''}`;
     if (lockedWeek(date) !== null) return <div key={date} className={`${cellClass} locked`}><span className="rv-cell-num">{dayOfMonth(date)}</span><span className="rv-chip rv-month-placeholder" aria-hidden="true" /></div>;
     const items = onDay(sessions, date).sort(listOrder); const done = items.filter(isDone);
     const dayMarks = marks.filter(mark => mark.date === date && mark.kind !== 'milestone');
     const room = Math.max(MONTH_CHIPS - dayMarks.length, 1);
     const hidden = items.length - room;
     return <div key={date} className={cellClass} aria-current={date === today ? 'date' : undefined}>
      <button type="button" className="rv-daylink" aria-label={`Show ${fullDate(date)}`} aria-pressed={date === selected} onClick={() => onPick(date)} />
      <div className="rv-cell-top"><time className="rv-cell-num" dateTime={date}>{dayOfMonth(date)}</time>{items.length > 0 && <span className="rv-cell-hours">{done.length && done.length < items.length ? `${shortLength(minutesOf(done))} / ` : ''}{shortLength(minutesOf(items))}</span>}</div>
      {dayMarks.map(mark => mark.kind === 'checkpoint' ? <span key={`${mark.kind}:${mark.label}`} className="rv-flag"><Flag /><span className="rv-vh">Checkpoint: </span><span className="rv-flag-text">{mark.label}</span></span> : <span key={`${mark.kind}:${mark.label}`} className={`rv-chip cal-chip is-${mark.kind}`} title={`${markKinds[mark.kind]}: ${mark.label}`}>{mark.label}</span>)}
      {items.slice(0, room).map(item => <button key={item.id} type="button" className={`rv-chip${isDone(item) ? ' done' : item.missed ? ' miss' : ''}`} title={item.start_time ? `${item.start_time} ${item.title}` : item.title} onClick={() => onPick(date, item.id)}>{isDone(item) ? `✓ ${item.title}` : item.title}</button>)}
      {hidden > 0 && <span className="rv-more">+{hidden} more</span>}
     </div>; })}</div>
   </div>; });
   const [head] = group.rows; const tail = group.rows[group.rows.length - 1];
   return head.locks.length === 0 ? weekRows : <div key={head.monday} className="rv-month-lockgroup">{weekRows}{head.locks.map((run, index) => <LockOverlay key={run.from} firstWeek={run.firstWeek} lastWeek={tail.locks[index].lastWeek} style={{ left: `${run.from / 7 * 100}%`, width: `${(run.to - run.from + 1) / 7 * 100}%` }} />)}</div>; })}
 </div></div></div>;
}

function DayPanel({ day, today, sessions, marks, blocked, openId, onOpen }: { day: string; today: string; sessions: Session[]; marks: DatedMark[]; blocked: boolean; openId: string | null; onOpen: (id: string | null) => void }) {
 const items = onDay(sessions, day).sort(listOrder);
 const dayMarks = marks.filter(mark => mark.date === day);
 const near = relative(today, day);
 return <section className="cal-card cal-panel" aria-labelledby="cal-panel-title">
  <h2 id="cal-panel-title">{dayLabel(day)}</h2>
  <p className="cal-sub">{[near, items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'}, ${shortLength(minutesOf(items))}` : null].filter(Boolean).join('. ') || 'Nothing planned'}</p>
  {dayMarks.length > 0 && <div className="cal-panel-marks">{dayMarks.map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}</div>}
  {items.length ? <ul className="cal-items">{items.map(item => { const open = item.id === openId; return <li key={item.id}>
   <button type="button" className={`cal-item ${sessionState(item)}${open ? ' is-open' : ''}`} aria-expanded={open} onClick={() => onOpen(open ? null : item.id)}>
    <small>{item.start_time ? clockRange(item.start_time, item.duration_minutes) : 'Anytime'}{isDone(item) ? ', done' : item.missed ? ', missed' : ''}</small><strong>{item.title}</strong>
   </button>
   {open && <div className="cal-item-more">{item.completion_criterion && <p>Done when {item.completion_criterion.replace(/^./, letter => letter.toLowerCase())}</p>}<Link className="btn pri sm" href={roadmapDay(item.date)}>Open in Roadmap</Link></div>}
  </li>; })}</ul> : <p className="cal-empty">{blocked ? <>You blocked this day out for study. <Link href="/roadmap">Change study times</Link></> : 'No study sessions on this day.'}</p>}
 </section>;
}

export function CalendarPreview() {
 const { token, account } = useProfile();
 const applications = useSection(loadApplications, featureFlags.jobs ? token : undefined);
 const [view, setView] = useState<View>('Week');
 const [today, setToday] = useState<string | null>(null);
 const [focus, setFocus] = useState<string | null>(null);
 const [openId, setOpenId] = useState<string | null>(null);
 useEffect(() => { const now = localToday(); setToday(now); setFocus(now); if (window.innerWidth < 640) setView('Day'); }, []);
 const roadmap = useSection(loadRoadmap, token), goal = useSection(loadGoal, token);
 const planner = roadmap.state.status === 'ready' ? roadmap.state.data.planner : null;
 const plan = planner?.active ?? null;
 const nowMinute = useNowMinute(plan?.config.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
 const sessions = useMemo(() => planner && plan && today ? planSessions(planner, plan, false, today) : [], [planner, plan, today]);
 const milestones = useMemo(() => plan ? orderedMilestones(plan) : [], [plan]);
 const target = planner?.runway.resolved.target_date ?? null;
 const marks = useMemo<DatedMark[]>(() => {
  const jobDates = goal.state.status === 'ready' ? (goal.state.data.goal?.job_dates ?? []).filter(item => item.date) : [];
  return [
   ...(applications.state.status === 'ready' ? applications.state.data.filter(item => item.deadline).map(item => ({ date: item.deadline!, label: `${item.snapshot.title} deadline`, kind: 'deadline' as const })) : []),
   ...jobDates.map(item => ({ date: item.date!, label: dateKinds[item.kind] ?? item.kind, kind: item.kind === 'interview' ? 'interview' as const : 'deadline' as const })),
   ...(target ? [{ date: target, label: 'Roadmap target date', kind: 'target' as const }] : []),
   ...milestones.map(item => ({ date: item.projected_end, label: item.title, kind: 'milestone' as const })),
   ...milestones.flatMap(item => (item.checkpoints ?? []).map(checkpoint => ({ date: checkpoint.date, label: checkpoint.title, kind: 'checkpoint' as const }))),
  ];
 }, [goal.state, applications.state, target, milestones]);
 if (!today || !focus) return <section className="page on calendar-page"><h1>Calendar</h1><PageSkeleton label="Loading calendar…" /></section>;
 const startDay = plan?.config.week_start_day ?? 0;
 const blackouts = planner?.config.blackouts ?? [];
 const lockedWeek = weekLock(planner?.overview, account?.account_type === 'premium');
 const pick = (day: string, id?: string) => { setFocus(day); setOpenId(id ?? null); };
 const step = (direction: number) => pick(view === 'Day' ? addDays(focus, direction) : view === 'Week' ? addDays(focus, direction * 7) : addMonths(focus, direction));
 const week = weekDates(focus, startDay);
 const weekItems = sessions.filter(item => week.includes(item.date));
 const failure = [roadmap, goal].find(section => section.state.status === 'error');
 const upcoming = marks.filter(mark => mark.kind !== 'checkpoint' && mark.date >= today && (mark.kind !== 'milestone' || !milestones.find(item => item.title === mark.label)?.outcome.demonstrated) && (mark.kind === 'milestone' || mark.kind === 'target' || mark.date <= addDays(today, UPCOMING_DAYS))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
 const exportable = sessions.some(item => !isDone(item) && item.start_time && item.date >= today);
 const download = () => {
  const url = URL.createObjectURL(new Blob([sessionsIcs(sessions, today, plan?.config.time_zone ?? null)], { type: 'text/calendar' }));
  const link = document.createElement('a'); link.href = url; link.download = 'elo-study-sessions.ics'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
 };
 const blocked = blockedDay(blackouts, focus);
 return <section className="page on calendar-page">
  <header className="cal-title">
   <h1>Calendar</h1>
   <div className="cal-nav"><button type="button" aria-label={`Previous ${view.toLowerCase()}`} onClick={() => step(-1)}>‹</button><button type="button" className="cal-today" onClick={() => pick(today)}>Today</button><button type="button" aria-label={`Next ${view.toLowerCase()}`} onClick={() => step(1)}>›</button></div>
   <h2 className="cal-range" aria-live="polite">{rangeTitle(view, focus, startDay)}</h2>
   {view !== 'Month' && weekItems.length > 0 && <p className="cal-progress"><span className="cal-bar" aria-hidden="true"><b style={{ width: `${Math.round(minutesOf(weekItems.filter(isDone)) / minutesOf(weekItems) * 100)}%` }} /></span>{shortLength(minutesOf(weekItems.filter(isDone)))} of {shortLength(minutesOf(weekItems))} this week</p>}
   <div className="cal-views" role="group" aria-label="Calendar view">{views.map(name => <button key={name} type="button" className={view === name ? 'on' : ''} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}</div>
  </header>
  {failure && <div className="cal-failure" role="alert"><p>{failure === roadmap ? 'Your roadmap sessions could not be loaded, so some dates may be missing.' : 'Your job dates could not be loaded, so some dates may be missing.'}</p><button type="button" className="btn ghost sm" onClick={failure.retry}>Retry loading</button></div>}
  <div className="cal-layout">
   <div className="cal-main">
    <section className={`cal-card cal-board is-${view.toLowerCase()}`} aria-label={`${view} calendar`}>
     {view === 'Month' ? <MonthGrid focus={focus} today={today} sessions={sessions} marks={marks} milestones={milestones} startDay={startDay} lockedWeek={lockedWeek} selected={focus} onPick={pick} />
      : view === 'Week' ? <WeekGrid days={week} today={today} sessions={sessions} marks={marks} blackouts={blackouts} nowMinute={nowMinute} selected={focus} openId={openId} onPick={pick} />
      : <DayList day={focus} today={today} sessions={sessions} marks={marks} blocked={blocked} />}
    </section>
    {planner && !sessions.length && <p className="cal-hint">{plan ? 'Your study sessions appear here once your first week is planned.' : 'Your study sessions appear here once you have a roadmap.'} <Link href="/roadmap">{plan ? 'Open your roadmap' : 'Plan your roadmap'}</Link></p>}
   </div>
   <aside className="cal-rail" aria-label="Selected day and upcoming dates">
    {view !== 'Day' && <DayPanel day={focus} today={today} sessions={sessions} marks={marks} blocked={blocked} openId={openId} onOpen={setOpenId} />}
    {(target || upcoming.length > 0) && <section className="cal-target" aria-labelledby="cal-target-title">
     {target ? <div className="cal-target-head"><b id="cal-target-title">{fullDate(target)}</b><span>Target date, {daysBetween(today, target) > 0 ? `${daysBetween(today, target)} days away` : daysBetween(today, target) === 0 ? 'today' : 'passed'}</span></div> : <b id="cal-target-title">Coming up</b>}
     {upcoming.filter(mark => mark.kind !== 'target').length > 0 ? <ul>{upcoming.filter(mark => mark.kind !== 'target').map(mark => <li key={`${mark.kind}:${mark.label}:${mark.date}`} className={`is-${mark.kind}`}><button type="button" onClick={() => pick(mark.date)}><i>{shortDate(mark.date)}</i><span>{mark.label}</span></button></li>)}</ul> : <p>No deadlines or interviews in the next {UPCOMING_DAYS} days.</p>}
    </section>}
    {exportable && <button type="button" className="cal-export" onClick={download}>Add sessions to my calendar (.ics)</button>}
   </aside>
  </div>
 </section>;
}
