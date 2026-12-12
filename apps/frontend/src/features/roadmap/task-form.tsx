"use client";
import { useId, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { NewSession, NotesDocument, Session, SessionChanges, TaskResource } from './types';

export type TaskDraft = { title: string; doneWhen: string; skills: string[]; date: string; time: string | null; minutes: number; steps: string[]; resources: TaskResource[]; notes: NotesDocument; confidence: number | null; difficulty: number | null; feel: Session['feel'] | null };
export type SkillOption = { name: string; group: string };
export const DEFAULT_TASK_TITLE = 'Untitled task';
const emptyNotes = (): NotesDocument => ({ blocks: [] });

export function TaskGuide({ description, materials }: { description?: string | null; materials?: string[] }) {
 return <>
  {description && <div><span className="rv-flab">Steps</span><p className="rv-steps">{description}</p></div>}
  {!!materials?.length && <div><span className="rv-flab">Materials</span><ul className="rv-materials">{materials.map(item => <li key={item}>{item}</li>)}</ul></div>}
 </>;
}

export const draftOf = (session: Session): TaskDraft => ({ title: session.title, doneWhen: session.completion_criterion, skills: session.skills.map(skill => skill.name), date: session.date, time: session.start_time, steps: [], resources: [], minutes: session.duration_minutes, notes: session.notes ?? emptyNotes(), confidence: session.confidence ?? null, difficulty: session.difficulty ?? null, feel: session.feel ?? null });
export const blankDraft = (date: string, time: string | null): TaskDraft => ({ title: '', doneWhen: '', skills: [], date, time, steps: [''], resources: [], minutes: 30, notes: emptyNotes(), confidence: null, difficulty: null, feel: null });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const isDirty = (draft: TaskDraft, base: TaskDraft) => !same(draft, base);

export function changedParts(draft: TaskDraft, base: TaskDraft) {
 const parts: string[] = [];
 if (draft.title !== base.title) parts.push('the task name');
 if (draft.doneWhen !== base.doneWhen) parts.push('Done when');
 if (draft.date !== base.date || draft.time !== base.time || draft.minutes !== base.minutes) parts.push('the time');
 if (!same(draft.skills, base.skills)) parts.push('the skills');
 if (!same(draft.notes, base.notes)) parts.push('your notes');
 if (draft.confidence !== base.confidence || draft.difficulty !== base.difficulty || draft.feel !== base.feel) parts.push('your ratings');
 return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || 'this task';
}
export function changesOf(draft: TaskDraft, base: TaskDraft, session: Session): SessionChanges {
 const changes: SessionChanges = {};
 const title = draft.title.trim(), doneWhen = draft.doneWhen.trim();
 const original = session.original;
 if (original && (title !== base.title || doneWhen !== base.doneWhen) && title === original.title && doneWhen === original.completion_criterion) changes.restore_original = true;
 else { if (title !== base.title) changes.title = title; if (doneWhen !== base.doneWhen && doneWhen) changes.completion_criterion = doneWhen; }
 if (!same(draft.skills, base.skills)) changes.skills = draft.skills;
 if (draft.date !== base.date) changes.date = draft.date;
 if (draft.time !== base.time) changes.start_time = draft.time;
 if (draft.minutes !== base.minutes) changes.duration_minutes = draft.minutes;
 if (!same(draft.notes, base.notes)) changes.notes = draft.notes;
 if (draft.confidence !== base.confidence) changes.confidence = draft.confidence;
 if (draft.difficulty !== base.difficulty) changes.difficulty = draft.difficulty;
 if (draft.feel !== base.feel) changes.feel = draft.feel;
 return changes;
}
export function newSessionOf(draft: TaskDraft): NewSession {
 const steps = draft.steps.map(step => step.trim()).filter(Boolean);
 const materials = draft.resources.flatMap(resource => {
  const name = resource.name.trim(), url = resource.url?.trim();
  return name ? [{ name, ...(url ? { url } : {}) }] : [];
 });
 return {
  title: draft.title.trim() || DEFAULT_TASK_TITLE, completion_criterion: draft.doneWhen.trim(), skills: draft.skills,
  date: draft.date, start_time: draft.time, duration_minutes: draft.minutes,
  ...(steps.length ? { steps } : {}), ...(materials.length ? { materials } : {}),
  ...(draft.notes.blocks.length ? { notes: draft.notes } : {}),
 };
}
export const titleWords = (title: string) => title.trim() ? title.trim().split(/\s+/u).length : 0;
export const titleFits = (title: string) => titleWords(title) <= 11 && Array.from(title.trim()).length <= 160;

/** Splits a task description into its lead-in and its numbered steps ("1. … 2. …", on one line or many). */
export function parseSteps(description?: string | null) {
 const text = description?.trim() ?? '';
 const marks: { at: number; end: number }[] = [];
 for (const match of text.matchAll(/(^|\s)(\d{1,2})[.)]\s+/g)) if (Number(match[2]) === marks.length + 1) marks.push({ at: match.index! + match[1].length, end: match.index! + match[0].length });
 if (!marks.length) return { intro: text, steps: [] as string[] };
 return { intro: text.slice(0, marks[0].at).trim(), steps: marks.map((mark, index) => text.slice(mark.end, marks[index + 1]?.at ?? text.length).trim()).filter(Boolean) };
}

export function taskIntro(session: Session) {
 const text = session.description?.trim() ?? '';
 const { intro, steps } = parseSteps(text);
 const repeated = steps.length && steps.length === session.steps?.length && steps.every((step, i) => step === session.steps?.[i].text);
 return repeated ? intro : text;
}

export function resourceUrl(value: string) {
 try {
  const url = new URL(value);
  return /^https:\/\//i.test(value) && url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
 } catch { return null; }
}

