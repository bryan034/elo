"use client";
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { deviceTimeZone } from '@/features/profile/planning-preferences';
import { CalendarConnections } from '@/features/calendar/calendar-connections';
import type { Comparison } from '@/features/assessment/comparison';
import { openPremium } from '@/lib/api/premium';
import { roadmapApi } from '@/lib/api/roadmap';
import { BlockedTimeEditor, blockedHours, blockedOn, blockedRepeat, dailyBlackout, describeBlackout, newBlockedTime } from './blackout-rules';
import { ScheduleField } from './schedule-field';
import { fullDate, monthName, monthsBetween } from './roadmap-calendar';
import type { BlackoutRule, Duration, LearningFocus, PlannerConfig, Runway, StudyBlock, StudyTimeChange, Workspace } from './types';
import { emptyPlanFields, SESSION_LENGTH_PRESETS } from './plan-fields';
import { errorText, friendlyOperationError } from '@/lib/errors';
import { featureFlags } from '@/lib/feature-flags';
import { formatDate, formatDuration, formatRunwaySpan } from '@/lib/format';

export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const hours = formatDuration;
export const longDate = (value: string) => formatDate(value);
const focuses: [LearningFocus, string][] = [['interview_practice', 'Interview practice'], ['portfolio_work', 'Portfolio work'], ['hands_on_projects', 'Hands-on projects'], ['courses_and_reading', 'Courses and reading'], ['certification', 'Certification'], ['networking', 'Networking']];

const retiredKey = /^(allow_)?overflow(_start|_end)?$/;
const withoutRetired = (config: PlannerConfig) => Object.keys(config).some(key => retiredKey.test(key)) ? Object.fromEntries(Object.entries(config).filter(([key]) => !retiredKey.test(key))) as PlannerConfig : config;

const dailyCap = (weeklyMinutes: number | null) => weeklyMinutes ? Math.max(15, Math.floor(weeklyMinutes / 7)) : null;
const fitSession = (config: PlannerConfig, chosen: number) => {
 const cap = dailyCap(config.weekly_minutes);
 if (cap === null || chosen <= cap) return { ...config, preferred_session_minutes: chosen };
 return { ...config, preferred_session_minutes: SESSION_LENGTH_PRESETS.filter(preset => preset <= cap).at(-1) ?? cap };
};

export function useSettingsDraft(workspace: Workspace | null, token: string) {
 const planner = workspace?.planner;
 const [draft, setDraft] = useState<PlannerConfig | null>(null);
 const [preview, setPreview] = useState<{ source: PlannerConfig; runway: Runway } | null>(null);
 const [previewError, setPreviewError] = useState('');
 const chosenSession = useRef<number | null>(null);
 const saved = useMemo(() => planner?.config ? withoutRetired(planner.config) : null, [planner?.config]);
 const config = draft || saved;
 useEffect(() => {
  if (!draft) { setPreview(null); setPreviewError(''); return; }
  const controller = new AbortController();
  const timer = setTimeout(() => {
   roadmapApi<Runway>('/planner/runway', token, { config: draft }, controller.signal)
    .then(runway => { setPreview({ source: draft, runway }); setPreviewError(''); })
    .catch(failure => { if (!controller.signal.aborted) setPreviewError(errorText(failure, 'Your runway could not be calculated.')); });
  }, 250);
  return () => { clearTimeout(timer); controller.abort(); };
 }, [draft, token]);
 const current = preview && preview.source === draft ? preview.runway : null;
 const dateSource = (draft && preview?.source) || saved;
 const datesPending = !!config?.duration && (
  config.start_date !== dateSource?.start_date || config.time_zone !== dateSource?.time_zone
  || config.duration.value !== dateSource?.duration?.value || config.duration.unit !== dateSource?.duration?.unit
 );
 return {
  config, draft, dirty: !!draft, previewError, datesPending,
  runway: draft ? current || preview?.runway || planner?.runway || null : planner?.runway || null,
  calculating: !!draft && !current && !previewError,
  update: (patch: Partial<PlannerConfig>) => {
   if (!config) return;
   if (patch.preferred_session_minutes !== undefined || chosenSession.current === null) chosenSession.current = patch.preferred_session_minutes ?? config.preferred_session_minutes;
   setDraft(fitSession({ ...config, ...patch }, chosenSession.current));
  },
  clear: () => { chosenSession.current = null; setDraft(null); },
  clearIf: (saved: PlannerConfig) => setDraft(current => current === saved ? null : current),
 };
}

function DateToken({ name, value, shown, warn, required, onChange }: { name: string; value: string; shown: string; warn?: boolean; required?: boolean; onChange: (value: string) => void }) {
 return <label className={`token date-token${warn ? ' warn' : ''}${value ? '' : ' empty'}`}>
  <span aria-hidden="true">{shown}{warn && <i> ⚠</i>}</span>
  <input aria-label={name} type="date" required={required} value={value} onChange={event => onChange(event.target.value)} onClick={event => { try { event.currentTarget.showPicker?.(); } catch {} }} />
 </label>;
}

const WEEK_MINUTES_PER_DAILY_HOUR = 7 * 60;
const shownHours = (minutes: number | null) => minutes == null ? '' : String(Number((minutes / WEEK_MINUTES_PER_DAILY_HOUR).toFixed(2)));
export const weeklyMinutesFromDailyHours = (hours: number) => Math.round(Math.min(24, Math.max(0, hours)) * WEEK_MINUTES_PER_DAILY_HOUR);
const weeklyMinutesOf = (text: string) => {
 if (!text.trim()) return null;
 const value = Number(text);
 return Number.isFinite(value) && value >= 0 && value <= 24 ? weeklyMinutesFromDailyHours(value) : undefined;
};

