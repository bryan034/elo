"use client";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import { useStudyTimes } from './study-times';
import { useRunningSession } from './task-timer';
import { FocusSession } from './focus-session';
import { busyLabel } from '../calendar/busy-times';
import { DayCheckpoints, checkpointsOn } from './day-checkpoints';
import { Star, TaskList, Tick, type TaskEditor, type ViewContext } from './day-list';
import { addDays, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekDates, weekStart, weekdayName } from './roadmap-calendar';
import { blackoutOn, blockedOutDay, clashWith, clockText, currentSession, earliestTaskStart, isDone, listOrder, lockLabel, minutesOf, monthLockGroups, onDay, orderedMilestones, shortLength, spanText, studyBlocks, timeRange, toClock, toMinutes, weekRuns } from './roadmap-day';
import { categoryLabels } from './task-copy';
import { isDeleteShortcut, typing } from './task-modal';
import { WeekBrief } from './week-brief';
import { NextStudyDay } from './next-study-day';
import { useScrollChain } from './scroll-chain';
import type { Session, WeeklyObjective, WeekSummary } from './types';


const Chevron = ({ back = false }: { back?: boolean }) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={back ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></svg>;
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
const dayTitle = (day: string) => `${weekdayName(day)}, ${shortDate(day)}`;
export const weekRange = (day: string, startDay = 0) => { const first = weekStart(day, startDay), last = addDays(first, 6); return monthKey(first) === monthKey(last) ? `${dayOfMonth(first)}–${dayOfMonth(last)} ${monthName(last)}` : `${shortDate(first)} – ${shortDate(last)}`; };
export function planBounds({ plan, sessions, today }: ViewContext) {
 const edges = [plan.config.start_date, plan.config.target_date, today, ...sessions.map(item => item.date), ...plan.milestones.flatMap(item => [item.projected_start, item.projected_end])].filter((value): value is string => !!value).sort();
 return { first: edges[0], last: edges[edges.length - 1] };
}
const Plus = ({ size = 16 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

export function AddTaskButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
 return <button type="button" className="rv-btn sm rv-calendar-add" aria-haspopup="dialog" disabled={disabled} onClick={onClick}><Plus />Add task</button>;
}

function WeekStrip({ context, day }: { context: ViewContext; day: string }) {
 const { sessions, today, plan, go, lockedWeek } = context;
 return <div className="schedule-dates" role="group" aria-label="Days this week">
  {weekDates(day, plan.config.week_start_day).map(date => {
   const items = onDay(sessions, date);
   const done = items.filter(isDone).length;
   return <button key={date} type="button" aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}
    aria-label={`${fullDate(date)}${date === today ? ', today' : ''}: ${lockedWeek(date) !== null ? 'Premium. ' : ''}${done} of ${count(items.length, 'task')} done`}
    onClick={() => go('day', date)}>
    {weekdayName(date)}<strong>{dayOfMonth(date)}</strong>
    <span className="study-dots">{items.slice(0, 5).map(item => <i key={item.id} className={isDone(item) ? 'done' : item.checkpoint_key ? 'checkpoint' : ''} />)}</span>
   </button>;
  })}
 </div>;
}

export function TodayView({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, nowMinute, go, lockedWeek } = context;
 const week = lockedWeek(day);
 const items = onDay(sessions, day).sort(listOrder);
 const current = currentSession(items, today, nowMinute);
 const running = useRunningSession(day === today ? items.filter(item => !isDone(item)).map(item => item.id) : []);
 const focus = day < today ? null : items.find(item => item.id === running && !isDone(item)) ?? current ?? items.find(item => !isDone(item) && (day > today || !item.start_time || toMinutes(item.start_time) >= (nowMinute ?? 0)));
 const future = orderedMilestones(context.plan).flatMap(m => m.checkpoints ?? [])
  .filter(cp => cp.date > day && !cp.reached_at && lockedWeek(cp.date) === null).sort((a,b) => a.date.localeCompare(b.date))[0];
 return <section className="study-day-sheet" aria-label={fullDate(day)}>
  <WeekStrip context={context} day={day} />
  {focus && <FocusSession key={focus.id} context={context} editor={editor} session={focus} />}
  {day < today && <p className="rv-note">This day has passed. Unfinished sessions appear in Backlog.</p>}
  <DayCheckpoints context={context} day={day} />
  <section aria-label={day === today ? 'Done today' : 'Day progress'}>
   <div className="schedule-summary"><h3>{day === today ? 'Your day' : dayTitle(day)}</h3>
    <span>{items.filter(isDone).length} / {count(items.length, 'task')} · {shortLength(minutesOf(items.filter(item => !isDone(item))))} left</span>
   </div>
   <TaskList items={items.filter(item => item !== focus)} context={context} editor={editor} day={day} />
  </section>
  {week !== null && <PipPlanLock label={lockLabel(week)} />}
  {week === null && !items.length && !checkpointsOn(context, day).length && <p className="rv-empty">{day < today ? `Nothing was planned for ${fullDate(day)}.` : 'Nothing scheduled. Add a task or keep this day free.'}</p>}
  {future && <button type="button" className="study-checkpoint" onClick={() => go('day', future.date)}>
   <img src="/brand/pip-avatar.webp" alt="Pip" width="34" height="34" />
   <span>Next checkpoint on {dayTitle(future.date)}<strong>{future.title}</strong></span><Chevron />
  </button>}
  <NextStudyDay sessions={sessions} day={day} today={today} onDay={date => go('day', date)} onTask={item => editor.open(item.id)} />
 </section>;
}

const tileState = (session: Session) => isDone(session) ? 'done' : session.missed ? 'missed' : '';
export const HOUR = 52;
const ANY_ROW = 28;
const snapDown = (minutes: number) => Math.floor(minutes / 15) * 15;

const DAY_RANGE = { start: 0, end: 1440 };
function weekFocus(config: ViewContext['plan']['config'], dates: string[], items: Session[], blackouts: number[][]) {
 const starts = [...blackouts.map(span => span[0]), ...dates.flatMap(date => studyBlocks(config, date).map(span => span[0])), ...items.filter(item => item.start_time).map(item => toMinutes(item.start_time!))];
 return starts.length ? Math.max(0, Math.floor(Math.min(...starts) / 60) * 60 - 60) : 8 * 60;
}

const TILE_LINE = 15.6;
const TILE_PAD = 10;
const TILE_TAG = 16;
export function tileFit(height: number) {
 const room = height - TILE_PAD;
 const tag = room - TILE_TAG >= TILE_LINE * 2;
 return { lines: Math.max(1, Math.floor((tag ? room - TILE_TAG : room) / TILE_LINE)), tag };
}
export function TileText({ session, height }: { session: Session; height: number }) {
 const { lines, tag } = tileFit(height);
 return <>
  <span className="rv-cal-ev-title" style={{ WebkitLineClamp: lines }}>{isDone(session) && <Tick size={11} />}{session.checkpoint_key && <Star size={11} />}{session.title}</span>
  {tag && session.category && <span className="rv-cal-ev-time">{categoryLabels[session.category]}</span>}
 </>;
}

type Placed<T> = { session: T; start: number; end: number; lane: number; lanes: number };
export function placeTimed<T extends Pick<Session, 'start_time' | 'duration_minutes'>>(list: T[]): Placed<T>[] {
 const timed = list.filter(item => item.start_time).map(session => ({ session, start: toMinutes(session.start_time!), end: Math.min(1440, toMinutes(session.start_time!) + session.duration_minutes), lane: 0, lanes: 1 }))
  .sort((a, b) => a.start - b.start || b.end - a.end);
 let cluster: Placed<T>[] = [], ends: number[] = [], clusterEnd = -1;
 const flush = () => { cluster.forEach(item => { item.lanes = ends.length; }); cluster = []; ends = []; };
 for (const item of timed) {
  if (item.start >= clusterEnd) flush();
  const free = ends.findIndex(end => end <= item.start);
  item.lane = free < 0 ? ends.length : free;
  ends[item.lane] = item.end;
  cluster.push(item); clusterEnd = Math.max(clusterEnd, item.end);
 }
 flush();
 return timed;
}

type SlotPress = { date: string; pointer: number; anchor: number; column: HTMLDivElement } & (
 { kind: 'drag' } | { kind: 'hold'; x: number; y: number; time: number }
);
type SlotSelection = { date: string; start: number; end: number };
const HOLD_MS = 100;
const HOLD_SLOP = 6;
const MAX_SLOT_MINUTES = 480;

export function useSlotDrag(range: { start: number; end: number }, pick: (date: string, slot: { time: string; minutes: number }) => void) {
 const [drag, setDrag] = useState<SlotSelection | null>(null);
 const press = useRef<SlotPress | null>(null);
 const clear = () => { press.current = null; setDrag(null); };
 useEffect(() => {
  const cancel = (event: KeyboardEvent) => {
   const active = press.current;
   if (event.key !== 'Escape' || !active) return;
   clear();
   if (active.column.hasPointerCapture?.(active.pointer)) active.column.releasePointerCapture(active.pointer);
  };
  window.addEventListener('keydown', cancel);
  return () => window.removeEventListener('keydown', cancel);
 }, []);
 const offsetAt = (event: PointerEvent<HTMLDivElement>) => (event.clientY - event.currentTarget.getBoundingClientRect().top) / HOUR * 60;
 const selection = ({ date, anchor }: SlotPress, event: PointerEvent<HTMLDivElement>, earliest: number): SlotSelection => {
  const boundary = range.start + Math.round(offsetAt(event) / 15) * 15;
  const endPoint = Math.max(range.start, Math.ceil(earliest / 15) * 15, anchor - MAX_SLOT_MINUTES, Math.min(range.end, anchor + MAX_SLOT_MINUTES, boundary));
  return { date, start: Math.min(anchor, endPoint), end: Math.max(anchor, endPoint) };
 };
 const movedTouch = (active: Extract<SlotPress, { kind: 'hold' }>, event: PointerEvent<HTMLDivElement>) => Math.hypot(event.clientX - active.x, event.clientY - active.y) > HOLD_SLOP;
 const activeAt = (date: string, event: PointerEvent<HTMLDivElement>) => {
  const active = press.current;
  return active?.pointer === event.pointerId && active.date === date ? active : null;
 };
 const handlers = (date: string, enabled: boolean, earliestStart: number) => ({
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
   if (!enabled || !event.isPrimary || event.button !== 0 || event.target !== event.currentTarget || press.current) return;
   const column = event.currentTarget, pointer = event.pointerId;
   const offset = offsetAt(event);
   const earliest = Math.max(range.start, Math.ceil(earliestStart / 15) * 15);
   if (range.start + offset < earliestStart || earliest >= range.end) return;
   if (event.pointerType === 'touch') {
    const anchor = Math.max(earliest, Math.min(range.end - 15, range.start + snapDown(offset)));
    press.current = { kind: 'hold', date, pointer, column, anchor, x: event.clientX, y: event.clientY, time: event.timeStamp };
    return;
   }
   const anchor = Math.max(earliest, Math.min(range.end, range.start + Math.round(offset / 15) * 15));
   press.current = { kind: 'drag', date, pointer, column, anchor };
   column.setPointerCapture?.(pointer);
  },
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
   const active = activeAt(date, event);
   if (!active) return;
   if (!enabled || active.anchor < earliestStart || (active.kind === 'hold' && movedTouch(active, event))) { clear(); return; }
   if (active.kind === 'hold') return;
   const next = selection(active, event, earliestStart);
   setDrag(next.start < next.end ? next : null);
  },
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
   const active = activeAt(date, event);
   if (!active) return;
   clear();
   if (!enabled || active.anchor < earliestStart) return;
   if (active.kind === 'hold' && (event.timeStamp - active.time < HOLD_MS || movedTouch(active, event))) return;
   const { start, end } = active.kind === 'hold'
    ? { start: active.anchor, end: Math.min(active.anchor + 30, range.end) }
    : selection(active, event, earliestStart);
   if (end > start) pick(date, { time: toClock(start), minutes: end - start });
  },
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => { if (activeAt(date, event)) clear(); },
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => { if (activeAt(date, event)) clear(); },
 });
 return { drag, handlers };
}

