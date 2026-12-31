"use client";
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { AddTaskButton, HOUR, TileText, placeTimed, useSlotDrag } from '@/features/roadmap/calendar-views';
import { NextStudyDay } from '@/features/roadmap/next-study-day';
import { Star, useNowMinute } from '@/features/roadmap/day-list';
import { addDays, addMonths, clockRange, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekDates, weekStart, weekdayName } from '@/features/roadmap/roadmap-calendar';
import { blackoutOn, clockText, daysBetween, earliestTaskStart, isDone, listOrder, lockLabel, minutesOf, monthLockGroups, onDay, planSessions, shortLength, spanText, toClock, toMinutes, weekLock, weekRuns, type WeekLock } from '@/features/roadmap/roadmap-day';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import type { BlackoutRule, Session } from '@/features/roadmap/types';
import { claimCalendarExport } from '@/lib/api/calendars';
import { loadGoal, loadRoadmap, loadApplications, useSection } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';
import { featureFlags } from '@/lib/feature-flags';
import { onWorkspaceChanged } from '@/lib/workspace-events';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { busyByDay, busyLabel, type BusySpan } from './busy-times';
import { CommunityCalendarLink, CommunityDayList, useCommunityCalendar, type EventBlock } from './community-calendar';
import { trackedDates } from './job-marks';
import { useCalendarTaskDelete } from './calendar-task-delete';
import { useCalendarTaskEditor } from './calendar-task-editor';
import { useBusyTimes } from './use-busy-times';
import '@/styles/roadmap-views.css';
import '@/styles/calendar.css';
import '@/styles/calendar-sync.css';

const views = ['Day', 'Week', 'Month'] as const;
type View = typeof views[number];
export type DatedMark = { date: string; label: string; applicationId?: string; kind: 'deadline' | 'interview' | 'checkpoint' | 'target' | 'follow-up' };
const markKey = (mark: DatedMark) => mark.kind + ':' + (mark.applicationId ?? mark.label);
const dateKinds: Record<string, string> = { application_deadline: 'Application deadline', interview: 'Interview', job_start: 'Job starts' };
const markKinds: Record<DatedMark['kind'], string> = { deadline: 'Deadline', interview: 'Interview', checkpoint: 'Checkpoint', target: 'Target date', 'follow-up': 'Follow-up' };
const MONTH_CHIPS = 2;
const EXPORT_LIMIT = 500;
const NO_BUSY: BusySpan[] = [];
const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const longDay = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = (value: string) => `${weekdayName(value)} ${shortDate(value)}`;
const year = (value: string) => value.slice(0, 4);
const blockedDay = (rules: BlackoutRule[], day: string) => rules.some(rule => !rule.start_time && !rule.end_time && blackoutOn(rule, day));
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
export function focusTop(timed: (Timed | EventBlock)[], visible: number) {
 if (!timed.length) return 8 * 60;
 const spans = timed.map(item => ({ from: toMinutes(item.start_time), to: toMinutes(item.start_time) + item.duration_minutes })).sort((a, b) => a.from - b.from);
 const [best] = spans.map(first => spans.filter(span => span === first || (span.from >= first.from && span.from < first.from + visible))).sort((a, b) => b.length - a.length);
 const used = Math.max(...best.map(span => span.to)) - best[0].from;
 return Math.min(Math.max(0, 1440 - visible), Math.max(0, best[0].from - Math.max(0, visible - used) / 2));
}