function DailyHours({ minutes, onChange }: { minutes: number | null; onChange: (minutes: number | null) => void }) {
 const [typed, setTyped] = useState(shownHours(minutes));
 useEffect(() => setTyped(text => weeklyMinutesOf(text) === minutes ? text : shownHours(minutes)), [minutes]);
 const daily = minutes == null ? 0 : minutes / WEEK_MINUTES_PER_DAILY_HOUR;
 const step = (next: number) => { const value = Math.min(24, Math.max(0, next)); setTyped(String(value)); onChange(weeklyMinutesFromDailyHours(value)); };
 return <span className="stepper">
  <button type="button" aria-label="Decrease daily hours" disabled={!minutes} onClick={() => step(Math.ceil(daily * 2 - 1e-9) / 2 - 0.5)}>−</button>
  <input type="text" inputMode="decimal" aria-label="Daily study hours" placeholder="0" aria-invalid={weeklyMinutesOf(typed) === undefined} value={typed} onChange={event => { const text = event.target.value; setTyped(text); const next = weeklyMinutesOf(text); if (next !== undefined) onChange(next); }} onBlur={() => setTyped(shownHours(minutes))} />
  <button type="button" aria-label="Increase daily hours" disabled={daily >= 24} onClick={() => step(Math.floor(daily * 2 + 1e-9) / 2 + 0.5)}>+</button>
 </span>;
}

function FocusDays({ days, max, onChange }: { days: number; max: number; onChange: (days: number) => void }) {
 const [typed, setTyped] = useState(String(days));
 useEffect(() => setTyped(String(days)), [days]);
 const step = (next: number) => onChange(Math.min(max, Math.max(0, next)));
 return <span className="stepper">
  <button type="button" aria-label="Decrease interview focus days" disabled={days <= 0} onClick={() => step(days - 1)}>−</button>
  <input type="text" inputMode="numeric" aria-label="Interview focus days" value={typed} onChange={event => { const text = event.target.value.replace(/\D/g, ''); if (!text) { setTyped(''); return; } const next = Math.min(max, Number(text)); setTyped(String(next)); onChange(next); }} onBlur={() => setTyped(String(days))} />
  <button type="button" aria-label="Increase interview focus days" disabled={days >= max} onClick={() => step(days + 1)}>+</button>
 </span>;
}

const studyLimit = (weeklyMinutes: number | null) => {
 if (!weeklyMinutes) return 'your daily hours';
 const total = Math.round(weeklyMinutes / 7); const whole = Math.floor(total / 60); const rest = total % 60;
 if (!rest) return `${whole} ${whole === 1 ? 'hour' : 'hours'} a day`;
 return `${whole ? `${whole}h ${rest}m` : `${rest}m`} a day`;
};

const blockSign = (event: KeyboardEvent<HTMLInputElement>) => { if (event.key === '-' || event.key === '+' || event.key === 'e' || event.key === 'E') event.preventDefault(); };

function Segmented({ name, customName, presets, value, min, max, step, enforceMinimum = false, onChange }: { name: string; customName: string; presets: number[]; value: number; min: number; max: number; step: number; enforceMinimum?: boolean; onChange: (value: number) => void }) {
 const [customOpen, setCustomOpen] = useState(false);
 const custom = customOpen || !presets.includes(value);
 const [typed, setTyped] = useState(String(value));
 useEffect(() => setTyped(text => text.trim() && Number(text) === value ? text : String(value)), [value]);
 const group = useId();
 return <span className="segmented" role="radiogroup" aria-label={name}>
  {presets.map(preset => <label key={preset} className={preset > max ? 'off' : !custom && value === preset ? 'on' : undefined}><input type="radio" name={group} disabled={preset > max} checked={!custom && value === preset} onChange={() => { setCustomOpen(false); onChange(preset); }} />{preset}</label>)}
  <label className={custom ? 'on' : undefined}><input type="radio" name={group} checked={custom} onChange={() => setCustomOpen(true)} />Custom</label>
  {custom && <input className="segmented-custom" type="number" aria-label={customName} min={min} max={max} step={step} value={typed} onBlur={enforceMinimum ? () => setTyped(String(value)) : undefined} onKeyDown={blockSign} onChange={event => { const text = event.target.value; const number = Number(text); if (!text.trim() || !Number.isFinite(number) || (enforceMinimum && number < min)) { setTyped(text); return; } const next = Math.min(max, Math.max(0, Math.round(number))); setTyped(number < 0 || number > max ? String(next) : text); onChange(next); }} />}
 </span>;
}

function Weekdays({ name = 'Planning day', selected, onChange }: { name?: string; selected: number; onChange: (day: number) => void }) {
 return <span className="weekdays" role="group" aria-label={name}>{days.map((day, index) => <button type="button" key={day} className="weekday" aria-label={day} aria-pressed={index === selected} onClick={() => onChange(index)}>{day[0]}</button>)}</span>;
}

function InputTile({ label, title, empty, href, changeLabel, children }: { label: string; title?: string | null; empty: string; href: string; changeLabel: string; children?: ReactNode }) {
 return <div className="use-tile">
  <div className="use-tile-head"><h3>{label}</h3><Link href={href} aria-label={changeLabel}>Change</Link></div>
  <strong>{title || empty}</strong>
  {children}
 </div>;
}

const clockMinutes = (clock: string) => { const [hour, minute] = clock.split(':').map(Number); return hour * 60 + minute; };
const clockOf = (minutes: number) => { const value = ((minutes % 1440) + 1440) % 1440; return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; };
const blockEnd = (block: StudyBlock) => clockOf(clockMinutes(block.start_time) + block.duration_minutes);
const blockHours = (block: StudyBlock) => `${block.start_time}–${blockEnd(block)}`;
const MIN_BLOCK = 15, MAX_BLOCK = 480;
const blockLengths = [30, 60, 90, 120];
const STUDY_LIMIT = 28, BLACKOUT_LIMIT = 366;

function BlockEnd({ block, name, change }: { block: StudyBlock; name: string; change: (patch: Partial<StudyBlock>) => void }) {
 const saved = blockEnd(block);
 const [typed, setTyped] = useState(saved);
 useEffect(() => setTyped(saved), [saved]);
 const minutes = (clockMinutes(typed || '00:00') - clockMinutes(block.start_time) + 1440) % 1440;
 const fits = minutes >= MIN_BLOCK && minutes <= MAX_BLOCK;
 return <ScheduleField label="To" icon="clock" hint={!fits && <span className="block-hint">Use 15 minutes to 8 hours</span>}>
  <input className="schedule-token" aria-label={`${name} end time`} aria-invalid={!fits} type="time" value={typed} onChange={e => { const value = e.target.value; setTyped(value); if (!value) return; const next = (clockMinutes(value) - clockMinutes(block.start_time) + 1440) % 1440; if (next >= MIN_BLOCK && next <= MAX_BLOCK) change({ duration_minutes: next }); }} onBlur={() => setTyped(saved)} />
 </ScheduleField>;
}