type Moving = { id: string; grab: number; minutes: number; date: string; start: number };
function useTileMove(scroller: RefObject<HTMLDivElement | null>, draggable: (session: Session) => boolean, commit: (session: Session, date: string, start: number) => void) {
 const [moving, setMoving] = useState<Moving | null>(null);
 const hold = useRef<{ timer: ReturnType<typeof setTimeout>; pointer: number; x: number; y: number } | null>(null);
 const swallow = useRef(false);
 const cancelHold = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = null; } };
 useEffect(() => cancelHold, []);
 const locate = (x: number, y: number, grab: number, minutes: number) => {
  for (const body of scroller.current?.querySelectorAll<HTMLElement>('.rv-cal-body[data-date]') ?? []) {
   const box = body.getBoundingClientRect();
   if (x >= box.left && x < box.right) return { date: body.dataset.date!, start: Math.min(DAY_RANGE.end - minutes, Math.max(DAY_RANGE.start, snapDown((y - box.top) / HOUR * 60 - grab))) };
  }
  return null;
 };
 const handlers = (session: Session) => ({
  onPointerDown: (event: PointerEvent<HTMLElement>) => {
   if (!event.isPrimary || event.button !== 0 || event.pointerType === 'touch' || !draggable(session)) return;
   swallow.current = false;
   cancelHold();
   const element = event.currentTarget, pointer = event.pointerId;
   const grab = (event.clientY - element.getBoundingClientRect().top) / HOUR * 60;
   element.setPointerCapture?.(pointer);
   hold.current = { pointer, x: event.clientX, y: event.clientY, timer: setTimeout(() => {
    hold.current = null;
    setMoving({ id: session.id, grab, minutes: session.duration_minutes, date: session.date, start: toMinutes(session.start_time!) });
   }, HOLD_MS) };
  },
  onPointerMove: (event: PointerEvent<HTMLElement>) => {
   if (hold.current?.pointer === event.pointerId) { if (Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > HOLD_SLOP) cancelHold(); return; }
   if (!moving || moving.id !== session.id) return;
   const box = scroller.current?.getBoundingClientRect();
   if (box && scroller.current) { if (event.clientY < box.top + 40) scroller.current.scrollTop -= 14; else if (event.clientY > box.bottom - 40) scroller.current.scrollTop += 14; }
   const at = locate(event.clientX, event.clientY, moving.grab, moving.minutes);
   if (at && (at.date !== moving.date || at.start !== moving.start)) setMoving({ ...moving, ...at });
  },
  onPointerUp: () => {
   if (hold.current) { cancelHold(); return; }
   if (!moving || moving.id !== session.id) return;
   swallow.current = true;
   setMoving(null);
   commit(session, moving.date, moving.start);
  },
  onPointerCancel: () => { cancelHold(); setMoving(null); },
  click: (open: () => void) => { if (swallow.current) { swallow.current = false; return; } open(); },
 });
 return { moving, handlers };
}

