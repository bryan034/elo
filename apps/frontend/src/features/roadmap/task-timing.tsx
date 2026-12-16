"use client";
import { useId, useRef, useState, type ReactNode } from 'react';
import { dayOfMonth, fullDate, monthKey, monthTitle, monthWeeks, shortDate, weekDates, weekdayName } from './roadmap-calendar';
import { clashWith, shortLength, timeRange, toClock, toMinutes } from './roadmap-day';
import { SESSION_LENGTH_PRESETS } from './plan-fields';
import type { TaskDraft } from './task-form';
import type { Session } from './types';

const dayLabel = (date: string) => `${weekdayName(date)}, ${shortDate(date)}`;
const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));
type Field = 'date' | 'time' | 'minutes';

function DatePicker({ date, days, startDay, onSelect }: { date: string; days: string[]; startDay: number; onSelect: (date: string) => void }) {
 const months = [...new Set(days.map(monthKey))].sort();
 const [month, setMonth] = useState(monthKey(date));
 const at = months.indexOf(month);
 const shown = month + '-01';
 const weeks = monthWeeks(shown, startDay);
 const allowed = new Set(days);
 const active = date.startsWith(month) ? date : days.find(day => monthKey(day) === month);
 return <div className="tm-calendar" role="group" aria-label="Choose task date">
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

function DurationPicker({ value, onSelect, onDone }: { value: number; onSelect: (value: number) => void; onDone: () => void }) {
 const [custom, setCustom] = useState(!SESSION_LENGTH_PRESETS.includes(value));
 const [typed, setTyped] = useState(String(value));
 const length = Number(typed);
 const valid = Number.isInteger(length) && length >= 5 && length <= 480;
 const group = useId();
 const apply = () => { if (custom) onSelect(length); onDone(); };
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
     onChange={event => setTyped(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter' && valid) { event.preventDefault(); apply(); }
     }} />
   </label>
   {!valid && <span className="rv-note" role="status">Use a whole number from 5 to 480.</span>}
  </div>}
  <button type="button" className="rv-link tm-done" disabled={custom && !valid} onClick={apply}>Done</button>
 </div>;
}

export type FullScreen = { on: boolean; toggle: () => void };

export const Expand = ({ on }: { on: boolean }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{on ? <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /> : <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}</svg>;

export function TimingBar({ fullScreen, lead, status, timer, nav, draft, others, days, startDay, defaultTime, earliest, locked, onChange, onClose }: {
 fullScreen: FullScreen; lead: string; status?: ReactNode; timer?: ReactNode; nav?: ReactNode; draft: TaskDraft; others: Session[]; days: string[]; startDay: number; defaultTime: string; earliest?: number;
 locked: boolean; onChange: (patch: Partial<TaskDraft>) => void; onClose: () => void;
}) {
 const [open, setOpen] = useState<Field | null>(null);
 const origin = useRef<HTMLButtonElement>(null);
 const id = useId();
 const clash = clashWith(others, draft.time, draft.minutes);
 const tooLate = !!draft.time && toMinutes(draft.time) + draft.minutes > 1440;
 const first = earliest ?? 0;
 const last = earliest === undefined ? 1439 : 1440 - draft.minutes;
 const canSchedule = first <= last;
 const start = (hour: string, minute = '00') => Number(hour) * 60 + Number(minute);
 const time = draft.time ?? toClock(Math.min(last, Math.max(first, toMinutes(defaultTime))));
 const [hour, minute] = time.split(':');
 const close = () => { setOpen(null); origin.current?.focus(); };
 const chip = (field: Field, name: string, text: string) => <button type="button" className="tm-chip" disabled={locked} aria-expanded={!locked && open === field}
  aria-controls={!locked && open === field ? id : undefined} aria-label={`${name}: ${text}. Change ${name.toLowerCase()}`} onClick={event => {
   origin.current = event.currentTarget;
   setOpen(open === field ? null : field);
  }}>{text}</button>;
 return <div className="tm-head">
  <div className="tm-bar">
   <span className="tm-lead">{lead}</span>
   {chip('date', 'Date', dayLabel(draft.date))}
   {chip('time', 'Time', timeRange({ start_time: draft.time, duration_minutes: draft.minutes }))}
   {chip('minutes', 'Duration', shortLength(draft.minutes))}
   {status}
   <span className="tm-end">
    {nav}
    {timer}
    <button className="rv-ico tm-expand" type="button" aria-label={fullScreen.on ? 'Exit full screen' : 'Full screen'} onClick={fullScreen.toggle}><Expand on={fullScreen.on} /></button>
    <button className="rv-ico tm-x" type="button" aria-label="Close" onClick={onClose}>×</button>
   </span>
  </div>
  {open && !locked && <div id={id} className="tm-edit" onKeyDown={event => {
   if (event.key === 'Escape') { event.stopPropagation(); close(); }
  }}>
   {open === 'date' && <DatePicker date={draft.date} days={days} startDay={startDay} onSelect={date => { onChange({ date }); close(); }} />}
   {open === 'time' && <>
    <div className="tm-clock" role="group" aria-label="Start time">
     <label className="tm-field">Hour<select className="rv-input" autoFocus disabled={!canSchedule} value={hour} onChange={event => {
      const selected = event.target.value;
      const chosen = Math.min(last, Math.max(first, start(selected, minute)));
      onChange({ time: toClock(chosen) });
     }}>
      {hours.map(part => <option key={part} value={part} disabled={start(part) + 59 < first || start(part) > last}>{part}</option>)}
     </select></label>
     <label className="tm-field">Minute<select className="rv-input" value={minute} disabled={!canSchedule || start(hour) + 59 < first || start(hour) > last} onChange={event => onChange({ time: `${hour}:${event.target.value}` })}>
      {minutes.map(part => <option key={part} value={part} disabled={start(hour, part) < first || start(hour, part) > last}>{part}</option>)}
     </select></label>
    </div>
    <button type="button" className="rv-opt" aria-pressed={draft.time === null} disabled={!canSchedule && draft.time === null} onClick={() => onChange({ time: draft.time === null ? time : null })}>Anytime</button>
   </>}
   {open === 'minutes' ? <DurationPicker value={draft.minutes} onSelect={duration => onChange({ minutes: duration })} onDone={close} />
    : <button type="button" className="rv-link tm-done" onClick={close}>Done</button>}
  </div>}
  {clash && !tooLate && <p className="rv-clash tm-warn">Overlaps “{clash.title}” ({timeRange(clash)}). You can still keep it.</p>}
  {tooLate && <p className="rv-clash tm-warn" role="alert">A task must end by midnight. Choose an earlier start or a shorter duration.</p>}
 </div>;
}
