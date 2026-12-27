"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { addDays, dayOfMonth, fullDate, monthKey, monthTitle, monthWeeks, shortDate, weekDates, weekdayName } from './roadmap-calendar';
import { clashWith, shortLength, timeRange, toClock, toMinutes } from './roadmap-day';
import { SESSION_LENGTH_PRESETS } from './plan-fields';
import type { TaskDraft } from './task-form';
import type { Session } from './types';

const dayLabel = (date: string) => `${weekdayName(date)}, ${shortDate(date)}`;
type Field = 'date' | 'endDate' | 'minutes';

function DatePicker({ label, date, days, startDay, onSelect }: { label: string; date: string; days: string[]; startDay: number; onSelect: (date: string) => void }) {
 const months = [...new Set(days.map(monthKey))].sort();
 const [month, setMonth] = useState(monthKey(date));
 const at = months.indexOf(month);
 const shown = month + '-01';
 const weeks = monthWeeks(shown, startDay);
 const allowed = new Set(days);
 const active = date.startsWith(month) ? date : days.find(day => monthKey(day) === month);
 return <div className="tm-calendar" role="group" aria-label={label}>
  <div className="tm-calendar-head">
   <button type="button" className="rv-ico" aria-label="Previous month" disabled={at <= 0} onClick={() => setMonth(months[at - 1])}>‹</button>
   <strong aria-live="polite">{monthTitle(shown)}</strong>
   <button type="button" className="rv-ico" aria-label="Next month" disabled={at >= months.length - 1} onClick={() => setMonth(months[at + 1])}>›</button>
  </div>
  <div className="tm-calendar-grid">
   {weekDates(weeks[0], startDay).map(day => <span key={day}>{weekdayName(day)}</span>)}
   {weeks.flatMap(week => weekDates(week, startDay)).map(day => monthKey(day) === month
    ? <button key={day} type="button" aria-label={fullDate(day)} aria-pressed={day === date}
     disabled={!allowed.has(day)} autoFocus={day === active} onClick={() => onSelect(day)}>
     {dayOfMonth(day)}
    </button> : <span key={day} aria-hidden="true" />)}
  </div>
 </div>;
}

function DurationPicker({ value, onSelect }: { value: number; onSelect: (value: number) => void }) {
 const [custom, setCustom] = useState(!SESSION_LENGTH_PRESETS.includes(value));
 const [typed, setTyped] = useState(String(value));
 const length = Number(typed);
 const valid = Number.isInteger(length) && length >= 5 && length <= 480;
 const group = useId();
 return <div className="tm-duration">
  <div className="segmented" role="radiogroup" aria-label="Duration in minutes">
   {SESSION_LENGTH_PRESETS.map(preset => <label key={preset} className={!custom && value === preset ? 'on' : undefined}>
    <input type="radio" name={group} autoFocus={!custom && value === preset} checked={!custom && value === preset} onChange={() => { onSelect(preset); setCustom(false); setTyped(String(preset)); }} />{preset}
   </label>)}
   <label className={custom ? 'on' : undefined}><input type="radio" name={group} checked={custom} onChange={() => setCustom(true)} />Custom</label>
  </div>
  {custom && <div className="tm-custom">
   <label className="tm-field">Custom minutes
    <input className="rv-input" type="number" autoFocus min={5} max={480} step={1} value={typed} aria-invalid={!valid}
     onChange={event => { setTyped(event.target.value); const next = Number(event.target.value); if (Number.isInteger(next) && next >= 5 && next <= 480) onSelect(next); }} />
   </label>
   {!valid && <span className="rv-note" role="status">Use a whole number from 5 to 480.</span>}
  </div>}
 </div>;
}

type Clock12 = { hour: number; minute: number; pm: boolean };
const two = (value: number) => String(value).padStart(2, '0');
const toClock12 = (total: number): Clock12 => { const minutes = ((total % 1440) + 1440) % 1440, hour = Math.floor(minutes / 60); return { hour: hour % 12 || 12, minute: minutes % 60, pm: hour >= 12 }; };
const fromClock12 = ({ hour, minute, pm }: Clock12) => ((hour % 12) + (pm ? 12 : 0)) * 60 + minute;
const clockLabel = (value: Clock12) => `${value.hour}:${two(value.minute)} ${value.pm ? 'PM' : 'AM'}`;
const digitsOf = (raw: string) => raw.replace(/\D/g, '').slice(-2);