function escapeIcs(value: string) { return value.replace(/[\\,;]/g, match => `\\${match}`).replace(/\r\n?|\n/g, '\\n'); }
function icsStamp(date: string, minutes: number) { const day = addDays(date, Math.floor(minutes / 1440)), rest = minutes % 1440; return `${day.replace(/-/g, '')}T${String(Math.floor(rest / 60)).padStart(2, '0')}${String(rest % 60).padStart(2, '0')}00`; }
export const upcomingTimed = (sessions: Session[], today: string) => sessions.filter(item => !isDone(item) && item.start_time && item.date >= today);
export function sessionsIcs(sessions: Session[], today: string, timeZone: string | null) {
 const zone = timeZone ? `;TZID=${timeZone}` : '';
 const events = upcomingTimed(sessions, today).sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b)).map(item => {
  const start = toMinutes(item.start_time!);
  return ['BEGIN:VEVENT', `UID:${item.id}@elo`, `DTSTAMP:${today.replace(/-/g, '')}T000000Z`, `DTSTART${zone}:${icsStamp(item.date, start)}`, `DTEND${zone}:${icsStamp(item.date, start + item.duration_minutes)}`, `SUMMARY:${escapeIcs(item.title)}`, ...(item.completion_criterion ? [`DESCRIPTION:${escapeIcs(`Done when: ${item.completion_criterion}`)}`] : []), 'END:VEVENT'].join('\r\n');
 });
 return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//elo//Study sessions//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n');
}

function Mark({ mark }: { mark: DatedMark }) {
 return <span className={`cal-mark is-${mark.kind}`} title={`${markKinds[mark.kind]}: ${mark.label}`}>{mark.kind === 'checkpoint' && <Star size={11} />}{mark.label}</span>;
}

type StartTask = ReturnType<typeof useCalendarTaskEditor>['startNew'];
type GridProps = { days: string[]; today: string; sessions: Session[]; events: EventBlock[]; marks: DatedMark[]; blackouts: BlackoutRule[]; busy: Map<string, BusySpan[]>; nowMinute: number | null; selected: string; openId: string | null; lockedWeek: WeekLock; onPick: (day: string, id?: string) => void; onAdd: StartTask | null };