export function WeekView({ context, day, editor, brief, planWeek, summary, scroll }: { scroll: RefObject<{ week: string; top: number; left: number } | null>; summary?: WeekSummary; context: ViewContext; day: string; editor: TaskEditor; brief?: WeeklyObjective; planWeek?: { label: string; run: () => void } | null }) {
 const { sessions, today, plan, frozen, go, nowMinute, lockedWeek } = context;
 const dates = weekDates(day, plan.config.week_start_day);
 const duration = plan.config.preferred_session_minutes || 30;
 const openings = useStudyTimes(context.actions.freeTimes, context.version, duration, today, nowMinute, (context.addFrozen ?? frozen) || dates[6] < today || dates[0] > addDays(today, 13));
 const locks = weekRuns(dates.map(lockedWeek));
 const items = sessions.filter(item => dates.includes(item.date));
 const days = dates.map(date => ({
  date,
  locked: lockedWeek(date) !== null,
  list: onDay(items, date).sort(listOrder),
  blocked: blockedOutDay(plan.config, date),
  blackouts: (plan.config.blackouts ?? []).flatMap(rule =>
   rule.start_time && rule.end_time && blackoutOn(rule, date) ? [[toMinutes(rule.start_time), toMinutes(rule.end_time)]] : []),
 }));
 const range = DAY_RANGE;
 const focus = weekFocus(plan.config, dates, items, days.flatMap(entry => entry.blackouts));
 const weekHasToday = dates.includes(today);
 const next = items.filter(item => !isDone(item) && item.start_time && (item.date > today || (item.date === today && toMinutes(item.start_time) + item.duration_minutes > (nowMinute ?? 0))))
  .sort((a,b) => a.date.localeCompare(b.date) || listOrder(a,b))[0];
 const scroller = useRef<HTMLDivElement>(null);
 useScrollChain(scroller);
 useEffect(() => {
  const grid = scroller.current;
  if (!grid) return;
  if (scroll.current?.week === dates[0]) {
   grid.scrollTop = scroll.current.top; grid.scrollLeft = scroll.current.left;
   return;
  }
  grid.scrollTop = Math.max(0, (focus - range.start) / 60 * HOUR - 10);
  const todayColumn = grid.querySelector(`[data-date="${day}"]`); const gutter = grid?.querySelector('.rv-cal-gutter');
  if (grid && todayColumn && gutter && window.matchMedia?.('(max-width: 600px)').matches) grid.scrollLeft += todayColumn.getBoundingClientRect().left - gutter.getBoundingClientRect().right;
 }, [dates[0]]);
 const height = (range.end - range.start) / 60 * HOUR;
 const top = (minute: number) => (minute - range.start) / 60 * HOUR;
 const anyRows = Math.max(1, ...days.map(entry => entry.list.filter(item => !item.start_time).length));
 const planned = minutesOf(items);
 const dropOpen = (date: string) => date >= today && !blockedOutDay(plan.config, date) && !frozen;
 const addOpen = (date: string) => !blockedOutDay(plan.config, date) && !(context.addFrozen ?? frozen);
 const { drag, handlers } = useSlotDrag(range, (date, slot) => editor.startNew(date, slot));
 const dropClash = (session: Session, date: string, start: number) => clashWith(onDay(sessions, date).filter(item => item.id !== session.id), toClock(start), session.duration_minutes);
 const { moving, handlers: tile } = useTileMove(scroller, session => !!session.start_time && !isDone(session) && dropOpen(session.date),
  (session, date, start) => { if ((date === session.date && toClock(start) === session.start_time) || !dropOpen(date) || dropClash(session, date, start)) return; void context.actions.saveSession(session.id, { date, start_time: toClock(start) }, false).then(saved => {
   if (saved) context.onMoved?.(session, `Moved “${session.title}” to ${fullDate(date)}, ${toClock(start)}.`);
  }); });
 const tileEvents = (item: Session) => { const { click: _click, ...events } = tile(item); return events; };
 const movingSession = moving ? sessions.find(item => item.id === moving.id) : undefined;
 const askDelete = (event: ReactKeyboardEvent<HTMLElement>, id: string) => { if (frozen || !isDeleteShortcut(event) || typing(event.target)) return; event.preventDefault(); editor.open(id, true); };
 const hours = Array.from({ length: (range.end - range.start) / 60 - 1 }, (_, index) => range.start + (index + 1) * 60);
 const label = (item: Session) => { const state = tileState(item); return `${item.title}, ${item.start_time ? timeRange(item) : 'any time'}, ${shortLength(item.duration_minutes)}${state ? `, ${state}` : ''}`; };
 return <>
 <section className="rv-week" aria-label={`Week of ${fullDate(dates[0])}`}>
  <div className="study-week-heading">
   <div><h3>{summary?.focus || (brief && lockedWeek(brief.week_start) === null && brief.objective) || 'This week’s schedule'}</h3>
    <p>{shortLength(minutesOf(items.filter(isDone)))} studied of {shortLength(planned)} planned · {items.filter(isDone).length} of {count(items.length, 'task')} done</p></div>
   {summary && <button className="rv-btn sm" type="button" onClick={() => go('week-overview')}>Week overview <Chevron /></button>}
  </div>
  {brief && lockedWeek(brief.week_start) === null && dates[6] >= today && <details className="study-brief" open={planWeek ? true : undefined}><summary>Weekly brief</summary><WeekBrief week={brief} planWeek={planWeek} frozen={frozen} /></details>}
  {locks.length > 0 && <div className="rv-week-locks">{locks.map(run => <PipPlanLock key={run.from} label={lockLabel(run.firstWeek, run.lastWeek)} style={{ gridColumn: `${run.from + 2} / ${run.to + 3}` }} />)}</div>}
  <div ref={scroller} onScroll={event => { scroll.current = { week: dates[0], top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft }; }} className={`rv-week-scroll${moving ? ' moving' : ''}`}><div className="rv-cal" style={{ gridTemplateColumns: '48px repeat(7, minmax(0, 1fr))', '--rv-any': `${anyRows * ANY_ROW + 10}px` } as CSSProperties}>
   <div className="rv-cal-gutter" aria-hidden="true" style={{ gridColumn: 1, gridRow: 1 }}>
    <div className="rv-cal-head" /><div className="rv-cal-any">Anytime</div>
    <div className="rv-cal-hours" style={{ height }}>{hours.map(minute => <span key={minute} style={{ top: top(minute) }}>{clockText(toClock(minute))}</span>)}</div>
   </div>
   {days.map(({ date, locked, list, blocked, blackouts }, column) => { const isToday = date === today; const open = addOpen(date);
    const dayMinutes = minutesOf(list);
    const opening = open && !locked && duration >= 25 && openings.find(option => option.date === date);
    return <div key={date} className={`rv-cal-day${isToday ? ' today' : ''}${blocked ? ' blocked' : ''}`} style={{ gridColumn: column + 2, gridRow: 1 }} role="group" aria-label={`${weekdayName(date)} ${shortDate(date)}${isToday ? ', today' : ''}${locked ? ', Premium' : ''}`}>
     <h3 className="rv-cal-head"><button type="button" className="rv-cal-day-link" aria-label={`Open ${fullDate(date)} in Day`} onClick={() => editor.leave(() => { editor.cancelNew(); go('day', date); })}>
      <span className="rv-cal-name">{weekdayName(date)} <b>{dayOfMonth(date)}</b></span><small>{blocked ? 'Blocked out' : dayMinutes ? shortLength(dayMinutes) : ' '}</small>
     </button></h3>
     <div className="rv-cal-any">{list.filter(item => !item.start_time).map(item => <button key={item.id} type="button" className={`rv-cal-chip ${tileState(item)}${item.checkpoint_key ? ' cp' : ''}`} aria-haspopup="dialog" aria-label={label(item)} title={item.title} onKeyDown={event => askDelete(event, item.id)} onClick={() => editor.open(item.id)}>{isDone(item) && <Tick size={11} />}{item.checkpoint_key && <Star size={11} />}{item.title}</button>)}</div>
     <div className={`rv-cal-body${open ? ' open' : ''}`} data-date={date} style={{ height }} {...handlers(date, open, earliestTaskStart(date, today, nowMinute))}>
      {opening && <button type="button" className="study-opening" aria-label={`Add ${shortLength(duration)} on ${fullDate(date)} at ${opening.time}`}
       style={{ top: top(toMinutes(opening.time)) + 1, height: duration / 60 * HOUR - 2 }} onPointerDown={event => event.stopPropagation()}
       onClick={event => { event.stopPropagation(); editor.startNew(date, { time: opening.time, minutes: duration }); }}>+ {opening.time}</button>}
      {!blocked && blackouts.map(([start, end], index) => <div key={index} className="rv-cal-blackout" role="img" aria-label={`Blocked out ${spanText(start, end)}`} style={{ top: top(start), height: top(end) - top(start) }} />)}
      {context.busyDays?.get(date)?.map(span => <div key={span.start} className="study-busy" role="img" aria-label={busyLabel(span)} style={{ top: top(span.start), height: top(span.end - span.start) }}>{span.end - span.start >= 30 && 'Busy'}</div>)}
      {placeTimed(list).map(({ session: item, start, end, lane, lanes }) => { const short = end - start < 30;
       return <button key={item.id} type="button" className={`rv-cal-ev ${tileState(item)}${next?.id === item.id ? ' current' : ''}${item.checkpoint_key ? ' cp' : ''}${short ? ' short' : ''}${moving?.id === item.id ? ' lifted' : ''}`} aria-haspopup="dialog" aria-label={label(item)} title={item.title} {...tileEvents(item)} onKeyDown={event => askDelete(event, item.id)} onClick={() => tile(item).click(() => editor.open(item.id))}
        style={{ top: top(start) + 1, height: Math.max((end - start) / 60 * HOUR - 3, 18), left: `calc(${lane / lanes * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)` }}>
        <TileText session={item} height={Math.max((end - start) / 60 * HOUR - 3, 18)} />
       </button>; })}
      {weekHasToday && nowMinute !== null && nowMinute >= range.start && nowMinute <= range.end && <i className={`rv-cal-now${isToday ? ' today' : ''}`} style={{ top: top(nowMinute) }} aria-hidden="true">{isToday && <b>{clockText(toClock(nowMinute))}</b>}</i>}
      {moving?.date === date && movingSession && <div className={`rv-cal-ghost${!dropOpen(date) || dropClash(movingSession, date, moving.start) ? ' bad' : ''}`} aria-hidden="true" style={{ top: top(moving.start) + 1, height: moving.minutes / 60 * HOUR - 3 }}>{movingSession.title}<span>{spanText(moving.start, moving.start + moving.minutes)}</span></div>}
      {open && drag?.date === date && <div className="rv-cal-ghost" aria-hidden="true" style={{ top: top(drag.start) + 1, height: (drag.end - drag.start) / 60 * HOUR - 3 }}>New task<span>{spanText(drag.start, drag.end)}</span></div>}
     </div>
     {!list.length && !locked && <span className="rv-vh">No sessions</span>}
    </div>; })}
  </div></div>
  {!items.length && !locks.length && !(brief && dates[6] >= today) && <p className="rv-empty">{dates[6] < today ? 'No sessions were planned for this week.' : 'Sessions for this week aren’t planned yet. Plan the next week from your milestone outline.'}</p>}
 </section>
 </>;
}