function ClockInput({ label, value, disabled, onChange }: { label: string; value: Clock12; disabled: boolean; onChange: (next: Clock12) => void }) {
 const [hour, setHour] = useState(String(value.hour));
 const [minute, setMinute] = useState(two(value.minute));
 const minuteRef = useRef<HTMLInputElement>(null);
 const periodRef = useRef<HTMLButtonElement>(null);
 useEffect(() => { setHour(String(value.hour)); setMinute(two(value.minute)); }, [value.hour, value.minute]);
 const editHour = (raw: string) => {
  const digits = digitsOf(raw), number = Number(digits);
  setHour(digits);
  if (!digits || number > 23 || (digits.length === 1 && number === 0)) return;
  const next = number > 12 ? { hour: number - 12, pm: true } : number === 0 ? { hour: 12, pm: false } : { hour: number, pm: value.pm };
  setHour(String(next.hour));
  onChange({ ...value, ...next });
  if (digits.length === 2 || number > 2) minuteRef.current?.focus();
 };
 const editMinute = (raw: string) => {
  const digits = digitsOf(raw), number = Number(digits);
  setMinute(digits);
  if (!digits || number > 59) return;
  onChange({ ...value, minute: number });
  if (digits.length === 2 || number > 5) periodRef.current?.focus();
 };
 const step = (event: KeyboardEvent, change: (delta: number) => void) => {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); change(event.key === 'ArrowUp' ? 1 : -1); }
 };
 return <span className="tm-time" role="group" aria-label={label}>
  <input className="tm-seg" inputMode="numeric" autoComplete="off" disabled={disabled} aria-label={`${label} hour`} value={hour}
   onFocus={event => event.currentTarget.select()} onChange={event => editHour(event.target.value)}
   onKeyDown={event => step(event, delta => onChange({ ...value, hour: ((value.hour - 1 + delta + 12) % 12) + 1 }))} />
  <span aria-hidden="true">:</span>
  <input ref={minuteRef} className="tm-seg" inputMode="numeric" autoComplete="off" disabled={disabled} aria-label={`${label} minute`} value={minute}
   onFocus={event => event.currentTarget.select()} onChange={event => editMinute(event.target.value)}
   onKeyDown={event => step(event, delta => onChange({ ...value, minute: (value.minute + delta + 60) % 60 }))} />
  <button ref={periodRef} type="button" className="tm-seg tm-period" disabled={disabled} aria-label={`${label} AM or PM`}
   onClick={() => onChange({ ...value, pm: !value.pm })}
   onKeyDown={event => {
    const key = event.key.toLowerCase();
    if (key === 'a' || key === 'p') { event.preventDefault(); onChange({ ...value, pm: key === 'p' }); }
    else step(event, () => onChange({ ...value, pm: !value.pm }));
   }}>{value.pm ? 'PM' : 'AM'}</button>
 </span>;
}

export type FullScreen = { on: boolean; toggle: () => void };