function WeekGrid({ days, today, sessions, events, marks, blackouts, busy, nowMinute, selected, openId, lockedWeek, onPick, onAdd }: GridProps) {
 const scroller = useRef<HTMLDivElement>(null);
 const { drag, handlers } = useSlotDrag({ start: 0, end: 1440 }, (date, slot) => onAdd?.(date, slot));
 const locks = weekRuns(days.map(lockedWeek));
 const visible = sessions.filter(item => days.includes(item.date));
 const timed = [...visible.filter((item): item is Timed => !!item.start_time), ...events.filter(event => days.includes(event.date))];
 const untimed = visible.filter(item => !item.start_time);
 const timedKey = timed.map(item => `${item.date}:${item.start_time}:${item.duration_minutes}`).join();
 useEffect(() => {
  const element = scroller.current; if (!element) return;
  const minute = focusTop(timed, element.clientHeight / HOUR * 60);
  element.scrollTop = minute / 60 * HOUR;
 }, [days[0], timedKey]);
 const top = (minute: number) => minute / 60 * HOUR;
 const hours = Array.from({ length: 23 }, (_, index) => (index + 1) * 60);
 const allDay = days.some(day => marks.some(mark => mark.date === day) || untimed.some(item => item.date === day));
 const columns = { gridTemplateColumns: `56px repeat(${days.length},minmax(0,1fr))` };
 const hasToday = days.includes(today);
 return <div className="cal-week">
  <div className="cal-week-head" style={columns}><span />{days.map(day => <button key={day} type="button" className={`cal-head${day === today ? ' is-today' : ''}${day === selected ? ' is-selected' : ''}`} aria-current={day === today ? 'date' : undefined} aria-pressed={day === selected} aria-label={longDay(day)} onClick={() => onPick(day)}><small>{weekdayName(day)}</small><b>{dayOfMonth(day)}</b></button>)}</div>
  {allDay && <div className="cal-allday-row" style={columns}><span className="cal-gutter-label">All day</span>{days.map(day => <div key={day} className="cal-allday">
   {marks.filter(mark => mark.date === day).map(mark => <Mark key={markKey(mark)} mark={mark} />)}
   {untimed.filter(item => item.date === day).map(item => <button key={item.id} type="button" className={`cal-mark is-session ${sessionState(item)}`} onClick={() => onPick(day, item.id)}>{item.title}</button>)}
  </div>)}</div>}
  {locks.length > 0 && <div className="cal-week-locks" style={columns}>{locks.map(run => <PipPlanLock key={run.from} label={lockLabel(run.firstWeek, run.lastWeek)} style={{ gridColumn: `${run.from + 2} / ${run.to + 3}` }} />)}</div>}
  <div className="cal-week-frame">
   <div ref={scroller} className="cal-week-scroll"><div className="cal-week-body" style={{ ...columns, height: top(1440) }}>
    <div className="cal-hours">{hours.map(value => <span key={value} style={{ top: top(value) }}>{clockText(toClock(value))}</span>)}</div>
    {days.map(day => { const blocked = blockedDay(blackouts, day); const isToday = day === today;
     const open = onAdd !== null && !blocked;
     const spans = blocked ? [] : blackouts.flatMap(rule => rule.start_time && rule.end_time && blackoutOn(rule, day) ? [[toMinutes(rule.start_time), toMinutes(rule.end_time)]] : []);
     return <div key={day} className={`cal-column${isToday ? ' is-today' : ''}${blocked ? ' is-blocked' : ''}${open ? ' is-addable' : ''}`} data-date={day} {...handlers(day, open, earliestTaskStart(day, today, nowMinute))}>
      {blocked && <em className="cal-blocked-label">Blocked out</em>}
      {spans.map(([start, end], index) => <div key={index} className="rv-cal-blackout" role="img" aria-label={`Blocked out ${spanText(start, end)}`} style={{ top: top(start), height: top(end) - top(start) }} />)}
      {(busy.get(day) ?? NO_BUSY).map(span => <div key={span.start} className="cal-busy" role="img" aria-label={busyLabel(span)} style={{ top: top(span.start), height: top(span.end) - top(span.start) }}>{span.end - span.start >= 30 && 'Busy'}</div>)}
      {placeTimed(timed.filter(item => item.date === day)).map(({ session: item, start, end, lane, lanes }) => { const height = Math.max((end - start) / 60 * HOUR - 3, 18);
       const style = { top: top(start) + 1, height, left: `calc(${lane / lanes * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)` };
       if ('role' in item) return <CommunityCalendarLink key={'event-' + item.id} event={item} view="week" style={style}/>;
       return <button key={item.id} type="button" className={`rv-cal-ev cal-session ${sessionState(item)}${item.checkpoint_key ? ' cp' : ''}${end - start < 30 ? ' short' : ''}${item.id === openId ? ' is-open' : ''}`} title={`${clockRange(item.start_time!, item.duration_minutes)} ${item.title}`} onClick={() => onPick(day, item.id)}
        style={style}>
        <TileText session={item} height={height} />
       </button>; })}
      {hasToday && nowMinute !== null && <i className={`rv-cal-now${isToday ? ' today' : ''}`} style={{ top: top(nowMinute) }} aria-hidden="true">{isToday && <b>{clockText(toClock(nowMinute))}</b>}</i>}
      {open && drag?.date === day && <div className="rv-cal-ghost" aria-hidden="true" style={{ top: top(drag.start) + 1, height: top(drag.end - drag.start) - 3 }}>New task<span>{spanText(drag.start, drag.end)}</span></div>}
     </div>; })}
   </div></div>
  </div>
 </div>;
}

function BusyList({ spans }: { spans: BusySpan[] }) {
 return spans.length > 0 ? <ul className="cal-busy-list">{spans.map(span => <li key={span.start} className="cal-busy-row">{busyLabel(span)}</li>)}</ul> : null;
}