export function MaterialText({ text, search = false }: { text: string; search?: boolean }) {
 const named = /^(.*?) — (https:\/\/\S+)$/i.exec(text);
 const direct = named && resourceUrl(named[2]);
 if (direct) return <a href={direct} target="_blank" rel="noopener noreferrer">{named[1]}</a>;
 const parts = text.split(/(https:\/\/[^\s)]+)/gi);
 if (parts.length > 1) return <>{parts.map((part, index) => {
  const url = index % 2 ? resourceUrl(part) : null;
  return url ? <a key={index} href={url} target="_blank" rel="noopener noreferrer">{part.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '')}</a> : part;
 })}</>;
 if (!search || /^(suggested|optional)\b/i.test(text)) return <>{text}</>;
 const query = /\bleetcode\b/i.test(text) ? 'site:leetcode.com/problems ' + text : text;
 return <>{text}{' '}<a href={'https://www.google.com/search?q=' + encodeURIComponent(query)} target="_blank" rel="noopener noreferrer" aria-label={'Find ' + text}>Find resource</a></>;
}

export function SkillPicker({ id, value, catalog, onChange }: { id: string; value: string[]; catalog: SkillOption[]; onChange: (skills: string[]) => void }) {
 const [query, setQuery] = useState(''); const [open, setOpen] = useState(false); const [active, setActive] = useState(0);
 const needle = query.trim().toLowerCase();
 const options = catalog.filter(option => !value.some(name => name.toLowerCase() === option.name.toLowerCase()) && (!needle || option.name.toLowerCase().includes(needle))).slice(0, 8);
 const current = Math.min(active, Math.max(options.length - 1, 0));
 const shown = open && (options.length > 0 || !!needle);
 const add = (name: string) => { onChange([...value, name]); setQuery(''); setActive(0); setOpen(false); };
 function key(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (shown && options[current]) add(options[current].name); }
  else if (event.key === 'ArrowDown') { event.preventDefault(); setActive(Math.min(current + 1, options.length - 1)); setOpen(true); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(Math.max(current - 1, 0)); }
  else if (event.key === 'Backspace' && !query && value.length) onChange(value.slice(0, -1));
  else if (event.key === 'Escape' && shown) { event.stopPropagation(); setOpen(false); }
 }
 return <div>
  <label htmlFor={id} className="rv-flab">Skills it works on</label>
  <div style={{ position: 'relative' }}>
   <div className="rv-skillbox">
    {value.map(name => <span className="rv-pick" key={name}>{name}<button type="button" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter(item => item !== name))}>×</button></span>)}
    <input id={id} type="text" role="combobox" aria-expanded={shown} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" placeholder={value.length ? 'Add another skill' : 'Search your skills'} value={query}
     onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={key} />
   </div>
   {shown && <ul id={`${id}-list`} role="listbox" aria-label="Your skills" className="rv-opts">
    {options.map((option, index) => <li key={option.name} role="option" aria-selected={index === current}><button type="button" tabIndex={-1} className={index === current ? 'act' : undefined} onMouseDown={event => { event.preventDefault(); add(option.name); }}>{option.name}<span>{option.group}</span></button></li>)}
    {!options.length && <li className="none">No skill in your profile matches “{query.trim()}”.</li>}
   </ul>}
  </div>
  <p className="rv-note" style={{ marginTop: 6, fontSize: 12 }}>Search your skills and press Return to add one.</p>
 </div>;
}

export function RatingScale({ label, value, low, high, onChange, disabled = false }: { label: string; value: number | null; low: string; high: string; onChange: (value: number | null) => void; disabled?: boolean }) {
 const id = useId();
 const steps = Array.from({ length: 10 }, (_, index) => index + 1);
 const move = (event: KeyboardEvent<HTMLDivElement>) => {
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0;
  if (!delta) return;
  event.preventDefault();
  const next = Math.min(Math.max((value ?? (delta > 0 ? 0 : 11)) + delta, 1), 10);
  onChange(next);
  (event.currentTarget.querySelector(`[data-step="${next}"]`) as HTMLButtonElement | null)?.focus();
 };
 return <div className="rv-rate">
  <p id={id} className="rv-rate-q">{label}</p>
  <div className="rv-rate-track" role="radiogroup" aria-labelledby={id} onKeyDown={move}>
   {steps.map(step => <button key={step} type="button" role="radio" data-step={step} disabled={disabled} tabIndex={(value ?? 1) === step ? 0 : -1} aria-checked={value === step} aria-label={`${step} out of 10`}
    className={value !== null && step < value ? 'below' : undefined} onClick={() => onChange(value === step ? null : step)}><i aria-hidden="true" /><span aria-hidden="true">{step}</span></button>)}
  </div>
  <div className="rv-ends" aria-hidden="true"><span>{low}</span><span>{high}</span></div>
 </div>;
}

export function UnsavedDialog({ title = 'Save your changes?', text, canSave, save, discard, keep }: { title?: string; text: string; canSave: boolean; save?: () => void; discard: () => void; keep: () => void }) {
 const id = useId();
 return createPortal(<div className="rv-dialog-veil" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); keep(); } }}>
  <div className="rv-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-h`} aria-describedby={`${id}-p`}>
   <h2 id={`${id}-h`}>{title}</h2>
   <p id={`${id}-p`}>{text}</p>
   <div className="rv-dialog-actions"><button className="rv-btn sm" type="button" autoFocus={!save} onClick={keep}>Keep editing</button><button className="rv-btn sm danger" type="button" onClick={discard}>{save ? 'Discard changes' : 'Discard task'}</button>{save && <button className="rv-btn sm pri" type="button" autoFocus disabled={!canSave} onClick={save}>Save changes</button>}</div>
  </div>
 </div>, document.body);
}
