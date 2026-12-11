"use client";
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { blockedOn } from '@/features/roadmap/blackout-rules';
import { HOUR, TileText, placeTimed } from '@/features/roadmap/calendar-views';
import { Flag } from '@/features/roadmap/day-checkpoints';
import { NextStudyDay } from '@/features/roadmap/next-study-day';
import { useNowMinute } from '@/features/roadmap/day-list';
import { addDays, addMonths, clockRange, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekDates, weekStart, weekdayName } from '@/features/roadmap/roadmap-calendar';
import { blackoutOn, clockText, daysBetween, isDone, listOrder, minutesOf, onDay, planSessions, shortLength, spanText, toClock, toMinutes, weekLock, weekRuns } from '@/features/roadmap/roadmap-day';
import { LockedPreview } from '@/features/roadmap/overview';
import { LockOverlay, lockLabel } from '@/features/roadmap/week-lock';
import type { BlackoutRule, Session } from '@/features/roadmap/types';
import { loadGoal, loadRoadmap, loadApplications, useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { onWorkspaceChanged } from '@/lib/workspace-events';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import '@/styles/roadmap-views.css';
import '@/styles/calendar.css';

const views = ['Day', 'Week', 'Month'] as const;
type View = typeof views[number];
export type DatedMark = { date: string; label: string; kind: 'deadline' | 'interview' | 'checkpoint' | 'target' };
const dateKinds: Record<string, string> = { application_deadline: 'Application deadline', interview: 'Interview', job_start: 'Job starts' };
const markKinds: Record<DatedMark['kind'], string> = { deadline: 'Deadline', interview: 'Interview', checkpoint: 'Checkpoint', target: 'Target date' };
const MONTH_CHIPS = 2;
const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const longDay = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = (value: string) => `${weekdayName(value)} ${shortDate(value)}`;
const year = (value: string) => value.slice(0, 4);
const weekdayIndex = (value: string) => (new Date(`${value}T12:00:00Z`).getUTCDay() + 6) % 7;
const blockedDay = (rules: BlackoutRule[], day: string) => rules.some(rule => !rule.start_time && !rule.end_time && day >= rule.start_date && (!rule.end_date || day <= rule.end_date) && (rule.frequency === 'once' ? day === rule.start_date : blockedOn(rule, weekdayIndex(day))));
const relative = (today: string, day: string) => { const count = daysBetween(today, day); return count === 0 ? 'Today' : count === 1 ? 'Tomorrow' : count === -1 ? 'Yesterday' : null; };
const sessionState = (item: Session) => isDone(item) ? 'done' : item.missed ? 'missed' : '';
const roadmapDay = (date: string, task?: string) => `/roadmap?view=day&date=${date}${task ? `&task=${encodeURIComponent(task)}` : ''}`;
const doneWhen = (text: string) => `Done when ${text.replace(/^./, letter => letter.toLowerCase())}`;

function rangeTitle(view: View, focus: string, startDay: number) {
 if (view === 'Day') return longDay(focus);
 if (view === 'Month') return monthTitle(focus);
 const first = weekStart(focus, startDay), last = addDays(first, 6);
 if (monthKey(first) === monthKey(last)) return `${dayOfMonth(first)}–${dayOfMonth(last)} ${monthName(last)} ${year(last)}`;
 return year(first) === year(last) ? `${shortDate(first)} – ${shortDate(last)} ${year(last)}` : `${shortDate(first)} ${year(first)} – ${shortDate(last)} ${year(last)}`;
}

type Timed = Session & { start_time: string };
/** Picks the minute the week grid scrolls to: the window holding the most timed sessions, centred on them. */
export function focusTop(timed: Timed[], visible: number) {
 if (!timed.length) return 8 * 60;
 const spans = timed.map(item => ({ from: toMinutes(item.start_time), to: toMinutes(item.start_time) + item.duration_minutes })).sort((a, b) => a.from - b.from);
 const [best] = spans.map(first => spans.filter(span => span === first || (span.from >= first.from && span.from < first.from + visible))).sort((a, b) => b.length - a.length);
 const used = Math.max(...best.map(span => span.to)) - best[0].from;
 return Math.min(Math.max(0, 1440 - visible), Math.max(0, best[0].from - Math.max(0, visible - used) / 2));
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

type GridProps = { days: string[]; today: string; sessions: Session[]; marks: DatedMark[]; blackouts: BlackoutRule[]; nowMinute: number | null; selected: string; openId: string | null; lockedWeek: (date: string) => number | null; onPick: (day: string, id?: string) => void };

function WeekGrid({ days, today, sessions, marks, blackouts, nowMinute, selected, openId, lockedWeek, onPick }: GridProps) {
 const scroller = useRef<HTMLDivElement>(null);
 const locks = weekRuns(days.map(lockedWeek));
 const visible = sessions.filter(item => days.includes(item.date) && lockedWeek(item.date) === null);
 const timed = visible.filter((item): item is Timed => !!item.start_time);
 const untimed = visible.filter(item => !item.start_time);
 const [focus, setFocus] = useState(8 * 60);
 const timedKey = timed.map(item => `${item.date}:${item.start_time}:${item.duration_minutes}`).join();
 useEffect(() => {
  const element = scroller.current; if (!element) return;
  const minute = focusTop(timed, element.clientHeight / HOUR * 60);
  setFocus(minute); element.scrollTop = minute / 60 * HOUR;
 }, [days[0], timedKey]);
 const top = (minute: number) => minute / 60 * HOUR;
 const hours = Array.from({ length: 23 }, (_, index) => (index + 1) * 60);
 const allDay = days.some(day => lockedWeek(day) === null && (marks.some(mark => mark.date === day) || untimed.some(item => item.date === day)));
 const columns = { gridTemplateColumns: `56px repeat(${days.length},minmax(0,1fr))` };
 const hasToday = days.includes(today);
 return <div className="cal-week">
  <div className="cal-week-head" style={columns}><span />{days.map(day => <button key={day} type="button" className={`cal-head${day === today ? ' is-today' : ''}${day === selected ? ' is-selected' : ''}`} aria-current={day === today ? 'date' : undefined} aria-pressed={day === selected} aria-label={longDay(day)} onClick={() => onPick(day)}><small>{weekdayName(day)}</small><b>{dayOfMonth(day)}</b></button>)}</div>
  {allDay && <div className="cal-allday-row" style={columns}><span className="cal-gutter-label">All day</span>{days.map(day => <div key={day} className="cal-allday">
   {lockedWeek(day) === null && marks.filter(mark => mark.date === day).map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}
   {untimed.filter(item => item.date === day).map(item => <button key={item.id} type="button" className={`cal-mark is-session ${sessionState(item)}`} onClick={() => onPick(day, item.id)}>{item.title}</button>)}
  </div>)}</div>}
  <div className="cal-week-frame">
   <div ref={scroller} className="cal-week-scroll"><div className="cal-week-body" style={{ ...columns, height: top(1440) }}>
    <div className="cal-hours">{hours.map(value => <span key={value} style={{ top: top(value) }}>{clockText(toClock(value))}</span>)}</div>
    {days.map(day => { const locked = lockedWeek(day) !== null; const blocked = !locked && blockedDay(blackouts, day); const isToday = day === today;
     const spans = locked || blocked ? [] : blackouts.flatMap(rule => rule.start_time && rule.end_time && blackoutOn(rule, day) ? [[toMinutes(rule.start_time), toMinutes(rule.end_time)]] : []);
     return <div key={day} className={`cal-column${isToday ? ' is-today' : ''}${blocked ? ' is-blocked' : ''}`}>
      {locked && <span className="rv-cal-blur" aria-hidden="true">{[0, 150].map(offset => <i key={offset} style={{ top: top(focus + 60 + offset), height: HOUR * 1.5 }} />)}</span>}
      {blocked && <em className="cal-blocked-label">Blocked out</em>}
      {spans.map(([start, end], index) => <div key={index} className="rv-cal-blackout" role="img" aria-label={`Blocked out ${spanText(start, end)}`} style={{ top: top(start), height: top(end) - top(start) }} />)}
      {placeTimed(timed.filter(item => item.date === day)).map(({ session: item, start, end, lane, lanes }) => { const height = Math.max((end - start) / 60 * HOUR - 3, 18);
       return <button key={item.id} type="button" className={`rv-cal-ev cal-session ${sessionState(item)}${end - start < 30 ? ' short' : ''}${item.id === openId ? ' is-open' : ''}`} title={`${clockRange(item.start_time!, item.duration_minutes)} ${item.title}`} onClick={() => onPick(day, item.id)}
        style={{ top: top(start) + 1, height, left: `calc(${lane / lanes * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)` }}>
        <TileText session={item} height={height} />
       </button>; })}
      {hasToday && nowMinute !== null && <i className={`rv-cal-now${isToday ? ' today' : ''}`} style={{ top: top(nowMinute) }} aria-hidden="true">{isToday && <b>{clockText(toClock(nowMinute))}</b>}</i>}
     </div>; })}
   </div></div>
   {locks.map(run => <div key={run.from} className="cal-week-lock" style={{ left: `calc(56px + (100% - 56px) * ${run.from / days.length})`, width: `calc((100% - 56px) * ${(run.to - run.from + 1) / days.length})` }}><LockOverlay firstWeek={run.firstWeek} lastWeek={run.lastWeek} /></div>)}
  </div>
 </div>;
}

function DayList({ day, today, sessions, marks, blocked, locked }: { day: string; today: string; sessions: Session[]; marks: DatedMark[]; blocked: boolean; locked: number | null }) {
 if (locked !== null) return <div className="cal-daylist"><div className="rv-day-locked"><LockedPreview label={lockLabel(locked)} /></div></div>;
 const items = onDay(sessions, day).sort(listOrder);
 const dayMarks = marks.filter(mark => mark.date === day);
 const done = items.filter(isDone);
 return <div className="cal-daylist">
  <p className="cal-daylist-sum">{items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'}, ${shortLength(minutesOf(items))}${done.length ? `. ${done.length} done` : ''}` : blocked ? 'Blocked out for study' : 'Nothing planned'}</p>
  {dayMarks.length > 0 && <div className="cal-daylist-marks">{dayMarks.map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}</div>}
  {items.length ? <ol>{items.map(item => <li key={item.id} className={`cal-dayrow ${sessionState(item)}`}>
   <time>{item.start_time ?? 'Anytime'}<small>{shortLength(item.duration_minutes)}</small></time>
   <Link className="cal-daytask" href={roadmapDay(day, item.id)}><div><h3>{item.title}</h3>{item.completion_criterion && <p>{doneWhen(item.completion_criterion)}</p>}</div>
    {isDone(item) ? <span className="cal-pill is-done">Done</span> : item.missed ? <span className="cal-pill is-missed">Missed</span> : null}
   </Link>
  </li>)}</ol> : <p className="cal-empty">{blocked ? 'You blocked this day out for study.' : day < today ? 'No sessions were planned for this day.' : 'No study sessions on this day.'}</p>}
  <Link className="btn pri sm" href={roadmapDay(day)}>Open in Roadmap</Link>
 </div>;
}

type MonthProps = { focus: string; today: string; sessions: Session[]; marks: DatedMark[]; startDay: number; lockedWeek: (date: string) => number | null; selected: string; onPick: (day: string, id?: string) => void };

function MonthGrid({ focus, today, sessions, marks, startDay, lockedWeek, selected, onPick }: MonthProps) {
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
   return <div className="rv-month-week" key={monday}>
    <div className="rv-month-days">{dates.map(date => {
     const cellClass = `rv-cell${monthKey(date) !== viewed ? ' outside' : ''}${date === today ? ' today' : ''}${date === selected ? ' cal-selected' : ''}`;
     if (lockedWeek(date) !== null) return <div key={date} className={`${cellClass} locked`}><span className="rv-cell-num">{dayOfMonth(date)}</span><span className="rv-chip rv-month-placeholder" aria-hidden="true" /></div>;
     const items = onDay(sessions, date).sort(listOrder); const done = items.filter(isDone);
     const dayMarks = marks.filter(mark => mark.date === date);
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

function DayPanel({ day, today, sessions, marks, blocked, locked, openId, onOpen }: { day: string; today: string; sessions: Session[]; marks: DatedMark[]; blocked: boolean; locked: number | null; openId: string | null; onOpen: (id: string | null) => void }) {
 const items = locked === null ? onDay(sessions, day).sort(listOrder) : [];
 const dayMarks = locked === null ? marks.filter(mark => mark.date === day) : [];
 const near = relative(today, day);
 return <section className="cal-card cal-panel" aria-labelledby="cal-panel-title">
  {near && <p className="cal-eyebrow">{near}</p>}
  <h2 id="cal-panel-title">{dayLabel(day)}</h2>
  <p className="cal-sub">{locked !== null ? 'Premium week' : items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'} · ${shortLength(minutesOf(items))}` : 'Nothing planned'}</p>
  {dayMarks.length > 0 && <div className="cal-panel-marks">{dayMarks.map(mark => <Mark key={`${mark.kind}:${mark.label}`} mark={mark} />)}</div>}
  {locked !== null ? <div className="cal-panel-locked"><LockedPreview label={lockLabel(locked)} /></div>
   : items.length ? <ul className="cal-items">{items.map(item => { const open = item.id === openId; return <li key={item.id} className={`${sessionState(item)}${open ? ' is-open' : ''}`}>
    <button type="button" className="cal-item" aria-expanded={open} onClick={() => onOpen(open ? null : item.id)}>
     <time>{item.start_time ? clockText(item.start_time) : 'Anytime'}<small>{shortLength(item.duration_minutes)}</small></time>
     <i aria-hidden="true" /><strong>{item.title}{isDone(item) ? <span className="rv-vh">, done</span> : item.missed ? <span className="rv-vh">, missed</span> : null}</strong>
    </button>
    {open && <div className="cal-item-more">{item.completion_criterion && <p>{doneWhen(item.completion_criterion)}</p>}<Link className="cal-item-link" href={roadmapDay(item.date, item.id)}>Open in Roadmap<span aria-hidden="true"> →</span></Link></div>}
   </li>; })}</ul>
   : <p className="cal-empty">{blocked ? <>You blocked this day out for study. <Link href="/roadmap">Change study times</Link></> : 'No study sessions on this day.'}</p>}
 </section>;
}

export function CalendarPreview() {
 const { token, account } = useProfile();
 const router = useRouter();
 const applications = useSection(loadApplications, featureFlags.jobs ? token : undefined);
 const [view, setView] = useState<View>('Week');
 const [today, setToday] = useState<string | null>(null);
 const [focus, setFocus] = useState<string | null>(null);
 const [openId, setOpenId] = useState<string | null>(null);
 useEffect(() => { const now = localToday(); setToday(now); setFocus(now); if (window.innerWidth < 640) setView('Day'); }, []);
 const roadmap = useSection(loadRoadmap, token), goal = useSection(loadGoal, token);
 const retryRoadmap = roadmap.retry, retryApplications = applications.retry;
 useEffect(() => onWorkspaceChanged('roadmap', retryRoadmap), [retryRoadmap]);
 useEffect(() => onWorkspaceChanged('jobs', retryApplications), [retryApplications]);
 const planner = roadmap.state.status === 'ready' ? roadmap.state.data.planner : null;
 const plan = planner?.active ?? null;
 const nowMinute = useNowMinute(plan?.config.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
 const sessions = useMemo(() => planner && plan && today ? planSessions(planner, plan, false, today) : [], [planner, plan, today]);
 const target = planner?.runway.resolved.target_date ?? null;
 const marks = useMemo<DatedMark[]>(() => {
  const jobDates = goal.state.status === 'ready' ? (goal.state.data.goal?.job_dates ?? []).filter(item => item.date) : [];
  return [
   ...(applications.state.status === 'ready' ? applications.state.data.filter(item => item.deadline).map(item => ({ date: item.deadline!, label: `${item.snapshot.title} deadline`, kind: 'deadline' as const })) : []),
   ...jobDates.map(item => ({ date: item.date!, label: dateKinds[item.kind] ?? item.kind, kind: item.kind === 'interview' ? 'interview' as const : 'deadline' as const })),
   ...(target ? [{ date: target, label: 'Roadmap target date', kind: 'target' as const }] : []),
   ...(plan?.milestones ?? []).flatMap(item => (item.checkpoints ?? []).map(checkpoint => ({ date: checkpoint.date, label: checkpoint.title, kind: 'checkpoint' as const }))),
  ];
 }, [goal.state, applications.state, target, plan]);
 if (!today || !focus) return <section className="page on calendar-page"><h1>Calendar</h1><PageSkeleton label="Loading calendar…" /></section>;
 const startDay = plan?.config.week_start_day ?? 0;
 const blackouts = planner?.config.blackouts ?? [];
 const lockedWeek = weekLock(planner?.overview, account?.account_type === 'premium');
 const pick = (day: string, id?: string) => { setFocus(day); setOpenId(id ?? null); };
 const step = (direction: number) => pick(view === 'Day' ? addDays(focus, direction) : view === 'Week' ? addDays(focus, direction * 7) : addMonths(focus, direction));
 const week = weekDates(focus, startDay);
 const weekItems = sessions.filter(item => week.includes(item.date));
 const failure = [roadmap, goal].find(section => section.state.status === 'error');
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
     {view === 'Month' ? <MonthGrid focus={focus} today={today} sessions={sessions} marks={marks} startDay={startDay} lockedWeek={lockedWeek} selected={focus} onPick={pick} />
      : view === 'Week' ? <WeekGrid days={week} today={today} sessions={sessions} marks={marks} blackouts={blackouts} nowMinute={nowMinute} selected={focus} openId={openId} lockedWeek={lockedWeek} onPick={pick} />
      : <DayList day={focus} today={today} sessions={sessions} marks={marks} blocked={blocked} locked={lockedWeek(focus)} />}
    </section>
    {planner && !sessions.length && <p className="cal-hint">{plan ? 'Your study sessions appear here once your first week is planned.' : 'Your study sessions appear here once you have a roadmap.'} <Link href="/roadmap">{plan ? 'Open your roadmap' : 'Plan your roadmap'}</Link></p>}
   </div>
   <aside className="cal-rail" aria-label="Selected and upcoming days">
    {view !== 'Day' && <DayPanel day={focus} today={today} sessions={sessions} marks={marks} blocked={blocked} locked={lockedWeek(focus)} openId={openId} onOpen={setOpenId} />}
    {view === 'Day' && sessions.length > 0 && <NextStudyDay sessions={sessions} day={focus} today={today} lockedWeek={lockedWeek} onDay={pick} onTask={item => router.push(roadmapDay(item.date, item.id))} />}
    {exportable && <button type="button" className="cal-export" onClick={download}>Add sessions to my calendar (.ics)</button>}
   </aside>
  </div>
 </section>;
}