function BlockRow({ block, index, change, remove, close }: { block: StudyBlock; index: number; change: (patch: Partial<StudyBlock>) => void; remove: () => void; close: () => void }) {
 const name = `Block ${index + 1}`;
 return <div className="schedule-editor" role="group" aria-label={name}>
  <div className="schedule-editor-body">
   <ScheduleField label="Study on" span><Weekdays name={`${name} day`} selected={block.day} onChange={day => change({ day })} /></ScheduleField>
   <ScheduleField label="From" icon="clock"><input className="schedule-token" aria-label={`${name} start time`} type="time" value={block.start_time} onChange={e => { if (e.target.value) change({ start_time: e.target.value }); }} /></ScheduleField>
   <BlockEnd block={block} name={name} change={change} />
   <ScheduleField label="Duration (min)" span><Segmented name={`${name} duration`} customName={`${name} minutes`} presets={blockLengths} value={block.duration_minutes} min={MIN_BLOCK} max={MAX_BLOCK} step={1} enforceMinimum onChange={duration_minutes => change({ duration_minutes })} /></ScheduleField>
  </div>
  <div className="schedule-editor-actions">
   <button type="button" className="btn ghost" aria-label={`Remove block ${index + 1}`} onClick={remove}>Remove</button>
   <button type="button" className="btn primary" onClick={close}>Done</button>
  </div>
 </div>;
}

const Hours = ({ text }: { text: string }) => { const [from, to] = text.split('–'); return <strong>{to ? <>{from}–<wbr />{to}</> : text}</strong>; };

type BlockSelection = { type: 'study' | 'blocked'; index: number };
type RemovedBlock =
 | { type: 'study'; index: number; item: StudyBlock }
 | { type: 'blocked'; index: number; item: BlackoutRule };

type CopiedBlock = { type: 'study'; item: StudyBlock } | { type: 'blocked'; item: BlackoutRule };
const FIRST_START = '09:00';
const isTyping = (target: EventTarget) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const dayShortfall = (day: number, blocks: StudyBlock[], blackouts: BlackoutRule[], dailyMinutes: number | null) => {
 const own = blocks.filter(item => item.day === day);
 if (dailyMinutes == null || own.length === 0) return 0;
 const blocked = blackouts.filter(item => blockedOn(item, day));
 if (blocked.some(item => !item.start_time || !item.end_time)) return 0;
 const windows = blocked.map(item => {
  const start = clockMinutes(item.start_time as string), end = clockMinutes(item.end_time as string);
  return [start, end > start ? end : end + 1440];
 });
 const usable = own.reduce((total, item) => {
  const start = clockMinutes(item.start_time), end = start + item.duration_minutes;
  const lost = windows.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(end, to) - Math.max(start, from)), 0);
  return total + Math.max(0, item.duration_minutes - lost);
 }, 0);
 return Math.max(0, dailyMinutes - usable);
};

const nextStart = (day: number, blocks: StudyBlock[], blackouts: BlackoutRule[]) => {
 const ends = [
  ...blocks.filter(item => item.day === day).map(item => clockMinutes(item.start_time) + item.duration_minutes),
  ...blackouts.filter(item => blockedOn(item, day) && item.start_time && item.end_time).map(item => {
   const start = clockMinutes(item.start_time as string), end = clockMinutes(item.end_time as string);
   return end > start ? end : end + 1440;
  }),
 ];
 return ends.length ? clockOf(Math.max(...ends)) : FIRST_START;
};

