"use client";
import { useId, useRef } from 'react';
import type { BlackoutFrequency, BlackoutRule } from './types';
import { formatDate } from '@/lib/format';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const frequencies: [BlackoutFrequency, string][] = [['once', 'One day only'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const units: Partial<Record<BlackoutFrequency, string>> = { daily: 'day', weekly: 'week', monthly: 'month' };
const shortDate = (value: string) => formatDate(value);
const weekdayOf = (value: string) => (new Date(`${value}T12:00:00Z`).getUTCDay() + 6) % 7;

export const BLOCKED_MINUTES = 120;
const clockAfter = (clock: string, minutes: number) => { const [hour, minute] = clock.split(':').map(Number); const value = (hour * 60 + minute + minutes) % 1440; return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; };
export const blockedFrom = (start_time: string) => ({ start_time, end_time: clockAfter(start_time, BLOCKED_MINUTES) });
export const newBlockedTime = (start_date: string, targetDate: string | null, day: number, start_time: string): BlackoutRule => ({
 frequency: 'weekly', start_date, end_date: targetDate && targetDate >= start_date ? targetDate : null,
 interval: 1, weekdays: [day], ...blockedFrom(start_time),
});
export const dailyBlackout = (start_date: string, end_date: string): BlackoutRule => ({ frequency: 'daily', start_date, end_date, interval: 1, weekdays: [], start_time: null, end_time: null });

const blackoutCadence = (rule: BlackoutRule) => {
 const every = rule.interval > 1 ? `Every ${rule.interval} ${units[rule.frequency]}s` : `Every ${units[rule.frequency]}`;
 const day = Number(rule.start_date.slice(8));
 return rule.frequency === 'once' ? shortDate(rule.start_date)
  : rule.frequency === 'daily' ? every
  : rule.frequency === 'weekly' ? `${every} on ${[...rule.weekdays].sort().map(index => weekdays[index].slice(0, 3)).join(', ') || 'no days yet'}`
  : `${every} on day ${day}${day > 28 ? ' or the month’s last day' : ''}`;
};

export function describeBlackout(rule: BlackoutRule) {
 const time = rule.start_time && rule.end_time ? `${rule.start_time}–${rule.end_time}` : 'all day';
 const range = rule.frequency === 'once' ? '' : `, from ${shortDate(rule.start_date)}${rule.end_date ? ` until ${shortDate(rule.end_date)}` : ''}`;
 return `${blackoutCadence(rule)}, ${time}${range}`;
}

function withFrequency(rule: BlackoutRule, frequency: BlackoutFrequency): BlackoutRule {
 return { ...rule, frequency, interval: 1, end_date: frequency === 'once' ? null : rule.end_date, weekdays: frequency !== 'weekly' ? [] : rule.weekdays.length ? rule.weekdays : [weekdayOf(rule.start_date)] };
}

export const blockedOn = (rule: BlackoutRule, day: number) => rule.frequency === 'daily' || (rule.frequency === 'weekly' && rule.weekdays.includes(day));
export const blockedHours = (rule: BlackoutRule) => rule.start_time && rule.end_time ? `${rule.start_time}–${rule.end_time}` : 'All day';
export const blockedRepeat = (rule: BlackoutRule) => rule.frequency === 'once' || rule.frequency === 'monthly' ? blackoutCadence(rule) : rule.interval > 1 ? `Every ${rule.interval} ${units[rule.frequency]}s` : rule.frequency === 'daily' ? 'Daily' : 'Weekly';

export function BlockedTimeEditor({ rule, number, change, remove, close }: { rule: BlackoutRule; number: number; change: (rule: BlackoutRule) => void; remove: () => void; close: () => void }) {
 const name = `Blackout ${number}`;
 const repeatGroup = useId();
 const hoursGroup = useId();
 const previousHours = useRef(rule.start_time && rule.end_time ? { start_time: rule.start_time, end_time: rule.end_time } : blockedFrom('09:00'));
 const once = rule.frequency === 'once';
 const allDay = rule.start_time === null && rule.end_time === null;
 const selectAllDay = () => {
  if (rule.start_time && rule.end_time) previousHours.current = { start_time: rule.start_time, end_time: rule.end_time };
  change({ ...rule, start_time: null, end_time: null });
 };
 return <div className="schedule-editor blocked-editor" role="group" aria-label={name}>
  <div className="schedule-editor-body">
   <p className="blackout-summary">{describeBlackout(rule)}</p>
   <div className="schedule-clause">
    <span>Repeats</span>
    <span className="segmented" role="radiogroup" aria-label={`${name} repeats`}>
     {frequencies.map(([value, label]) => <label key={value} className={value === rule.frequency ? 'on' : undefined}>
      <input type="radio" name={repeatGroup} checked={value === rule.frequency} onChange={() => change(withFrequency(rule, value))} />{label}
     </label>)}
    </span>
   </div>
   {rule.frequency === 'weekly' && <div className="schedule-clause">
    <span>on</span>
    <span className="weekdays" role="group" aria-label={`${name} days`}>
     {weekdays.map((label, index) => <button type="button" key={label} className="weekday" aria-label={`${name} on ${label}`} aria-pressed={rule.weekdays.includes(index)} onClick={() => change({ ...rule, weekdays: rule.weekdays.includes(index) ? rule.weekdays.filter(day => day !== index) : [...rule.weekdays, index].sort() })}>{label[0]}</button>)}
    </span>
   </div>}
   <div className="schedule-clause blackout-time-mode">
    <span>Block</span>
    <span className="segmented" role="radiogroup" aria-label={`${name} hours`}>
     <label className={allDay ? undefined : 'on'}><input type="radio" name={hoursGroup} checked={!allDay} onChange={() => change({ ...rule, ...previousHours.current })} />Set hours</label>
     <label className={allDay ? 'on' : undefined}><input type="radio" name={hoursGroup} checked={allDay} onChange={selectAllDay} />All day</label>
    </span>
   </div>
   {allDay ? <p className="schedule-note">Entire day will be blocked out.</p> : <div className="schedule-clause">
    <span>from</span><input className="schedule-token" aria-label={`${name} start time`} type="time" value={rule.start_time || ''} onChange={e => { if (e.target.value) change({ ...rule, start_time: e.target.value }); }} />
    <span>to</span><input className="schedule-token" aria-label={`${name} end time`} type="time" value={rule.end_time || ''} onChange={e => { if (e.target.value) change({ ...rule, end_time: e.target.value }); }} />
   </div>}
   <div className="schedule-clause blackout-dates">
    {!once && <>
     <span>Every</span><input className="schedule-token schedule-interval" aria-label={`${name} interval`} type="number" min={1} max={52} value={rule.interval} onChange={e => change({ ...rule, interval: Math.min(52, Math.max(1, Math.round(Number(e.target.value)))) })} />
     <span>{units[rule.frequency]}{rule.interval === 1 ? '' : 's'}, starting</span>
    </>}
    {once && <span>On</span>}
    <input className="schedule-token" aria-label={`${name} ${once ? 'date' : 'start date'}`} type="date" value={rule.start_date} onChange={e => { if (e.target.value) change({ ...rule, start_date: e.target.value }); }} />
    {!once && <><span>until</span><input className="schedule-token" aria-label={`${name} end date`} type="date" value={rule.end_date || ''} onChange={e => change({ ...rule, end_date: e.target.value || null })} />{!rule.end_date && <span className="schedule-note">Optional</span>}</>}
   </div>
  </div>
  <div className="schedule-editor-actions">
   <button type="button" className="btn ghost" aria-label={`Remove blackout ${number}`} onClick={remove}>Remove</button>
   <button type="button" className="btn primary" onClick={close}>Done</button>
  </div>
 </div>;
}