function DayList({ day, today, sessions, events, marks, busy, blocked, locked }: { day: string; today: string; sessions: Session[]; events: EventBlock[]; marks: DatedMark[]; busy: BusySpan[]; blocked: boolean; locked: number | null }) {
 const items = onDay(sessions, day).sort(listOrder);
 const dayMarks = marks.filter(mark => mark.date === day);
 const done = items.filter(isDone);
 return <div className="cal-daylist">
  <p className="cal-daylist-sum">{items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'}, ${shortLength(minutesOf(items))}${done.length ? `. ${done.length} done` : ''}` : events.length ? 'Community events' : blocked ? 'Blocked out for study' : locked === null ? 'Nothing planned' : 'Premium week'}</p>
  <CommunityDayList events={events}/>
  {dayMarks.length > 0 && <div className="cal-daylist-marks">{dayMarks.map(mark => <Mark key={markKey(mark)} mark={mark} />)}</div>}
  <BusyList spans={busy} />
  {items.length ? <ol>{items.map(item => <li key={item.id} className={`cal-dayrow ${sessionState(item)}`}>
   <time>{item.start_time ?? 'Anytime'}<small>{shortLength(item.duration_minutes)}</small></time>
   <Link className="cal-daytask" href={roadmapDay(day, item.id)}><div><h3>{item.title}</h3>{item.completion_criterion && <p>{doneWhen(item.completion_criterion)}</p>}</div>
    {isDone(item) ? <span className="cal-pill is-done">Done</span> : item.missed ? <span className="cal-pill is-missed">Missed</span> : null}
   </Link>
  </li>)}</ol> : locked === null && <p className="cal-empty">{blocked ? 'You blocked this day out for study.' : day < today ? 'No sessions were planned for this day.' : 'No study sessions on this day.'}</p>}
  {locked !== null && <div className="rv-day-locked"><PipPlanLock label={lockLabel(locked)} /></div>}
 </div>;
}

type MonthProps = { busy: Map<string, BusySpan[]>; focus: string; today: string; sessions: Session[]; events: EventBlock[]; marks: DatedMark[]; startDay: number; lockedWeek: WeekLock; selected: string; onPick: (day: string, id?: string) => void; onAdd: StartTask | null };

function MonthGrid({ busy, focus, today, sessions, events, marks, startDay, lockedWeek, selected, onPick, onAdd }: MonthProps) {
 const viewed = monthKey(focus);
 const rows = monthWeeks(focus, startDay).map(monday => ({ monday, dates: weekDates(monday, startDay) }));
 return <div className="rv cal-month-wrap"><div className="rv-month-scroll"><div className="rv-month">
  <div className="rv-month-head" aria-hidden="true">{rows[0].dates.map(date => <span key={date}>{weekdayName(date)}</span>)}</div>
  {monthLockGroups(rows, lockedWeek).map(group => { const weekRows = group.rows.map(({ monday, dates }) => {
   return <div className="rv-month-week" key={monday}>
    <div className="rv-month-days">{dates.map(date => {
     const cellClass = `rv-cell${monthKey(date) !== viewed ? ' outside' : ''}${date === today ? ' today' : ''}${date === selected ? ' cal-selected' : ''}`;
     const locked = lockedWeek(date) !== null;
     const items = onDay(sessions, date).sort(listOrder); const done = items.filter(isDone);
     const dayMarks = marks.filter(mark => mark.date === date);
     const dayEvents = events.filter(event => event.date === date);
     const slots = Math.max(MONTH_CHIPS - dayMarks.length - Number(busy.has(date)), 1);
     const room = Math.max(0, slots - dayEvents.length);
     const hidden = items.length + dayEvents.length - slots;
     return <div key={date} className={`${cellClass}${locked ? ' locked' : ''}`} aria-current={date === today ? 'date' : undefined}>
      <button type="button" className="rv-daylink" aria-label={`Show ${fullDate(date)}`} aria-pressed={date === selected} onClick={() => onPick(date)}
       onDoubleClick={onAdd ? () => onAdd(date) : undefined} />
      <div className="rv-cell-top"><time className="rv-cell-num" dateTime={date}>{dayOfMonth(date)}</time>{items.length > 0 && <span className="rv-cell-hours">{done.length && done.length < items.length ? `${shortLength(minutesOf(done))} / ` : ''}{shortLength(minutesOf(items))}</span>}</div>
      {dayMarks.map(mark => mark.kind === 'checkpoint' ? <span key={markKey(mark)} className="rv-flag"><Star /><span className="rv-vh">Checkpoint: </span><span className="rv-flag-text">{mark.label}</span></span> : <span key={markKey(mark)} className={`rv-chip cal-chip is-${mark.kind}`} title={`${markKinds[mark.kind]}: ${mark.label}`}>{mark.label}</span>)}
      {busy.has(date) && <span className="rv-chip cal-chip" title={busy.get(date)?.map(busyLabel).join(', ')}>Busy</span>}
      {dayEvents.slice(0, slots).map(event => <CommunityCalendarLink key={event.id} view="month" event={event}/>)}
      {items.slice(0, room).map(item => <button key={item.id} type="button" className={`rv-chip${isDone(item) ? ' done' : item.missed ? ' miss' : ''}`} title={item.start_time ? `${item.start_time} ${item.title}` : item.title} onClick={() => onPick(date, item.id)}>{isDone(item) ? `✓ ${item.title}` : item.title}</button>)}
      {hidden > 0 && <span className="rv-more">+{hidden} more</span>}
     </div>; })}</div>
   </div>; });
   return !group.lock ? weekRows : <div key={group.rows[0].monday} className="rv-month-lockgroup">{weekRows}<div className="rv-month-locks"><PipPlanLock label={group.lock.label} style={{ gridColumn: group.lock.gridColumn }} /></div></div>; })}
 </div></div></div>;
}

function DayPanel({ day, today, sessions, events, marks, busy, blocked, locked, openId, onOpen }: { day: string; today: string; sessions: Session[]; events: EventBlock[]; marks: DatedMark[]; busy: BusySpan[]; blocked: boolean; locked: number | null; openId: string | null; onOpen: (id: string | null) => void }) {
 const items = onDay(sessions, day).sort(listOrder);
 const dayMarks = marks.filter(mark => mark.date === day);
 const near = relative(today, day);
 return <section className="cal-card cal-panel" aria-labelledby="cal-panel-title">
  {near && <p className="cal-eyebrow">{near}</p>}
  <h2 id="cal-panel-title">{dayLabel(day)}</h2>
  <p className="cal-sub">{items.length ? `${items.length} ${items.length === 1 ? 'session' : 'sessions'} · ${shortLength(minutesOf(items))}` : events.length ? 'Community events' : locked === null ? 'Nothing planned' : 'Premium week'}</p>
  <CommunityDayList events={events}/>
  {dayMarks.length > 0 && <div className="cal-panel-marks">{dayMarks.map(mark => <Mark key={markKey(mark)} mark={mark} />)}</div>}
  <BusyList spans={busy} />
  {items.length ? <ul className="cal-items">{items.map(item => { const open = item.id === openId; return <li key={item.id} className={`${sessionState(item)}${open ? ' is-open' : ''}`}>
    <button type="button" className="cal-item" aria-expanded={open} onClick={() => onOpen(open ? null : item.id)}>
     <time>{item.start_time ? clockText(item.start_time) : 'Anytime'}<small>{shortLength(item.duration_minutes)}</small></time>
     <i aria-hidden="true" /><strong>{item.title}{isDone(item) ? <span className="rv-vh">, done</span> : item.missed ? <span className="rv-vh">, missed</span> : null}</strong>
    </button>
    {open && <div className="cal-item-more">{item.completion_criterion && <p>{doneWhen(item.completion_criterion)}</p>}<Link className="cal-item-link" href={roadmapDay(item.date, item.id)}>Open in Roadmap<span aria-hidden="true"> →</span></Link></div>}
   </li>; })}</ul>
   : (blocked || locked === null) && <p className="cal-empty">{blocked ? <>You blocked this day out for study. <Link href="/roadmap">Change study times</Link></> : 'No study sessions on this day.'}</p>}
  {locked !== null && <div className="cal-panel-locked"><PipPlanLock label={lockLabel(locked)} /></div>}
 </section>;
}

export function CalendarPreview() {
 const { token, account } = useProfile();
 const router = useRouter();
 const applications = useSection(loadApplications, featureFlags.jobs ? token : undefined);
 const [view, setView] = useState<View>('Week');
 const [deviceToday, setDeviceToday] = useState<string | null>(null);
 const [focus, setFocus] = useState<string | null>(null);
 const [monthSelection, setMonthSelection] = useState<string | null>(null);
 const [openId, setOpenId] = useState<string | null>(null);
 useEffect(() => { const now = localToday(); setDeviceToday(now); setFocus(now); if (window.innerWidth < 640) setView('Day'); }, []);
 const roadmap = useSection(loadRoadmap, token), goal = useSection(loadGoal, token);
 const retryRoadmap = roadmap.retry, retryApplications = applications.retry;
 const { busy: busyTimes, failed: busyFailed } = useBusyTimes(token, retryRoadmap);
 const [exportState, setExportState] = useState<{ working: boolean; message: string; error: string }>({ working: false, message: '', error: '' });
 const exporting = useRef(false);
 useEffect(() => onWorkspaceChanged('roadmap', retryRoadmap), [retryRoadmap]);
 useEffect(() => onWorkspaceChanged('jobs', retryApplications), [retryApplications]);
 const workspace = roadmap.state.status === 'ready' ? roadmap.state.data : null;
 const planner = workspace?.planner;
 const plan = planner?.active ?? null;
 const today = planner?.runway.resolved.today ?? deviceToday;
 const nowMinute = useNowMinute(plan?.config.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
 const premium = account?.account_type === 'premium';
 const lockedWeek = useMemo(() => weekLock(planner?.overview, premium), [planner?.overview, premium]);
 const sessions = useMemo(() => planner && plan && today ? planSessions(planner, plan, false, today, lockedWeek) : [], [planner, plan, today, lockedWeek]);
 const taskEditor = useCalendarTaskEditor({ token, workspace, sessions, today, nowMinute });
 const taskDelete = useCalendarTaskDelete({ token, workspace, session: view === 'Week' ? sessions.find(item => item.id === openId) : undefined, onDeleted: () => setOpenId(null) });
 const target = planner?.runway.resolved.target_date ?? null;
 const zone = plan?.config.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
 const community = useCommunityCalendar(token, zone);
 const busyDays = useMemo(() => busyByDay(busyTimes, zone), [busyTimes, zone]);
 const marks = useMemo<DatedMark[]>(() => {
  const jobDates = goal.state.status === 'ready' ? (goal.state.data.goal?.job_dates ?? []).filter(item => item.date) : [];
  return [
   ...(applications.state.status === 'ready' ? trackedDates(applications.state.data) : []),
   ...jobDates.map(item => ({ date: item.date!, label: dateKinds[item.kind] ?? item.kind, kind: item.kind === 'interview' ? 'interview' as const : 'deadline' as const })),
   ...(target ? [{ date: target, label: 'Roadmap target date', kind: 'target' as const }] : []),
   ...(plan?.milestones ?? []).flatMap(item => (item.checkpoints ?? []).filter(checkpoint => lockedWeek(checkpoint.date) === null && checkpoint.title.trim()).map(checkpoint => ({ date: checkpoint.date, label: checkpoint.title, kind: 'checkpoint' as const }))),
  ];
 }, [goal.state, applications.state, target, plan, lockedWeek]);
 if (!today || !focus || roadmap.state.status === 'loading') return <section className="page on calendar-page"><h1>Calendar</h1><PageSkeleton label="Loading calendar…" /></section>;
 const startDay = plan?.config.week_start_day ?? 0;
 const blackouts = planner?.config.blackouts ?? [];
 const selected = view === 'Month' ? monthSelection ?? focus : focus;
 const selectedEvents = community.blocks.filter(event => event.date === selected);
 const pick = (day: string, id?: string) => { setFocus(day); setMonthSelection(null); setOpenId(id ?? null); };
 const pickMonth = (day: string, id?: string) => { setMonthSelection(day); setOpenId(id ?? null); };
 const changeView = (next: View) => {
  if (next !== 'Month' && monthSelection) { setFocus(monthSelection); setMonthSelection(null); }
  setView(next);
 };
 const step = (direction: number) => pick(view === 'Day' ? addDays(focus, direction) : view === 'Week' ? addDays(focus, direction * 7) : addMonths(focus, direction));
 const week = weekDates(focus, startDay);
 const weekItems = sessions.filter(item => week.includes(item.date));
 const weekDate = [selected, ...week].find(date => !blockedDay(blackouts, date));
 const monthDate = [selected, today, focus].find(date => monthKey(date) === monthKey(focus));
 const addDate = view === 'Day' ? focus : view === 'Month' ? monthDate : weekDate;
 const startTask: StartTask = (day, slot) => {
  if (view === 'Month') pickMonth(day);
  else pick(day);
  taskEditor.startNew(day, slot);
 };
 const onAdd = taskEditor.canAdd ? startTask : null;
 const addButton = <AddTaskButton disabled={!onAdd || !addDate || addDate < today} onClick={() => { if (addDate) onAdd?.(addDate); }} />;
 const range = <h2 className="cal-range" aria-live="polite">{rangeTitle(view, focus, startDay)}</h2>;
 const failure = [roadmap, goal].find(section => section.state.status === 'error');
 const waiting = plan?.editable_tasks?.filter(task => !task.removed && task.status !== 'completed' && planner?.calendar_unplaced?.includes(task.id)) ?? [];
 const exportable = upcomingTimed(sessions, today).length > 0;
 const download = async () => {
  if (exporting.current || !token) return;
  exporting.current = true;
  setExportState({ working: true, message: '', error: '' });
  try {
   const ids = upcomingTimed(sessions, today).sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b)).map(item => item.id);
   const claimed = new Set<string>();
   for (let offset = 0; offset < ids.length && !claimed.size; offset += EXPORT_LIMIT) {
    for (const id of await claimCalendarExport(token, ids.slice(offset, offset + EXPORT_LIMIT))) claimed.add(id);
   }
   const fresh = sessions.filter(item => claimed.has(item.id));
   if (!fresh.length) { setExportState({ working: false, message: 'No new sessions to add.', error: '' }); return; }
   const url = URL.createObjectURL(new Blob([sessionsIcs(fresh, today, plan?.config.time_zone ?? null)], { type: 'text/calendar' }));
   const link = document.createElement('a'); link.href = url; link.download = 'elo-study-sessions.ics'; link.click();
   setTimeout(() => URL.revokeObjectURL(url), 0);
   setExportState({ working: false, message: `Downloaded ${fresh.length} new ${fresh.length === 1 ? 'session' : 'sessions'}.`, error: '' });
  } catch (cause) {
   setExportState({ working: false, message: '', error: `${errorText(cause, 'We couldn’t prepare your file.')} Nothing was downloaded.` });
  } finally { exporting.current = false; }
 };
 const blocked = blockedDay(blackouts, selected);
 return <section className="page on calendar-page">
  <header className="cal-title">
   <h1>Calendar</h1>
   <div className={`cal-period${view === 'Month' ? ' is-month' : ''}`}>
    <div className="cal-nav">
     <button type="button" aria-label={`Previous ${view.toLowerCase()}`} onClick={() => step(-1)}>‹</button>
     {view === 'Month' ? range : <button type="button" className="cal-today" onClick={() => pick(today)}>Today</button>}
     <button type="button" aria-label={`Next ${view.toLowerCase()}`} onClick={() => step(1)}>›</button>
    </div>
    {view !== 'Month' && range}
    {addButton}
   </div>
   {view !== 'Month' && weekItems.length > 0 && <p className="cal-progress"><span className="cal-bar" aria-hidden="true"><b style={{ width: `${Math.round(minutesOf(weekItems.filter(isDone)) / minutesOf(weekItems) * 100)}%` }} /></span>{shortLength(minutesOf(weekItems.filter(isDone)))} of {shortLength(minutesOf(weekItems))} this week</p>}
   <div className="cal-views" role="group" aria-label="Calendar view">{views.map(name => <button key={name} type="button" className={view === name ? 'on' : ''} aria-pressed={view === name} onClick={() => changeView(name)}>{name}</button>)}</div>
  </header>
  {view === 'Day' && <div className="phone-calendar-days" role="group" aria-label="Days this week">
   {week.map(date => <button key={date} type="button" aria-label={fullDate(date)} aria-pressed={date === focus}
    aria-current={date === today ? 'date' : undefined} onClick={() => pick(date)}>
    <span>{weekdayName(date).slice(0, 1)}</span>{dayOfMonth(date)}
   </button>)}
  </div>}
  {failure && <div className="cal-failure" role="alert"><p>{failure === roadmap ? 'Your roadmap sessions could not be loaded, so some dates may be missing.' : 'Your job dates could not be loaded, so some dates may be missing.'}</p><button type="button" className="btn ghost sm" onClick={failure.retry}>Retry loading</button></div>}
  {goal.state.status === 'loading' && <p className="small" role="status">Loading job dates…</p>}
  {roadmap.state.status === 'ready' && <div className="cal-layout">
   <div className="cal-main">
    <section className={`cal-card cal-board is-${view.toLowerCase()}`} aria-label={`${view} calendar`}>
     {view === 'Month' ? <MonthGrid busy={busyDays} focus={focus} today={today} sessions={sessions} events={community.blocks} marks={marks} startDay={startDay} lockedWeek={lockedWeek} selected={selected} onPick={pickMonth} onAdd={onAdd} />
      : view === 'Week' ? <WeekGrid days={week} today={today} sessions={sessions} events={community.blocks} marks={marks} blackouts={blackouts} busy={busyDays} nowMinute={nowMinute} selected={focus} openId={openId} lockedWeek={lockedWeek} onPick={pick} onAdd={onAdd} />
      : <DayList day={focus} today={today} sessions={sessions} events={selectedEvents} marks={marks} busy={busyDays.get(focus) ?? NO_BUSY} blocked={!!plan && blocked} locked={plan ? lockedWeek(focus) : null} />}
    </section>
    {planner && !sessions.length && (view !== 'Day' || plan) && <p className="cal-hint">{plan ? 'Your study sessions appear here once your first week is planned.' : 'Your study sessions appear here once you have a roadmap.'} <Link href="/roadmap">{plan ? 'Open your roadmap' : 'Plan your roadmap'}</Link></p>}
   </div>
   <aside className="cal-rail" aria-label="Selected and upcoming days">
    {view !== 'Day' && <DayPanel day={selected} today={today} sessions={sessions} events={selectedEvents} marks={marks} busy={busyDays.get(selected) ?? NO_BUSY} blocked={blocked} locked={lockedWeek(selected)} openId={openId} onOpen={setOpenId} />}
    {view === 'Day' && sessions.length > 0 && <NextStudyDay sessions={sessions} day={focus} today={today} onDay={pick} onTask={item => router.push(roadmapDay(item.date, item.id))} />}
    {exportable && <>
     <button type="button" className="cal-export" disabled={exportState.working} onClick={() => void download()}>{exportState.working ? 'Preparing file…' : 'Add sessions to my calendar (.ics)'}</button>
     <p className="cal-sync-feedback" role="status" aria-live="polite">{exportState.message}</p>
     {exportState.error && <p className="cal-sync-feedback is-error" role="alert">{exportState.error}</p>}
    </>}
    {waiting.length > 0 && <section className="cal-card cal-panel">
     <h2>Needs study time</h2>
     <p className="cal-sub">These tasks no longer fit. elo will try again at the next sync.</p>
     {waiting.map(task => <p key={task.id}>{task.title}</p>)}
     <Link className="cal-item-link" href="/roadmap">Review study blocks</Link>
    </section>}
    {busyFailed && <p className="cal-sync-feedback is-error" role="status">Busy times from your other calendars couldn’t be refreshed.</p>}
    {community.failed && <div className="cal-failure" role="status">
     <p>Community events couldn’t be refreshed.</p>
     <button type="button" className="btn ghost sm" onClick={community.retry}>Retry events</button>
    </div>}
   </aside>
  </div>}
  {taskEditor.dialog}
  {taskDelete.dialog}
 </section>;
}