function StudyWeek({ blocks, blackouts, shortfalls, startDate, targetDate, datesPending, frozen, sessionMinutes, setBlocks, setBlackouts }: { blocks: StudyBlock[]; blackouts: BlackoutRule[]; shortfalls: number[]; startDate: string; targetDate: string | null; datesPending: boolean; frozen: boolean; sessionMinutes: number; setBlocks: (blocks: StudyBlock[]) => void; setBlackouts: (rules: BlackoutRule[]) => void }) {
 const [editing, setEditing] = useState<BlockSelection | null>(null);
 const [removed, setRemoved] = useState<RemovedBlock | null>(null);
 const [activeDay, setActiveDay] = useState<{ day: number; marked: boolean } | null>(null);
 const [dropDay, setDropDay] = useState<number | null>(null);
 const copied = useRef<CopiedBlock | null>(null);
 const dragged = useRef<{ type: BlockSelection['type']; index: number; from: number } | null>(null);
 const scheduleActions = useRef<HTMLDivElement>(null);
 const selectedChip = useRef<HTMLButtonElement | null>(null);
 const undoButton = useRef<HTMLButtonElement>(null);
 useEffect(() => {
  if (!removed) return;
  undoButton.current?.focus({ preventScroll: true });
  const timer = setTimeout(() => {
   if (document.activeElement === undoButton.current) scheduleActions.current?.focus({ preventScroll: true });
   setRemoved(null);
  }, 3000);
  return () => clearTimeout(timer);
 }, [removed]);

 const studyFull = blocks.length >= STUDY_LIMIT;
 const blockedFull = datesPending || blackouts.length >= BLACKOUT_LIMIT;
 const currentDay = activeDay?.day ?? 0;
 const isOpen = (type: BlockSelection['type'], index: number) => editing?.type === type && editing.index === index;
 const select = (chip: HTMLButtonElement, type: BlockSelection['type'], index: number, day: number | null) => {
  chip.focus();
  selectedChip.current = chip;
  if (day !== null) setActiveDay({ day, marked: false });
  setEditing(isOpen(type, index) ? null : { type, index });
 };
 const chooseDay = (day: number) => {
  setActiveDay({ day, marked: true });
  setEditing(null);
  selectedChip.current = null;
 };
 const close = () => {
  setEditing(null);
  if (selectedChip.current?.isConnected) selectedChip.current.focus();
  else scheduleActions.current?.focus();
 };
 const addStudy = (day: number, from?: StudyBlock) => {
  if (frozen || studyFull) return;
  selectedChip.current = null;
  setActiveDay({ day, marked: false });
  setBlocks([...blocks, { ...(from ?? { duration_minutes: sessionMinutes }), day, start_time: nextStart(day, blocks, blackouts) }]);
  setEditing({ type: 'study', index: blocks.length });
 };
 const addBlocked = (day: number, from?: BlackoutRule) => {
  if (frozen || blockedFull) return;
  selectedChip.current = null;
  setActiveDay({ day, marked: false });
  const fresh = newBlockedTime(startDate, targetDate, day, nextStart(day, blocks, blackouts));
  const rule = !from ? fresh
   : from.frequency === 'once' || from.frequency === 'monthly' ? { ...from }
   : { ...from, frequency: 'weekly' as const, weekdays: [day], ...(from.start_time && from.end_time ? { start_time: fresh.start_time, end_time: clockOf(clockMinutes(fresh.start_time as string) + (clockMinutes(from.end_time) - clockMinutes(from.start_time) + 1440) % 1440) } : {}) };
  setBlackouts([...blackouts, rule]);
  setEditing({ type: 'blocked', index: blackouts.length });
 };
 const remove = (type: BlockSelection['type'], index: number) => {
  if (type === 'study') {
   const item = blocks[index];
   if (!item) return;
   setRemoved({ type, index, item });
   setBlocks(blocks.filter((_, i) => i !== index));
  } else {
   const item = blackouts[index];
   if (!item) return;
   setRemoved({ type, index, item });
   setBlackouts(blackouts.filter((_, i) => i !== index));
  }
  setEditing(null);
  selectedChip.current = null;
 };
 const deleteSelected = (event: KeyboardEvent<HTMLButtonElement>, type: BlockSelection['type'], index: number) => {
  if ((event.key !== 'Delete' && event.key !== 'Backspace') || document.activeElement !== event.currentTarget || !isOpen(type, index)) return;
  event.preventDefault();
  remove(type, index);
 };
 const copyPaste = (event: KeyboardEvent<HTMLDivElement>) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || isTyping(event.target)) return;
  const key = event.key.toLowerCase();
  if (key === 'c' && editing) {
   const item = editing.type === 'study' ? blocks[editing.index] : blackouts[editing.index];
   if (!item) return;
   event.preventDefault();
   copied.current = editing.type === 'study' ? { type: 'study', item: item as StudyBlock } : { type: 'blocked', item: item as BlackoutRule };
  } else if (key === 'v' && copied.current) {
   event.preventDefault();
   if (copied.current.type === 'study') addStudy(currentDay, copied.current.item);
   else addBlocked(currentDay, copied.current.item);
  }
 };
 const startDrag = (event: DragEvent<HTMLButtonElement>, type: BlockSelection['type'], index: number, from: number) => {
  dragged.current = { type, index, from };
  event.dataTransfer?.setData('text/plain', `${type}:${index}`);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
 };
 const dropOn = (event: DragEvent<HTMLDivElement>, day: number) => {
  event.preventDefault();
  setDropDay(null);
  const drag = dragged.current;
  dragged.current = null;
  if (!drag || frozen || drag.from === day) return;
  if (drag.type === 'study') setBlocks(blocks.map((item, i) => i === drag.index ? { ...item, day } : item));
  else setBlackouts(blackouts.map((item, i) => i === drag.index ? { ...item, weekdays: [...new Set(item.weekdays.map(weekday => weekday === drag.from ? day : weekday))].sort() } : item));
  setActiveDay({ day, marked: false });
 };
 const undoUnavailable = frozen || (removed?.type === 'study' ? studyFull : blackouts.length >= BLACKOUT_LIMIT);
 const undo = () => {
  if (!removed || undoUnavailable) return;
  const { index } = removed;
  if (removed.type === 'study') {
   setBlocks([...blocks.slice(0, index), removed.item, ...blocks.slice(index)]);
  } else {
   setBlackouts([...blackouts.slice(0, index), removed.item, ...blackouts.slice(index)]);
  }
  if (editing?.type === removed.type && editing.index >= index) setEditing({ ...editing, index: editing.index + 1 });
  setRemoved(null);
  selectedChip.current = null;
  scheduleActions.current?.focus({ preventScroll: true });
 };
 const block = editing?.type === 'study' ? blocks[editing.index] : undefined;
 const rule = editing?.type === 'blocked' ? blackouts[editing.index] : undefined;
 const others = blackouts.map((item, index) => ({ item, index })).filter(({ item }) => item.frequency === 'once' || item.frequency === 'monthly');
 return <>
  <div className="block-week" onKeyDown={copyPaste}>{days.map((name, day) => {
   const studies = blocks.map((item, index) => ({ item, index, at: item.start_time })).filter(({ item }) => item.day === day);
   const blocked = blackouts.map((item, index) => ({ item, index, at: item.start_time || '' })).filter(({ item }) => blockedOn(item, day));
   const chips = [
    ...studies.map(({ item, index, at }) => ({ at, key: `study${index}`, chip: <button type="button" key={`study${index}`} className="block-chip preferred" draggable={!frozen} onDragStart={e => startDrag(e, 'study', index, day)} aria-expanded={isOpen('study', index)} aria-label={`Edit ${name} block: ${blockHours(item)}, ${item.duration_minutes} minutes`} onClick={e => select(e.currentTarget, 'study', index, day)} onKeyDown={e => deleteSelected(e, 'study', index)}><Hours text={blockHours(item)} /><span>{item.duration_minutes} min</span><span className="block-kind">Study</span></button> })),
    ...blocked.map(({ item, index, at }) => ({ at, key: `blocked${index}`, chip: <button type="button" key={`blocked${index}`} className="block-chip blocked" draggable={!frozen && item.frequency === 'weekly'} onDragStart={e => startDrag(e, 'blocked', index, day)} aria-expanded={isOpen('blocked', index)} aria-label={`Edit blocked time on ${name}: ${describeBlackout(item)}`} onClick={e => select(e.currentTarget, 'blocked', index, day)} onKeyDown={e => deleteSelected(e, 'blocked', index)}><Hours text={blockedHours(item)} /><span>{blockedRepeat(item)}</span><span className="block-kind">Blocked</span></button> })),
   ].sort((a, b) => a.at.localeCompare(b.at));
   const marked = activeDay?.marked && activeDay.day === day && !editing;
   const short = shortfalls[day] ?? 0;
   return <div className={`block-day${marked ? ' selected' : ''}${dropDay === day ? ' drop' : ''}${short > 0 ? ' short' : ''}`} key={name}>
    <button type="button" className="block-day-name" aria-label={`Select ${name}`} aria-pressed={!!marked} onClick={() => chooseDay(day)}>{name.slice(0, 3)}</button>
    <div className="block-cell" onClick={e => { if (e.target === e.currentTarget) chooseDay(day); }} onDragOver={e => { if (!dragged.current) return; e.preventDefault(); if (dropDay !== day) setDropDay(day); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDay(null); }} onDrop={e => dropOn(e, day)}>
     {chips.map(({ chip }) => chip)}
     <button type="button" className="block-add" aria-label={`Add study block on ${name}`} disabled={studyFull} onClick={() => addStudy(day)}><span aria-hidden="true">+</span></button>
    </div>
    {short > 0 && <span className="block-short">{hours(short)} short</span>}
   </div>;
  })}</div>
  {others.length > 0 && <div className="block-others">{others.map(({ item, index }) => <button type="button" key={index} className="block-chip blocked" aria-expanded={isOpen('blocked', index)} aria-label={`Edit blocked time: ${describeBlackout(item)}`} onClick={e => select(e.currentTarget, 'blocked', index, null)} onKeyDown={e => deleteSelected(e, 'blocked', index)}><Hours text={blockedHours(item)} /><span>{blockedRepeat(item)}</span><span className="block-kind">Blocked</span></button>)}</div>}
  {block && editing && <BlockRow key={editing.index} block={block} index={editing.index} change={patch => setBlocks(blocks.map((b, i) => i === editing.index ? { ...b, ...patch } : b))} remove={() => remove('study', editing.index)} close={close} />}
  {rule && editing && <BlockedTimeEditor key={editing.index} rule={rule} number={editing.index + 1} change={next => setBlackouts(blackouts.map((r, i) => i === editing.index ? next : r))} remove={() => remove('blocked', editing.index)} close={close} />}
  <div className="road-adds" tabIndex={-1} ref={scheduleActions}>
   <button type="button" className="btn ghost road-add" disabled={studyFull} onClick={() => addStudy(currentDay)}><span aria-hidden="true">+ </span>Add study block</button>
   <button type="button" className="btn ghost road-add" disabled={blockedFull} onClick={() => addBlocked(currentDay)}><span aria-hidden="true">+ </span>Add blocked-out time</button>
  </div>
  {removed && createPortal(<div className="schedule-undo">
   <span role="status">{removed.type === 'study' ? 'Study block removed' : 'Blocked-out time removed'}</span>
   <button type="button" className="btn ghost" ref={undoButton} disabled={undoUnavailable} onClick={undo}>Undo</button>
  </div>, document.body)}
 </>;
}