export const Expand = ({ on }: { on: boolean }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{on ? <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /> : <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}</svg>;

export function TimingBar({ fullScreen, lead, status, timer, nav, draft, others, days, startDay, defaultTime, earliest, locked, onChange, onClose }: {
 fullScreen: FullScreen; lead: string; status?: ReactNode; timer?: ReactNode; nav?: ReactNode; draft: TaskDraft; others: Session[]; days: string[]; startDay: number; defaultTime: string; earliest?: number;
 locked: boolean; onChange: (patch: Partial<TaskDraft>) => void; onClose: () => void;
}) {
 const [open, setOpen] = useState<Field | null>(null);
 const [rangeError, setRangeError] = useState('');
 const [settled, setSettled] = useState(0);
 const origin = useRef<HTMLButtonElement>(null);
 const panel = useRef<HTMLDivElement>(null);
 const id = useId();
 const clash = clashWith(others, draft.time, draft.minutes);
 const shown = open && !locked ? open : null;
 useEffect(() => {
  if (!shown) return;
  const away = (event: PointerEvent) => {
   const target = event.target as Element | null;
   if (panel.current?.contains(target) || target?.closest?.('[data-tm-trigger]')) return;
   setOpen(null);
  };
  document.addEventListener('pointerdown', away);
  return () => document.removeEventListener('pointerdown', away);
 }, [shown]);
 const start = draft.time === null ? null : toMinutes(draft.time);
 const endTotal = start === null ? null : start + draft.minutes;
 const endDate = endTotal === null ? draft.date : addDays(draft.date, Math.floor(endTotal / 1440));
 const overnight = endDate !== draft.date;
 const fallback = toClock(Math.max(earliest ?? 0, toMinutes(defaultTime)));
 const chip = (field: Field, name: string, text: string, trigger: string) => <button type="button" className="tm-chip" data-tm-trigger disabled={locked} aria-expanded={!locked && open === field}
  aria-controls={!locked && open === field ? id : undefined} aria-label={`${name}: ${text}. Change ${trigger}`} onClick={event => {
   origin.current = event.currentTarget;
   setOpen(open === field ? null : field);
  }}>{text}</button>;
 const apply = (minutes: number) => {
  if (minutes < 5 || minutes > 480) { setRangeError('A task needs to last from 5 minutes to 8 hours.'); return; }
  setRangeError('');
  onChange({ minutes });
 };
 const endClock = endTotal === null ? 0 : endTotal % 1440;
 const range = start !== null && endTotal !== null && <span className="tm-range" role="group" aria-label={`Time: ${clockLabel(toClock12(start))} to ${clockLabel(toClock12(endTotal))}`}
  onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setRangeError(''); setSettled(count => count + 1); } }}>
  <ClockInput key={`start-${settled}`} label="Start" value={toClock12(start)} disabled={locked}
   onChange={next => { setRangeError(''); onChange({ time: toClock(fromClock12(next)) }); }} />
  <span className="tm-dash" aria-hidden="true">–</span>
  <ClockInput key={`end-${settled}`} label="End" value={toClock12(endTotal)} disabled={locked}
   onChange={next => { const clock = fromClock12(next); apply((clock > start ? 0 : 1440) + clock - start); }} />
 </span>;
 const closeOnEscape = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && shown) { event.stopPropagation(); setOpen(null); origin.current?.focus(); }
 };
 return <div className="tm-head" onKeyDown={closeOnEscape}>
  <div className="tm-bar">
   <span className="tm-lead">{lead}</span>
   {chip('date', 'Date', dayLabel(draft.date), 'date')}
   {range}
   {overnight && chip('endDate', 'End date', dayLabel(endDate), 'end date')}
   <button type="button" className="tm-chip" disabled={locked} aria-pressed={draft.time === null}
    onClick={() => { setRangeError(''); onChange({ time: draft.time === null ? fallback : null }); }}>Anytime</button>
   {chip('minutes', 'Duration', shortLength(draft.minutes), 'duration')}
   {status}
   <span className="tm-end">
    {nav}
    {timer}
    <button className="rv-ico tm-expand" type="button" aria-label={fullScreen.on ? 'Exit full screen' : 'Full screen'} onClick={fullScreen.toggle}><Expand on={fullScreen.on} /></button>
    <button className="rv-ico tm-x" type="button" aria-label="Close" onClick={onClose}>×</button>
   </span>
  </div>
  {shown && <div id={id} ref={panel} className="tm-edit">
   {shown === 'date' && <DatePicker label="Choose task date" date={draft.date} days={days} startDay={startDay} onSelect={date => { onChange({ date }); setOpen(null); }} />}
   {shown === 'endDate' && <DatePicker label="Choose end date" date={endDate} days={[draft.date, addDays(draft.date, 1)]} startDay={startDay}
    onSelect={date => { apply((date === draft.date ? 0 : 1440) + endClock - (start ?? 0)); setOpen(null); }} />}
   {shown === 'minutes' && <DurationPicker value={draft.minutes} onSelect={duration => onChange({ minutes: duration })} />}
  </div>}
  {rangeError && <p className="rv-clash tm-warn" role="alert">{rangeError}</p>}
  {clash && <p className="rv-clash tm-warn">Overlaps “{clash.title}” ({timeRange(clash)}). You can still keep it.</p>}
 </div>;
}