export function MonthView({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, plan, go, lockedWeek, frozen } = context;
 const start = plan.config.week_start_day;
 const viewedMonth = monthKey(day);
 const rows = monthWeeks(day, start).map(monday => ({ monday, dates: weekDates(monday, start) }));
 const monthDates = rows.flatMap(row => row.dates).filter(date => monthKey(date) === viewedMonth);
 const locked = monthDates.every(date => lockedWeek(date) !== null);
 const groups = monthLockGroups(rows, locked ? () => null : lockedWeek);
 const selected = onDay(sessions, day);
 const spans = orderedMilestones(plan).filter(m => m.projected_start <= day && day <= m.projected_end && lockedWeek(day) === null);
 return <section className="study-month" aria-label={monthTitle(day)}>
  {locked && <PipPlanLock className="rv-month-locked" label="This month’s curated plan requires Premium" />}
  <div className="rv-month-scroll">
   <div className="study-month-names" aria-hidden="true">{rows[0].dates.map(date => <span key={date}>{weekdayName(date)}</span>)}</div>
   {groups.map(group => <div key={group.rows[0].monday}>
    {group.rows.map(({ monday, dates }) => <div className="rv-month-days" key={monday}>
     {dates.map(date => {
      const items = onDay(sessions, date);
      const total = minutesOf(items);
      const finished = minutesOf(items.filter(isDone));
      const checkpoint = checkpointsOn(context, date)[0]?.checkpoint;
      const meta = [fullDate(date), total ? shortLength(total) : '', checkpoint?.title, lockedWeek(date) !== null ? 'Premium' : ''].filter(Boolean).join(', ');
      return <button type="button" className={`rv-cell study-date${monthKey(date) !== viewedMonth ? ' outside' : ''}`} key={date}
       title={meta} aria-label={meta} aria-current={today === date ? 'date' : undefined} aria-pressed={date === day}
       onClick={() => go('month', date)} onDoubleClick={() => { if (!(context.addFrozen ?? frozen)) editor.startNew(date); }}>
       {dayOfMonth(date)}{checkpoint && <Star size={13} />}
       <span className="study-load">{[finished, total - finished].map((minutes, groupIndex) => minutes > 0 && <i key={groupIndex} style={{ width: `${100 * minutes / Math.max(240, total)}%` }} className={groupIndex ? '' : 'done'} />)}</span>
      </button>;
     })}
    </div>)}
    {group.lock && <div className="rv-month-locks"><PipPlanLock label={group.lock.label} style={{ gridColumn: group.lock.gridColumn }} /></div>}
   </div>)}
  </div>
  <div className="study-legend"><span>Planned</span><span>Done</span><span><Star /> Checkpoint</span>
   <button type="button" className="rv-link" onClick={() => go('milestones')}>Open milestones</button>
  </div>
  <div className="schedule-summary"><h3>{dayTitle(day)} · {shortLength(minutesOf(selected))}</h3>
   <button type="button" className="rv-btn sm" onClick={() => go('day', day)}>Open day <Chevron /></button>
  </div>
  {spans.map(m => <button className="rv-link study-milestone" key={m.id} type="button" onClick={() => go('milestones')}>{m.title}</button>)}
  <DayCheckpoints context={context} day={day} />
  <TaskList items={selected} context={context} editor={editor} day={day} />
  {!selected.length && lockedWeek(day) === null && <p className="rv-empty">No study scheduled for this day.</p>}
 </section>;
}
export { Tick };