function RunwayLine({ start, target }: { start: string; target: string }) {
 const months = monthsBetween(start, target);
 if (target <= start || months.length > 14) return null;
 return <ol className="runway-line">{months.map((month, index) => {
  const first = index === 0; const final = index === months.length - 1;
  return <li key={month} className={`${first ? 'start' : ''}${final ? ' target' : ''}`}><span className="runway-month">{monthName(month)}</span><i aria-hidden="true" />
   <span className="runway-point">{first && <span className="runway-start">Start · {fullDate(start)}</span>}{final && <span className="runway-target">Target · {longDate(target)}</span>}</span>
  </li>;
 })}</ol>;
}

const lane = (index: number) => index % 2 ? 72 : 28;
function Road({ index, travelled }: { index: number; travelled: boolean }) {
 const path = `M${lane(index)} 0C${lane(index)} 50 ${lane(index + 1)} 50 ${lane(index + 1)} 100`;
 return <svg className={`road-bend${travelled ? ' travelled' : ''}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  <path className="road-bed" vectorEffect="non-scaling-stroke" d={path} />
  <path className="road-line" vectorEffect="non-scaling-stroke" d={path} />
 </svg>;
}

type StopSpec = { name: string; filled: boolean; required: boolean; content: ReactNode; todo?: string; codes?: string[]; flag?: string };
export type StudyChange = StudyTimeChange & { dismissed: boolean };
const restatedCodes = new Set(['missing_target', 'no_budget', 'no_blocks']);
const breakPresets = [0, 5, 10, 15];
type Blocker = { text: string; action?: ReactNode };

export type AutosaveState = 'idle' | 'saving' | 'saved' | 'failed';
export function SettingsPanel({ processing = false, workspace, settings, evaluation, premium, frozen, generate, save, autosave, returnToReview, studyChange = null, dismissStudyChange }: {
 workspace: Workspace; settings: ReturnType<typeof useSettingsDraft>; evaluation: Comparison; premium: boolean; frozen: boolean;
 generate: () => void; save: () => void; autosave: AutosaveState; returnToReview: (() => void) | null; studyChange?: StudyChange | null; dismissStudyChange?: () => void; processing?: boolean;
}) {
 const { context, planner } = workspace;
 const unrated = context.unrated_skills ?? 0;
 const { config, runway, update } = settings;
 const zoneChecked = useRef(false);
 useEffect(() => {
  if (zoneChecked.current || !config) return;
  zoneChecked.current = true;
  let zone = '';
  try { zone = deviceTimeZone(); } catch {}
  if (zone && zone !== config.time_zone) update({ time_zone: zone });
 }, [config, update]);
 if (!config || !runway) return null;
 const target = config.duration ? runway.resolved.target_date : config.target_date;
 const duration: Duration | null = config.duration || runway.resolved.matched_duration;
 const start = config.start_date || runway.resolved.start_date;
 const issues = new Set(runway.issues.map(issue => issue.code));
 const empty = new Set(emptyPlanFields(config, runway));
 const targetProblem = issues.has('target_before_start') || issues.has('target_elapsed') || issues.has('runway_too_long');
 const defaults = context.planning_defaults;
 const blackoutPeriods = defaults.availability_periods.filter(period => period.weekly_hours === 0);
 const reduced = defaults.availability_periods.filter(period => period.weekly_hours > 0);
 const jobDates = (context.goal?.job_dates || []).filter(date => date.date && date.date > runway.resolved.today);
 const themes = [...new Set((planner.inputs.goal?.skills ?? []).map(skill => skill.name).filter((name): name is string => !!name))].slice(0, 12);
 const topics = config.learning_topics ?? [];
 const allChosen = themes.length > 0 && themes.every(theme => topics.includes(theme));
 const styles = focuses.filter(([value]) => config.learning_focus.includes(value));

 const cvReviewed = evaluation.context?.cv_reviewed;
 const lastDay = ((config.week_start_day ?? 0) + 6) % 7;
 const shortfalls = days.map((_, day) => dayShortfall(day, config.blocks, config.blackouts, dailyCap(config.weekly_minutes)));
 const shortNames = days.filter((_, day) => shortfalls[day] > 0).map(name => name.slice(0, 3));
 const needsRoom = !!studyChange && shortNames.length > 0;
 const shortList = shortNames.length > 1 ? `${shortNames.slice(0, -1).join(', ')} and ${shortNames[shortNames.length - 1]}` : shortNames[0];
 const interviewIssue = runway.issues.find(issue => issue.code === 'interview_outside_runway');
 const focusIssue = runway.issues.find(issue => issue.code === 'interview_focus_too_long');
 const sessionMax = Math.min(480, dailyCap(config.weekly_minutes) ?? 480);
 const stops: StopSpec[] = [
  { name: 'Start', required: true, filled: !empty.has('start_date'), todo: 'Choose a start date of today or later.', codes: ['start_in_past'], content: <p className="road-clause">I’ll start on <DateToken name="Start date" required value={start} shown={fullDate(start)} warn={issues.has('start_in_past')} onChange={value => { if (value) update({ start_date: value }); }} /></p> },
  { name: 'Finish', required: true, filled: !empty.has('target_date'), todo: 'Choose a target date.', codes: ['missing_target', 'target_before_start', 'target_elapsed', 'runway_too_long'], content: <>
   <p className="road-clause">and finish by <DateToken name="Target date" value={target || ''} shown={target ? longDate(target) : 'choose a date'} warn={targetProblem} onChange={value => update({ target_date: value || null, duration: null })} />, that’s{' '}
    <span className="road-derived" aria-label="Duration">{runway.calendar ? formatRunwaySpan(runway.calendar.weeks, runway.calendar.extra_days) : 'set by your finish date'}</span>.
   </p>
   {(defaults.application_date || jobDates.length > 0) && <div className="settings-suggestions">{defaults.application_date && <button type="button" className="chip sm" onClick={() => update({ target_date: defaults.application_date, duration: null })}>Use saved application date ({defaults.application_date})</button>}{jobDates.map(date => <button type="button" className="chip sm" key={`${date.kind}${date.date}`} onClick={() => update({ target_date: date.date, duration: null })}>Use {date.kind.replaceAll('_', ' ')} ({date.date})</button>)}</div>}
  </> },
  { name: 'Interview date', required: false, filled: !empty.has('interview_date'), codes: ['interview_outside_runway'], content: <>
   {config.interview_date_unsure
    ? <p className="road-clause">My interview date isn’t confirmed.</p>
    : <p className="road-clause">My interview is on <DateToken name="Interview date" value={config.interview_date || ''} shown={config.interview_date ? longDate(config.interview_date) : 'choose a date'} warn={!!interviewIssue} onChange={value => update({ interview_date: value || null, interview_date_unsure: false })} />.</p>}
   <label className="road-check"><input type="checkbox" checked={!!config.interview_date_unsure} onChange={event => update(event.target.checked ? { interview_date_unsure: true, interview_date: null } : { interview_date_unsure: false })} />Not confirmed</label>
   {config.interview_date_unsure && <p className="small road-hint">Interview will be assumed to be on the last week of the roadmap plan.</p>}
   {interviewIssue && <p className="small road-note road-problem" role="alert">{interviewIssue.message}</p>}
  </> },
  { name: 'Interview focus', required: false, filled: true, codes: ['interview_focus_too_long'], content: <>
   <p className="road-clause">I’d like to focus on interview prep for the last <FocusDays days={config.interview_focus_days ?? 7} max={runway.calendar?.days ?? Infinity} onChange={interview_focus_days => update({ interview_focus_days })} /> days before it</p>
   <p className="small road-hint">Other tasks get lighter in that window.</p>
   {focusIssue && <p className="small road-note road-problem" role="alert">{focusIssue.message}</p>}
  </> },
  { name: 'Daily study time', required: true, filled: !empty.has('weekly_minutes'), todo: 'Set how many hours you can study a day.', codes: ['no_budget'], flag: needsRoom ? `Add study time on ${shortList} to fit these hours.` : undefined, content: <>
   <p className="road-clause">I can study <DailyHours minutes={config.weekly_minutes} onChange={weekly_minutes => update({ weekly_minutes })} /> hours a day</p>
   {config.weekly_minutes == null && defaults.weekly_hours != null && <div className="settings-suggestions"><button type="button" className="chip sm" onClick={() => update({ weekly_minutes: Math.round(defaults.weekly_hours! * 60) })}>Use saved {shownHours(Math.round(defaults.weekly_hours * 60))} hours a day</button></div>}
  </> },
  { name: 'Session length', required: true, filled: config.preferred_session_minutes > 0, todo: 'Choose a session length.', content: <>
   <p className="road-clause">in <Segmented name="Preferred session in minutes" customName="Custom session minutes" presets={SESSION_LENGTH_PRESETS} min={15} max={sessionMax} step={5} value={config.preferred_session_minutes} onChange={preferred_session_minutes => update({ preferred_session_minutes })} /> minute sessions,</p>
   {SESSION_LENGTH_PRESETS.some(preset => preset > sessionMax) && <p className="small road-hint">Sessions can’t be longer than your daily hours.</p>}
  </> },
  { name: 'Breaks', required: false, filled: true, content: <>
   <p className="road-clause">resting <Segmented name="Break minutes each hour" customName="Custom break minutes" presets={breakPresets} min={0} max={30} step={1} value={config.break_minutes_per_hour ?? 10} onChange={break_minutes_per_hour => update({ break_minutes_per_hour })} /> minutes each hour of study,</p>
   <p className="small road-hint">Breaks don’t count towards study hours.</p>
  </> },
  { name: 'Next week planning', required: false, filled: true, content: <>
   {premium ? <>
    <p className="road-clause">and end my study week on <Weekdays selected={config.plan_day ?? lastDay} onChange={plan_day => update({ plan_day })} /></p>
    <p className="small road-hint">Pip plans automatically on this day if you haven’t already. You can plan next week at any time.</p>
   </> : <>
    <button type="button" className="road-locked" onClick={() => openPremium('plan')} aria-label="Choose when your study week ends with Premium">
     <span className="road-clause">and end my study week on <span className="weekdays" aria-hidden="true">{days.map((day, index) => <span key={day} className={`weekday${index === lastDay ? ' on' : ''}`}>{day[0]}</span>)}</span></span>
    </button>
    <p className="small road-hint">Free weeks last seven days. You can plan next week at any time. Premium lets you choose when each week ends.</p>
   </>}
   {featureFlags.settings && featureFlags.roadmapSettings && <Link href="/settings/roadmap" className="text-link">More roadmap settings</Link>}
  </> },
  { name: 'Recurring study blocks', required: true, filled: !empty.has('blocks'), todo: 'Add at least one study block.', codes: ['no_blocks'], flag: needsRoom ? `Add study times on ${shortList} so the extra hours fit.` : undefined, content: <>
   <CalendarConnections />
   <p className="road-clause">at these times each week:</p>
   <p className="small road-hint">Pip only schedules sessions inside these times, up to {studyLimit(config.weekly_minutes)}, and still skips anything busy in your synced calendars. It doesn’t need to fill them all. If your plan needs more, the Overview suggests more study time.</p>
   <StudyWeek blocks={config.blocks} blackouts={config.blackouts} shortfalls={needsRoom ? shortfalls : []} startDate={start} targetDate={target} datesPending={settings.datesPending} frozen={frozen} sessionMinutes={config.preferred_session_minutes} setBlocks={blocks => update({ blocks })} setBlackouts={blackouts => update({ blackouts })} />
   {blackoutPeriods.map(period => <p className="small road-note" key={period.start_date}>You saved no availability from {period.start_date} to {period.end_date}. <button type="button" className="settings-link" onClick={() => update({ blackouts: [...config.blackouts, dailyBlackout(period.start_date, period.end_date)] })}>Add as blackout</button></p>)}
   {reduced.map(period => <p className="small road-note" key={period.start_date}>You saved {period.weekly_hours} hours a week from {period.start_date} to {period.end_date}. {config.apply_reduced_periods === false ? 'Automatic target reduction is off in Settings → Roadmap.' : 'Your weekly target is reduced automatically for these dates.'}</p>)}
  </> },
  { name: 'Learning focus', required: true, filled: !empty.has('learning_focus'), todo: 'Choose what you’d like to focus on.', content: <>
   <p className="road-clause">I’d like to focus on{empty.has('learning_focus') && <span className="focus-hint"> Choose a skill or add a note</span>}</p>
   <div className="focus-panel">
    {themes.length > 0 && <div className="focus-toolbar"><span className="small" aria-live="polite">{topics.filter(value => themes.includes(value)).length} of {themes.length} selected</span><label className={`focus-all${allChosen ? ' on' : ''}`}><input type="checkbox" checked={allChosen} onChange={e => update({ learning_topics: e.target.checked ? [...topics.filter(value => !themes.includes(value)), ...themes].slice(-12) : topics.filter(value => !themes.includes(value)) })} /><svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.2 3L13 4.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>Select all</label></div>}
    <div className="focus-chips">{themes.map(theme => { const on = topics.includes(theme); return <label key={theme} className={`focus-chip${on ? ' on' : ''}`}><input type="checkbox" checked={on} onChange={e => update({ learning_topics: e.target.checked ? [...topics, theme] : topics.filter(value => value !== theme) })} />{theme}</label>; })}{styles.map(([value, label]) => <label key={value} className="focus-chip on"><input type="checkbox" checked onChange={() => update({ learning_focus: config.learning_focus.filter(item => item !== value) })} />{label}</label>)}{themes.length === 0 && <p>Your Career goal has no skills listed yet, so there’s nothing to choose from.</p>}</div>
    <label className="settings-field"><span>Anything else about how you like to learn?</span><textarea maxLength={1000} value={config.learning_notes} onChange={e => update({ learning_notes: e.target.value })} /></label>
   </div>
  </> },
 ];
 const firstMissing = stops.findIndex(stop => stop.required && !stop.filled);
 const reached = firstMissing < 0 ? stops.length : firstMissing;
 const missing = stops.filter(stop => stop.required && !stop.filled);
 const claimed = new Set(missing.flatMap(stop => stop.codes ?? []));
 const status = evaluation.current?.evaluation;
 const canEvaluate = evaluation.context?.ready && evaluation.context.cv_reviewed !== false && !evaluation.context.research_pending && evaluation.context.model_available;
 const evaluationLine = status?.processing === 'evaluating' ? 'Your skill evaluation is updating. You can generate once it finishes.'
  : status?.processing === 'failed' ? friendlyOperationError(evaluation.current?.operation?.error, 'Your skill evaluation did not finish. Update it before generating a roadmap.')
  : evaluation.error || 'Update your skill evaluation before generating a roadmap.';
 const blockers: Blocker[] = [
  ...missing.map(stop => ({ text: runway.issues.find(issue => stop.codes?.includes(issue.code) && !restatedCodes.has(issue.code))?.message ?? stop.todo! })),
  ...(context.evaluation && context.evaluation.freshness !== 'current' ? [{ text: evaluationLine, action: status?.processing !== 'evaluating' && <button type="button" className="btn ghost" disabled={frozen || evaluation.busy || !canEvaluate || !!evaluation.current?.operation?.retry_after} onClick={() => void evaluation.compare()}>{evaluation.busy ? 'Starting evaluation…' : 'Update evaluation'}</button> }] : []),
  ...(context.ready ? [] : [{ text: context.availability === 'unavailable' ? 'Your CV and Career goal can’t be checked right now.' : 'Finish the CV and Career goal steps shown above.' }]),
  ...(context.model_available ? [] : [{ text: 'Your adviser is unavailable right now.' }]),
  ...runway.issues.filter(issue => !claimed.has(issue.code)).map(issue => ({ text: issue.message })),
  ...(settings.previewError ? [{ text: settings.previewError }] : []),
 ];
 const blocked = blockers.length > 0 || settings.calculating;

 return <div className="roadmap-settings">
  {studyChange && !studyChange.dismissed && <div className="roadmap-notice study-change-notice" role="status">
   <p>Your daily study time is now {hours(studyChange.dailyMinutes)}. You can still generate your roadmap as is.</p>
   <button type="button" className="btn ghost" onClick={dismissStudyChange}>Dismiss</button>
  </div>}
  <section className="planner-uses" aria-label="Roadmap inputs">
   <InputTile label="Career goal" title={planner.inputs.goal?.role} empty="No career goal yet" href="/career" changeLabel="Change career goal">{planner.inputs.goal?.company && <p className="small">{planner.inputs.goal.company}</p>}</InputTile>
   <InputTile label="Active CV" title={planner.inputs.cv?.name} empty="No CV selected" href="/cv" changeLabel="Change active CV">
    {cvReviewed != null && <span className={`use-pill${cvReviewed ? ' reviewed' : ''}`}>{cvReviewed ? 'Reviewed' : 'Not reviewed'}</span>}
    <p className="small">Used for this roadmap’s skill analysis</p>
   </InputTile>
  </section>

  {!processing && unrated > 0 && <section className="roadmap-warning" aria-label="Unrated skills">
   <p><strong><span className="roadmap-warning-count">{unrated}</span> {unrated === 1 ? 'skill is' : 'skills are'} still unrated!</strong> Unrated skills are assumed to have level 0 understanding. For Pip to plan a more accurate roadmap, review your skills first!</p>
   <Link className="btn pri" href="/career-goal#priorities">Review skills</Link>
  </section>}

  {!processing && <>
  <div className="road-intro"><h2>Your plan</h2><p className="small">Tap any highlighted part to change it.</p></div>
  <ol className="plan-road">
   {stops.map((stop, index) => {
    const state = index === reached ? 'current' : index < reached ? 'passed' : 'ahead';
    return <li key={stop.name} className={`road-stop ${state}${stop.filled ? ' filled' : ''}${stop.flag ? ' flagged' : ''}`} aria-current={index === reached ? 'step' : undefined}>
     <div className="road-rail"><Road index={index} travelled={index < reached} /><i className="road-dot" style={{ left: `${lane(index)}%` }} aria-hidden="true" /></div>
     <fieldset className="road-content" aria-label={stop.name} disabled={frozen}>
      <span className="visually-hidden">{stop.filled ? 'Done: ' : stop.required ? 'Required: ' : 'Optional: '}</span>
      {stop.content}
      {stop.flag && <p className="road-flag"><svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d="M8 1.5l6.8 12H1.2L8 1.5z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M8 6.5v3.2M8 11.6v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg><strong>Suggestion.</strong><span title={stop.flag}>{stop.flag}</span></p>}
     </fieldset>
    </li>;
   })}
   <li className={`road-stop road-end${reached === stops.length ? ' passed' : ' ahead'}`}>
    <div className="road-rail"><i className="road-dot road-flag" style={{ left: `${lane(stops.length)}%` }} aria-hidden="true" /></div>
    <section className="settings-section settings-runway" aria-label="Your runway" aria-live="polite">
     <h2>Your runway</h2>
     {!runway.calendar && <p className="small">Your runway appears once the dates are valid.</p>}
     <div className="runway-body">
      {target && <RunwayLine start={start} target={target} />}
      {runway.calendar && <div className="runway-figures">
       <dl className="runway-stats">
        <div className="runway-lead"><dt>Usable study time</dt><dd>{hours(runway.study.usable_minutes)}</dd></div>
        <div><dt>Calendar time</dt><dd>{runway.calendar.label}</dd></div>
       </dl>
       {runway.calendar.partial_first_week && <p className="small">Your first week is partial, so it only counts time from {longDate(start)}.</p>}
      </div>}
     </div>
     {settings.calculating && <p role="status" className="small">Recalculating…</p>}
     {blockers.length > 0 && <div className="settings-blockers"><h3>Finish your plan to generate</h3><ul>{blockers.map((blocker, i) => <li key={i}>{blocker.text}{blocker.action}</li>)}</ul></div>}
     <div className="plan-actions">
      <button type="button" className="btn primary" disabled={blocked || frozen} onClick={generate}>{planner.active ? 'Update roadmap' : 'Create roadmap'}</button>
      {settings.dirty && autosave === 'failed' && <button type="button" className="btn ghost" disabled={frozen || !!settings.previewError} onClick={save}>Save settings</button>}
      {autosave === 'saving' && <span className="small plan-saved">Saving…</span>}
      {autosave === 'saved' && !settings.dirty && <span className="small plan-saved">All changes saved</span>}
      {returnToReview && <button type="button" className="btn ghost" onClick={returnToReview}>Return to roadmap</button>}
     </div>
    </section>
   </li>
  </ol>
  </>}
 </div>;
}
