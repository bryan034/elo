"use client";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { openPremium } from '@/lib/api/premium';
import { Backlog } from './backlog';
import { DayCheckpoints, Flag, checkpointsOn } from './day-checkpoints';
import { TaskList, Tick, type TaskEditor, type ViewContext } from './day-list';
import { addDays, addMonths, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekColumns, weekDates, weekStart, weekdayName } from './roadmap-calendar';
import { blackoutOn, blockedOutDay, clashWith, clockText, currentSession, isDone, listOrder, minutesOf, onDay, orderedMilestones, shortLength, spacedSpanText, spanText, studyBlocks, taskBlocks, timeRange, toClock, toMinutes, weekRuns } from './roadmap-day';
import { LockedPreview } from './overview';
import { LockOverlay, lockLabel } from './week-lock';
import { categoryLabels } from './task-copy';
import { WeekBrief } from './week-brief';
import { NextStudyDay } from './next-study-day';
import { useScrollChain } from './scroll-chain';
import type { Session, WeeklyObjective } from './types';

const Chevron = ({ back = false }: { back?: boolean }) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={back ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></svg>;
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
const dayTitle = (day: string) => `${weekdayName(day)}, ${shortDate(day)}`;
export const weekRange = (day: string, startDay = 0) => { const first = weekStart(day, startDay), last = addDays(first, 6); return monthKey(first) === monthKey(last) ? `${dayOfMonth(first)}–${dayOfMonth(last)} ${monthName(last)}` : `${shortDate(first)} – ${shortDate(last)}`; };
export function planBounds({ plan, sessions, today }: ViewContext) {
 const edges = [plan.config.start_date, plan.config.target_date, today, ...sessions.map(item => item.date), ...plan.milestones.flatMap(item => [item.projected_start, item.projected_end])].filter((value): value is string => !!value).sort();
 return { first: edges[0], last: edges[edges.length - 1] };
}
function upcoming(sessions: Session[], day: string, after: number) {
 return sessions.filter(item => !isDone(item) && item.start_time && (item.date > day || (item.date === day && toMinutes(item.start_time) >= after)))
  .sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b))[0] ?? null;
}

const Plus = ({ size = 16 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

function WeekStrip({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, plan, go } = context;
 const startDay = plan.config.week_start_day;
 const dates = weekDates(day, startDay);
 const { first, last } = planBounds(context);
 const circumference = 2 * Math.PI * 26;
 const pick = (date: string) => editor.leave(() => { editor.cancelNew(); go('day', date); });
 const back = addDays(day, -7), ahead = addDays(day, 7);
 return <div className="rv-strip-wrap">
  <div className="rv-strip-head">
   <span>{weekRange(day, startDay)}</span>
   <div className="rv-nav">
    <button className="rv-ico" type="button" aria-label="Previous week" disabled={addDays(dates[0], -1) < first} onClick={() => pick(back < first ? first : back)}><Chevron back /></button>
    <button className="rv-ico" type="button" aria-label="Next week" disabled={addDays(dates[6], 1) > last} onClick={() => pick(ahead > last ? last : ahead)}><Chevron /></button>
   </div>
  </div>
  <div className="rv-strip" role="group" aria-label="Days this week">
   {dates.map(date => { const locked = context.lockedWeek(date) !== null; const items = locked ? [] : onDay(sessions, date); const done = items.filter(isDone).length; const share = items.length ? done / items.length : 0;
    return <button key={date} type="button" className={`rv-strip-day${date === today ? ' today' : ''}`} aria-pressed={date === day}
     aria-label={`${weekdayName(date)} ${shortDate(date)}${date === today ? ', today' : ''}: ${locked ? 'Premium' : `${done} of ${count(items.length, 'task')} done`}. Show this day’s to-do list.`} onClick={() => pick(date)}>
     <span className="rv-strip-name">{weekdayName(date)}</span>
     <span className="rv-strip-ring"><svg viewBox="0 0 64 64" aria-hidden="true">
      {date === today && <circle cx="32" cy="32" r="30.5" fill="none" stroke="var(--mint)" strokeWidth="3" />}
      <circle className="rv-ring-track" cx="32" cy="32" r="26" />
      {share > 0 && <circle className="rv-ring-fill" cx="32" cy="32" r="26" strokeDasharray={circumference.toFixed(1)} strokeDashoffset={(circumference * (1 - share)).toFixed(1)} transform="rotate(-90 32 32)" />}
     </svg><span>{dayOfMonth(date)}</span></span>
    </button>; })}
  </div>
 </div>;
}

function scrollToRow(id: string) {
 const row = document.getElementById(`row-${id}`);
 row?.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
 row?.querySelector<HTMLElement>('.rv-ttl')?.focus({ preventScroll: true });
}

function DayRail({ context, day, items, next, showNext, editor }: { context: ViewContext; day: string; items: Session[]; next: Session | null; showNext: boolean; editor: TaskEditor }) {
 const { today } = context;
 const isToday = day === today;
 const done = items.filter(isDone).length;
 const percent = items.length ? Math.round(done / items.length * 100) : 0;
 const open = items.filter(item => !isDone(item));
 const finished = items.filter(isDone);
 const rows = [
  ...taskBlocks(open).map(([start, end]) => ({ key: `open-${start}`, label: spacedSpanText(start, end), minutes: end - start, done: false })),
  ...(minutesOf(open.filter(item => !item.start_time)) ? [{ key: 'open-any', label: 'Any time', minutes: minutesOf(open.filter(item => !item.start_time)), done: false }] : []),
  ...taskBlocks(finished).map(([start, end]) => ({ key: `done-${start}`, label: spacedSpanText(start, end), minutes: end - start, done: true })),
  ...(minutesOf(finished.filter(item => !item.start_time)) ? [{ key: 'done-any', label: 'Any time', minutes: minutesOf(finished.filter(item => !item.start_time)), done: true }] : []),
 ];
 const upNext = rows.find(row => !row.done)?.key;
 const name = isToday ? 'today' : `on ${weekdayName(day)}`;
 return <aside className="rv-rail rv-day-rail" aria-label={isToday ? 'Today at a glance' : `${weekdayName(day)} at a glance`}>
  <section className="rv-card rv-glance" aria-labelledby="done-h">
   <h2 id="done-h" className="rv-lab">Done {name}</h2>
   <p className="rv-big">{done}<span> / {items.length} {items.length === 1 ? 'task' : 'tasks'}</span></p>
   <div className="rv-bar thin ink" role="progressbar" aria-label={`Tasks done ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
  </section>
  {showNext && <section className="rv-card rv-glance" aria-labelledby="next-h">
   <h2 id="next-h" className="rv-lab">Up next</h2>
   {next ? <button type="button" className="rv-rail-task" onClick={() => next.date === day ? scrollToRow(next.id) : context.go('day', next.date)}>
    <strong>{next.title}</strong>{' '}<span>{next.date === day ? '' : `${next.date === addDays(today, 1) ? 'Tomorrow' : weekdayName(next.date)}, `}{timeRange(next)} · {shortLength(next.duration_minutes)}</span>
   </button> : <p className="rv-note">Nothing else is scheduled.</p>}
  </section>}
  <section className="rv-card rv-glance" aria-labelledby="study-h">
   <h2 id="study-h" className="rv-lab">Study {name}</h2>
   <p className="rv-big">{shortLength(minutesOf(open))}<span> left</span></p>
   {rows.length > 0 && <ul className="rv-blocks">
    {rows.map(row => <li key={row.key} className={row.done ? 'done' : row.key === upNext ? 'next' : undefined}><span>{row.label}</span><span>{shortLength(row.minutes)}</span></li>)}
   </ul>}
  </section>
  <NextStudyDay sessions={context.sessions} day={day} today={today} lockedWeek={context.lockedWeek} onDay={date => editor.leave(() => { editor.cancelNew(); context.go('day', date); })} onTask={item => editor.open(item.id)} />
 </aside>;
}

function LockedDay({ context, day, editor, week }: { context: ViewContext; day: string; editor: TaskEditor; week: number }) {
 return <div className="rv-cols">
  <section className="rv-card wide rv-main rv-today" aria-labelledby="day-title">
   <h2 id="day-title" className="rv-title">{day === context.today ? 'Today' : dayTitle(day)}</h2>
   <WeekStrip context={context} day={day} editor={editor} />
   <div className="rv-day-locked"><LockedPreview label={lockLabel(week)} /></div>
  </section>
  <div className="rv-rail rv-rail-locked" aria-hidden="true">{[0, 1, 2].map(card => <div key={card} className="rv-card"><i /><i /></div>)}</div>
 </div>;
}

export function TodayView({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, frozen, nowMinute, go, lockedWeek } = context;
 const week = lockedWeek(day);
 if (week !== null) return <LockedDay context={context} day={day} editor={editor} week={week} />;
 const items = onDay(sessions, day);
 const isToday = day === today;
 const current = isToday ? currentSession(items, today, nowMinute) : null;
 const next = day >= today ? upcoming(sessions.filter(item => item.id !== current?.id), day, isToday ? nowMinute ?? 0 : 0) : null;
 const focus = isToday ? current ?? next : null;
 const remaining = current?.start_time && nowMinute !== null ? toMinutes(current.start_time) + current.duration_minutes - nowMinute : null;
 return <div className="rv-cols">
  <section className="rv-card wide rv-main rv-today" aria-labelledby="day-title">
   <h2 id="day-title" className="rv-title">{isToday ? 'Today' : dayTitle(day)}</h2>
   {focus && <button type="button" className="rv-focus" aria-haspopup={focus.date === today ? 'dialog' : undefined}
    onClick={() => focus.date === today ? editor.open(focus.id) : go('day', focus.date)}>
    <span className="rv-focus-status">{current ? 'Now' : 'Up next'}</span>{' '}
    <strong>{focus.title}</strong>{' '}
    <span className="rv-focus-time">{focus.date !== today && `${focus.date === addDays(today, 1) ? 'Tomorrow' : dayTitle(focus.date)}, `}
     {timeRange(focus)}{remaining !== null && ` · ${shortLength(remaining)} left`}</span>
   </button>}
   <WeekStrip context={context} day={day} editor={editor} />
   {day < today && <p className="rv-note">This day has passed. You can still tick or untick tasks; anything left unticked goes to your backlog.</p>}
   {isToday && <Backlog context={context} />}
   <DayCheckpoints context={context} day={day} />
   <TaskList items={items} context={context} editor={editor} nextId={next?.id} currentId={current?.id} />
   {!items.length && !checkpointsOn(context, day).length && <p className="rv-empty">{day < today ? `Nothing was planned for ${fullDate(day)}.` : `Nothing planned for ${isToday ? 'today' : 'this day'} yet.`}</p>}
   {day >= today && <button type="button" className="rv-btn rv-add" disabled={frozen} aria-haspopup="dialog" onClick={() => editor.startNew(day)}><Plus />Add a task</button>}
  </section>
  <DayRail context={context} day={day} items={items} next={next} showNext={day > today || !!current} editor={editor} />
 </div>;
}

const tileState = (session: Session) => isDone(session) ? 'done' : session.missed ? 'missed' : '';
export const HOUR = 52;
const ANY_ROW = 28;
const snapDown = (minutes: number) => Math.floor(minutes / 15) * 15;

const DAY_RANGE = { start: 0, end: 1440 };
/** Picks the minute the week grid scrolls to: an hour before the earliest timed task, study block or blackout. */
function weekFocus(config: ViewContext['plan']['config'], dates: string[], items: Session[], blackouts: number[][]) {
 const starts = [...blackouts.map(span => span[0]), ...dates.flatMap(date => studyBlocks(config, date).map(span => span[0])), ...items.filter(item => item.start_time).map(item => toMinutes(item.start_time!))];
 return starts.length ? Math.max(0, Math.floor(Math.min(...starts) / 60) * 60 - 60) : 8 * 60;
}

const TILE_LINE = 15.6;
const TILE_PAD = 10;
const TILE_TAG = 16;
/** Fits a week tile's title into whole lines, keeping the category tag only when two title lines still fit beside it. */
export function tileFit(height: number) {
 const room = height - TILE_PAD;
 const tag = room - TILE_TAG >= TILE_LINE * 2;
 return { lines: Math.max(1, Math.floor((tag ? room - TILE_TAG : room) / TILE_LINE)), tag };
}
export function TileText({ session, height }: { session: Session; height: number }) {
 const { lines, tag } = tileFit(height);
 return <>
  <span className="rv-cal-ev-title" style={{ WebkitLineClamp: lines }}>{isDone(session) && <Tick size={11} />}{session.title}</span>
  {tag && session.category && <span className="rv-cal-ev-time">{categoryLabels[session.category]}</span>}
 </>;
}

type Placed = { session: Session; start: number; end: number; lane: number; lanes: number };
/** Lays a day's timed tasks into side-by-side lanes so overlapping tasks share the column width. */
export function placeTimed(list: Session[]): Placed[] {
 const timed = list.filter(item => item.start_time).map(session => ({ session, start: toMinutes(session.start_time!), end: toMinutes(session.start_time!) + session.duration_minutes, lane: 0, lanes: 1 }))
  .sort((a, b) => a.start - b.start || b.end - a.end);
 let cluster: Placed[] = [], ends: number[] = [], clusterEnd = -1;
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

type Drag = { date: string; pointer: number; anchor: number; current: number; moved: boolean; touch: boolean; y: number };
const HOLD_MS = 100;
const HOLD_SLOP = 6;
/** Starts a new task only after the pointer is held on an empty slot, then lets the user drag to size it. */
function useSlotDrag(range: { start: number; end: number }, pick: (date: string, slot: { time: string; minutes: number }) => void) {
 const [drag, setDrag] = useState<Drag | null>(null);
 const hold = useRef<{ timer: ReturnType<typeof setTimeout>; pointer: number; y: number } | null>(null);
 const cancelHold = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = null; } };
 useEffect(() => cancelHold, []);
 const minuteAt = (event: PointerEvent<HTMLDivElement>) => Math.min(range.end - 15, Math.max(range.start, range.start + snapDown((event.clientY - event.currentTarget.getBoundingClientRect().top) / HOUR * 60)));
 const span = (value: Drag) => { const start = Math.min(value.anchor, value.current); return { start, end: value.moved ? Math.max(value.anchor, value.current) + 15 : Math.min(start + 30, range.end) }; };
 const handlers = (date: string) => ({
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
   if (!event.isPrimary || event.button !== 0 || event.target !== event.currentTarget) return;
   const touch = event.pointerType === 'touch';
   if (!touch) event.currentTarget.setPointerCapture?.(event.pointerId);
   const minute = minuteAt(event);
   const pointer = event.pointerId, y = event.clientY;
   cancelHold();
   hold.current = { pointer, y, timer: setTimeout(() => { hold.current = null; setDrag({ date, pointer, anchor: minute, current: minute, moved: false, touch, y }); }, HOLD_MS) };
  },
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
   if (hold.current?.pointer === event.pointerId) { if (Math.abs(event.clientY - hold.current.y) > HOLD_SLOP) cancelHold(); return; }
   if (!drag || drag.pointer !== event.pointerId || drag.date !== date) return;
   if (drag.touch) { if (Math.abs(event.clientY - drag.y) > 8) setDrag(null); return; }
   const current = minuteAt(event);
   if (current !== drag.current || (!drag.moved && Math.abs(event.clientY - drag.y) > 4)) setDrag({ ...drag, current, moved: drag.moved || current !== drag.anchor });
  },
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
   if (hold.current?.pointer === event.pointerId) { cancelHold(); return; }
   if (!drag || drag.pointer !== event.pointerId) return;
   const { start, end } = span(drag);
   setDrag(null);
   pick(drag.date, { time: toClock(start), minutes: Math.min(end, 1440) - start });
  },
  onPointerCancel: () => { cancelHold(); setDrag(null); },
 });
 return { drag: drag && !drag.touch ? { date: drag.date, ...span(drag) } : null, handlers };
}

type Moving = { id: string; grab: number; minutes: number; date: string; start: number };
/** Lets a timed task be held and dragged to another time slot or day; the drop is committed on release. */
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

export function WeekView({ context, day, editor, brief, planWeek }: { context: ViewContext; day: string; editor: TaskEditor; brief?: WeeklyObjective; planWeek?: { label: string; run: () => void } | null }) {
 const { sessions, today, plan, frozen, go, nowMinute, lockedWeek } = context;
 const dates = weekDates(day, plan.config.week_start_day);
 const locks = weekRuns(dates.map(lockedWeek));
 const items = sessions.filter(item => dates.includes(item.date) && lockedWeek(item.date) === null);
 const { first, last } = planBounds(context);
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
 const scroller = useRef<HTMLDivElement>(null);
 useScrollChain(scroller);
 useEffect(() => { if (scroller.current) scroller.current.scrollTop = (focus - range.start) / 60 * HOUR; }, [dates[0], focus, range.start]);
 const height = (range.end - range.start) / 60 * HOUR;
 const top = (minute: number) => (minute - range.start) / 60 * HOUR;
 const anyRows = Math.max(1, ...days.map(entry => entry.list.filter(item => !item.start_time).length));
 const planned = minutesOf(items);
 const { drag, handlers } = useSlotDrag(range, (date, slot) => editor.startNew(date, slot));
 const dropOpen = (date: string) => date >= today && lockedWeek(date) === null && !blockedOutDay(plan.config, date) && !frozen;
 const dropClash = (session: Session, date: string, start: number) => clashWith(onDay(sessions, date).filter(item => item.id !== session.id), toClock(start), session.duration_minutes);
 const { moving, handlers: tile } = useTileMove(scroller, session => !!session.start_time && !isDone(session) && dropOpen(session.date),
  (session, date, start) => { if ((date === session.date && toClock(start) === session.start_time) || !dropOpen(date) || dropClash(session, date, start)) return; void context.actions.saveSession(session.id, { date, start_time: toClock(start) }, false); });
 const tileEvents = (item: Session) => { const { click: _click, ...events } = tile(item); return events; };
 const movingSession = moving ? sessions.find(item => item.id === moving.id) : undefined;
 const move = (to: string) => editor.leave(() => { editor.cancelNew(); go('week', to); });
 const hours = Array.from({ length: (range.end - range.start) / 60 - 1 }, (_, index) => range.start + (index + 1) * 60);
 const label = (item: Session) => { const state = tileState(item); return `${item.title}, ${item.start_time ? timeRange(item) : 'any time'}, ${shortLength(item.duration_minutes)}${state ? `, ${state}` : ''}`; };
 return <>
 {brief && !locks.length && dates[6] >= today && <WeekBrief week={brief} planWeek={planWeek} frozen={frozen} />}
 <section className="rv-week" aria-labelledby="wk-title">
  <div className="rv-week-head">
   <div className="rv-nav">
    <h2 id="wk-title" className="rv-week-title">Week of {fullDate(dates[0])}</h2>
    <button className="rv-ico" type="button" aria-label="Previous week" disabled={addDays(dates[0], -1) < first} onClick={() => move(addDays(dates[0], -7))}><Chevron back /></button>
    <button className="rv-ico" type="button" aria-label="Next week" disabled={addDays(dates[0], 7) > last} onClick={() => move(addDays(dates[0], 7))}><Chevron /></button>
   </div>
   <dl className="rv-week-sum"><div><dt>Tasks</dt><dd>{items.length}</dd></div><div><dt>Planned</dt><dd>{shortLength(planned)}</dd></div><div><dt>Done</dt><dd>{items.filter(isDone).length}</dd></div></dl>
  </div>
  <div ref={scroller} className={`rv-week-scroll${moving ? ' moving' : ''}`}><div className="rv-cal" style={{ gridTemplateColumns: '48px repeat(7, minmax(0, 1fr))', '--rv-any': `${anyRows * ANY_ROW + 10}px` } as CSSProperties}>
   <div className="rv-cal-gutter" aria-hidden="true" style={{ gridColumn: 1, gridRow: 1 }}>
    <div className="rv-cal-head" /><div className="rv-cal-any">all-day</div>
    <div className="rv-cal-hours" style={{ height }}>{hours.map(minute => <span key={minute} style={{ top: top(minute) }}>{clockText(toClock(minute))}</span>)}</div>
   </div>
   {days.map(({ date, locked, list, blocked, blackouts }, column) => { const isToday = date === today; const open = date >= today && !locked && !blocked && !frozen;
    const dayMinutes = minutesOf(list);
    return <div key={date} className={`rv-cal-day${isToday ? ' today' : ''}${blocked && !locked ? ' blocked' : ''}`} style={{ gridColumn: column + 2, gridRow: 1 }} role="group" aria-label={`${weekdayName(date)} ${shortDate(date)}${isToday ? ', today' : ''}${locked ? ', Premium' : ''}`}>
     <h3 className="rv-cal-head"><button type="button" className="rv-cal-day-link" aria-label={`Open ${fullDate(date)} in Today`} onClick={() => editor.leave(() => { editor.cancelNew(); go('day', date); })}>
      <span className="rv-cal-name">{weekdayName(date)} <b>{dayOfMonth(date)}</b></span><small>{blocked && !locked ? 'Blocked out' : dayMinutes ? shortLength(dayMinutes) : ' '}</small>
     </button></h3>
     <div className="rv-cal-any">{list.filter(item => !item.start_time).map(item => <button key={item.id} type="button" className={`rv-cal-chip ${tileState(item)}`} aria-haspopup="dialog" aria-label={label(item)} title={item.title} onClick={() => editor.open(item.id)}>{isDone(item) && <Tick size={11} />}{item.title}</button>)}</div>
     <div className={`rv-cal-body${open ? ' open' : ''}`} data-date={date} style={{ height }} {...(open ? handlers(date) : {})}>
      {locked && <span className="rv-cal-blur" aria-hidden="true">{[0, 150].map(offset => <i key={offset} style={{ top: top(focus + 60 + offset), height: HOUR * 1.5 }} />)}</span>}
      {!blocked && !locked && blackouts.map(([start, end], index) => <div key={index} className="rv-cal-blackout" role="img" aria-label={`Blocked out ${spanText(start, end)}`} style={{ top: top(start), height: top(end) - top(start) }} />)}
      {placeTimed(list).map(({ session: item, start, end, lane, lanes }) => { const short = end - start < 30;
       return <button key={item.id} type="button" className={`rv-cal-ev ${tileState(item)}${short ? ' short' : ''}${moving?.id === item.id ? ' lifted' : ''}`} aria-haspopup="dialog" aria-label={label(item)} title={item.title} {...tileEvents(item)} onClick={() => tile(item).click(() => editor.open(item.id))}
        style={{ top: top(start) + 1, height: Math.max((end - start) / 60 * HOUR - 3, 18), left: `calc(${lane / lanes * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)` }}>
        <TileText session={item} height={Math.max((end - start) / 60 * HOUR - 3, 18)} />
       </button>; })}
      {weekHasToday && nowMinute !== null && nowMinute >= range.start && nowMinute <= range.end && <i className={`rv-cal-now${isToday ? ' today' : ''}`} style={{ top: top(nowMinute) }} aria-hidden="true">{isToday && <b>{clockText(toClock(nowMinute))}</b>}</i>}
      {moving?.date === date && movingSession && <div className={`rv-cal-ghost${!dropOpen(date) || dropClash(movingSession, date, moving.start) ? ' bad' : ''}`} aria-hidden="true" style={{ top: top(moving.start) + 1, height: moving.minutes / 60 * HOUR - 3 }}>{movingSession.title}<span>{spanText(moving.start, moving.start + moving.minutes)}</span></div>}
      {drag?.date === date && <div className="rv-cal-ghost" aria-hidden="true" style={{ top: top(drag.start) + 1, height: (drag.end - drag.start) / 60 * HOUR - 3 }}>New task<span>{spanText(drag.start, drag.end)}</span></div>}
     </div>
     {!list.length && !locked && <span className="rv-vh">No sessions</span>}
    </div>; })}
   {locks.map(run => <div key={run.from} className="rv-cal-lock" style={{ gridColumn: `${run.from + 2} / ${run.to + 3}`, gridRow: 1 }}><LockOverlay firstWeek={run.firstWeek} lastWeek={run.lastWeek} /></div>)}
  </div></div>
  {!items.length && !locks.length && !(brief && dates[6] >= today) && <p className="rv-empty">{dates[6] < today ? 'No sessions were planned for this week.' : 'Sessions for this week aren’t planned yet. Plan the next week from your milestone outline.'}</p>}
 </section>
 </>;
}

const chipLabel = (session: Session) => `Details: ${isDone(session) ? 'Done · ' : session.missed ? 'Missed · ' : ''}${session.title}${session.start_time ? `, ${session.start_time}` : ''}`;

export function MonthView({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, plan, go, lockedWeek } = context;
 const { first, last } = planBounds(context);
 const viewedMonth = monthKey(day);
 const rows = monthWeeks(day, plan.config.week_start_day).map(monday => ({ monday, dates: weekDates(monday, plan.config.week_start_day) }));
 const locked = rows.flatMap(row => row.dates).filter(date => monthKey(date) === viewedMonth).every(date => lockedWeek(date) !== null);
 const groups: { key: string; rows: ((typeof rows)[number] & { locks: ReturnType<typeof weekRuns> })[] }[] = [];
 for (const row of rows) {
  const locks = locked ? [] : weekRuns(row.dates.map(lockedWeek));
  const key = locks.map(run => `${run.from}-${run.to}`).join();
  const group = groups[groups.length - 1];
  if (group?.key === key) group.rows.push({ ...row, locks }); else groups.push({ key, rows: [{ ...row, locks }] });
 }
 const nextMonth = addMonths(day, 1);
 const milestones = locked ? [] : orderedMilestones(plan);
 const checkpoints = milestones.flatMap(milestone => (milestone.checkpoints || []).map(checkpoint => ({ ...checkpoint, milestone })));
 return <section className="rv-card" aria-labelledby="m-title">
  <div className="rv-row-between" style={{ marginBottom: 14 }}>
   <div className="rv-nav">
    <button className="rv-ico" type="button" aria-label="Previous month" disabled={monthKey(addMonths(day, -1)) < monthKey(first)} onClick={() => go('month', addMonths(day, -1))}><Chevron back /></button>
    <h2 id="m-title" className="rv-title">{monthTitle(day)}</h2>
    <button className="rv-ico" type="button" aria-label="Next month" disabled={monthKey(nextMonth) > monthKey(last)} onClick={() => go('month', nextMonth)}><Chevron /></button>
   </div>
   {!locked && <><button type="button" className="rv-link" onClick={() => go('milestones')}>Open milestones</button>
   <p className="rv-legend" style={{ margin: 0 }}><span><i className="rv-chip-dot" />Missed</span><span><Flag size={12} />Checkpoint</span></p></>}
  </div>
  <div className={`rv-month-body${locked ? ' locked' : ''}`}>
   <div className="rv-month-scroll" inert={locked}><div className="rv-month">
    <div className="rv-month-head" aria-hidden="true">{weekDates('2030-01-09', plan.config.week_start_day).map(date => <span key={date}>{weekdayName(date)}</span>)}</div>
    {groups.map(group => { const weekRows = group.rows.map(({ monday, dates }) => {
     const bars = milestones.flatMap((milestone, index) => { const shown = dates.filter(date => lockedWeek(date) === null && date >= milestone.projected_start && date <= milestone.projected_end); const columns = shown.length ? weekColumns(monday, shown[0], shown[shown.length - 1]) : null; return columns ? [{ milestone, index, ...columns, startsHere: milestone.projected_start >= monday }] : []; });
     return <div className="rv-month-week" key={monday}>
      {bars.length > 0 && <div className="rv-month-bars">{bars.map(({ milestone, index, from, to, startsHere }) => <button key={milestone.id} type="button" className={`rv-mbar${startsHere ? '' : ' cont'}${milestone.outcome.demonstrated ? ' reached' : ''}`} style={{ gridColumn: `${from} / ${to + 1}` }} onClick={() => go('milestones')}>{index + 1} · {milestone.title}{milestone.outcome.demonstrated ? ' ✓' : startsHere ? '' : ' (continues)'}</button>)}</div>}
      <div className="rv-month-days">{dates.map(date => {
       const outside = monthKey(date) !== viewedMonth;
       const cellClass = `rv-cell${outside ? ' outside' : ''}${date === today ? ' today' : ''}`;
       const dayLocked = lockedWeek(date) !== null;
       if (locked || dayLocked) return <div key={date} className={`${cellClass}${dayLocked ? ' locked' : ''}`}>
        <span className="rv-cell-num">{dayOfMonth(date)}</span>
        {!(locked && outside) && <span className="rv-chip rv-month-placeholder" aria-hidden="true" />}
       </div>;
       const items = onDay(sessions, date).sort(listOrder); const done = items.filter(isDone);
       const flag = checkpoints.find(item => item.date === date);
       return <div key={date} className={cellClass}>
        <button type="button" className="rv-daylink" aria-label={`Open ${fullDate(date)} in Today`} onClick={() => go('day', date)} />
        <div className="rv-cell-top"><span className="rv-cell-num">{dayOfMonth(date)}</span>{items.length > 0 && <span className="rv-cell-hours">{done.length && done.length < items.length ? `${shortLength(minutesOf(done))} / ` : ''}{shortLength(minutesOf(items))}</span>}</div>
        {flag && <span className="rv-flag"><Flag /><span className="rv-vh">Checkpoint: </span><span className="rv-flag-text">{flag.title}</span></span>}
        {items.slice(0, 2).map(item => <button key={item.id} type="button" className={`rv-chip${isDone(item) ? ' done' : item.missed ? ' miss' : ''}`} title={item.title} aria-haspopup="dialog" aria-label={chipLabel(item)} onClick={() => editor.open(item.id)}>{isDone(item) ? `✓ ${item.title}` : item.title}</button>)}
        {items.length > 2 && <span className="rv-more">+{items.length - 2} more</span>}
       </div>; })}</div>
     </div>; });
     const [head] = group.rows; const tail = group.rows[group.rows.length - 1];
     return head.locks.length === 0 ? weekRows : <div key={head.monday} className="rv-month-lockgroup">
      {weekRows}
      {head.locks.map((run, index) => <LockOverlay key={run.from} firstWeek={run.firstWeek} lastWeek={tail.locks[index].lastWeek} style={{ left: `${run.from / 7 * 100}%`, width: `${(run.to - run.from + 1) / 7 * 100}%` }} />)}
     </div>; })}
   </div></div>
   {locked && <div className="rv-month-upgrade" role="region" aria-label="This month requires Premium">
    <h3>See these weeks with Premium</h3>
    <p role="status">Free accounts can view the first 2 weeks and the weeks they have planned.</p>
    <button type="button" className="btn primary" onClick={() => openPremium('plan')}>Upgrade to Premium</button>
   </div>}
  </div>
  {!locked && <p className="rv-note" style={{ marginTop: 12 }}>Choose a day to open it in Today, or a task to see its details. Sessions appear once they’re scheduled.</p>}
 </section>;
}
export { Tick };
