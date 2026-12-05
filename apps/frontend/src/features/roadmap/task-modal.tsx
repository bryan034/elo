"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { formatLevel } from '@/features/assessment/levels';
import type { SkillLevel } from '@/lib/api/assessment';
import { NotesEditor } from './notes-editor';
import { levelRange, originText, taskOrigin } from './closing-plans';
import { addDays, shortDate, weekdayName } from './roadmap-calendar';
import { clashWith, clockText, currentSession, isDone, onDay, shortLength, timeRange, toClock, toMinutes } from './roadmap-day';
import { DURATIONS, MaterialText, RatingScale, SkillPicker, isDirty, parseSteps, titleFits, titleWords, type TaskDraft } from './task-form';
import type { TaskEditor, ViewContext } from './day-list';
import type { Session, TaskSkillGain } from './types';

const Close = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const dayLabel = (date: string) => `${weekdayName(date)}, ${shortDate(date)}`;
const MAX_STEPS = 12;
const STARTS = Array.from({ length: 96 }, (_, index) => toClock(index * 15));

/** Days a task can be moved to: today up to the plan's target date (at least eight weeks ahead), plus the task's own day. */
function dayChoices(context: ViewContext, current: string) {
 const { today, plan } = context;
 const last = [plan.config.target_date, addDays(today, 56)].filter((value): value is string => !!value).sort().pop()!;
 const days: string[] = [];
 for (let day = today; day <= last && days.length < 366; day = addDays(day, 1)) days.push(day);
 return days.includes(current) ? days : [current, ...days];
}
const focusable = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

function useDialogFocus(box: RefObject<HTMLDivElement | null>) {
 useEffect(() => {
  const before = document.activeElement as HTMLElement | null;
  const overflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  if (!box.current?.contains(document.activeElement)) box.current?.focus();
  return () => { document.body.style.overflow = overflow; if (before?.isConnected) before.focus(); };
 }, [box]);
}

function trapTab(event: KeyboardEvent<HTMLDivElement>) {
 if (event.key !== 'Tab') return;
 const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(focusable));
 if (!items.length) return;
 const first = items[0], last = items[items.length - 1];
 if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last.focus(); }
 else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

function Shell({ label, onClose, bar, children, foot }: { label: string; onClose: () => void; bar: ReactNode; children: ReactNode; foot: ReactNode }) {
 const box = useRef<HTMLDivElement>(null);
 useDialogFocus(box);
 return createPortal(<div className="tm-veil" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
  <div ref={box} className="tm" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
   onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } else trapTab(event); }}>
   {bar}
   <div className="tm-body">{children}</div>
   <div className="tm-foot">{foot}</div>
  </div>
 </div>, document.body);
}

type Field = 'date' | 'time' | 'minutes';
function TimingBar({ lead, status, draft, others, days, locked, onChange, onClose }: { lead: string; status?: ReactNode; draft: TaskDraft; others: Session[]; days: string[]; locked: boolean; onChange: (patch: Partial<TaskDraft>) => void; onClose: () => void }) {
 const [open, setOpen] = useState<Field | null>(null);
 const id = useId();
 const clash = clashWith(others, draft.time, draft.minutes);
 const tooLate = !!draft.time && toMinutes(draft.time) + draft.minutes > 1440;
 const durations = DURATIONS.includes(draft.minutes) ? DURATIONS : [...DURATIONS, draft.minutes].sort((a, b) => a - b);
 const chip = (field: Field, name: string, text: string) => <button type="button" className="tm-chip" disabled={locked} aria-expanded={open === field} aria-controls={`${id}-edit`}
  aria-label={`${name}: ${text}. Change ${name.toLowerCase()}`} onClick={() => setOpen(open === field ? null : field)}>{text}</button>;
 return <div className="tm-head">
  <div className="tm-bar">
   <span className="tm-lead">{lead}</span>
   {chip('date', 'Date', dayLabel(draft.date))}
   {chip('time', 'Time', timeRange({ start_time: draft.time, duration_minutes: draft.minutes }))}
   {chip('minutes', 'Duration', shortLength(draft.minutes))}
   {status}
   <button className="rv-ico tm-x" type="button" aria-label="Close" onClick={onClose}><Close /></button>
  </div>
  {open && <div id={`${id}-edit`} className="tm-edit">
   {open === 'date' && <label className="tm-field">Date<select className="rv-input" autoFocus value={draft.date} onChange={event => onChange({ date: event.target.value })}>{days.map(day => <option key={day} value={day}>{dayLabel(day)}</option>)}</select></label>}
   {open === 'time' && <>
    <button type="button" className="rv-opt" aria-pressed={draft.time === null} onClick={() => onChange({ time: null })}>Anytime</button>
    <label className="tm-field">Start time<select className="rv-input" autoFocus value={draft.time ?? ''} onChange={event => onChange({ time: event.target.value || null })}>
     {draft.time === null && <option value="">Choose a time</option>}
     {(draft.time && !STARTS.includes(draft.time) ? [...STARTS, draft.time].sort() : STARTS).map(start => <option key={start} value={start}>{clockText(start)}</option>)}
    </select></label>
   </>}
   {open === 'minutes' && <div className="rv-chips" role="group" aria-label="Duration">{durations.map(value => <button key={value} type="button" className="rv-opt" aria-pressed={draft.minutes === value} onClick={() => onChange({ minutes: value })}>{shortLength(value)}</button>)}</div>}
   <button type="button" className="rv-link tm-done" onClick={() => setOpen(null)}>Done</button>
  </div>}
  {clash && !tooLate && <p className="rv-clash tm-warn">Overlaps “{clash.title}” ({timeRange(clash)}). You can still keep it.</p>}
  {tooLate && <p className="rv-clash tm-warn" role="alert">A task must end by midnight. Choose an earlier start or a shorter duration.</p>}
 </div>;
}

function Gains({ gains, levels, done }: { gains?: TaskSkillGain[] | null; levels?: SkillLevel[] | null; done: boolean }) {
 if (!gains?.length) return <span />;
 const levelOf = (gain: TaskSkillGain) => levels?.find(level => gain.canonical_skill_id && level.canonical_skill_id ? level.canonical_skill_id === gain.canonical_skill_id : level.name.trim().toLowerCase() === gain.name.trim().toLowerCase())?.level ?? null;
 return <div className="tm-gains" aria-label={done ? 'Added to your skills' : 'Finishing this adds'} role="group">
  <span className="tm-gains-lead">{done ? 'Added' : 'Adds'}</span>
  {gains.map(gain => { const level = levelOf(gain); const before = level === null ? 0 : Math.min(Math.max(done ? level - gain.points : level, 0), 10);
   return <div key={gain.name} className="tm-gain">
    <span>{gain.name} <b>+{formatLevel(gain.points)}</b></span>
    {level !== null && <span className="tm-gain-bar" aria-hidden="true"><i style={{ width: `${before * 10}%` }} /><u style={{ left: `${before * 10}%`, width: `${Math.min(gain.points, 10 - before) * 10}%` }} /></span>}
   </div>; })}
 </div>;
}

function Steps({ session }: { session: Session }) {
 const { intro, steps } = parseSteps(session.description);
 const fallback = !intro && !steps.length && session.instructions.trim() !== session.title.trim() ? session.instructions : '';
 return <section className="tm-section" aria-labelledby={`steps-${session.id}`}>
  <h3 id={`steps-${session.id}`} className="tm-lab">Steps to follow</h3>
  {(intro || fallback) && <p className="tm-intro">{intro || fallback}</p>}
  {steps.length > 0 && <ol className="tm-steps">{steps.map((step, index) => <li key={index}><span className="tm-n" aria-hidden="true">{index + 1}</span><p>{step}</p></li>)}</ol>}
  {!intro && !fallback && !steps.length && <p className="rv-note">No steps were written for this task.</p>}
  {!!session.materials?.length && <>
   <h3 className="tm-lab sub">What you’ll need</h3>
   <ul className="tm-mats">{session.materials.map(item => <li key={item}><MaterialText text={item} /></li>)}</ul>
  </>}
 </section>;
}

function ExistingTask({ context, editor, levels, session }: { context: ViewContext; editor: TaskEditor; levels?: SkillLevel[] | null; session: Session }) {
 const { plan, sessions, today, nowMinute, frozen, actions } = context;
 const { draft, base } = editor.editing!;
 const [marking, setMarking] = useState(false);
 const [justDone, setJustDone] = useState(false);
 const done = isDone(session);
 const dirty = isDirty(draft, base);
 const others = onDay(sessions, draft.date).filter(item => item.id !== session.id);
 const clash = clashWith(others, draft.time, draft.minutes);
 const tooLate = !!draft.time && toMinutes(draft.time) + draft.minutes > 1440;
 const origin = taskOrigin(plan, session.task_id);
 const current = currentSession(sessions, today, nowMinute)?.id === session.id;
 const [label, tone] = done ? ['Done', 'sk'] : current ? ['Now', 'sk'] : session.missed ? ['Missed', 'am'] : session.date === today ? ['Today', 'dk'] : ['Scheduled', 'dk'];
 const close = () => editor.leave(editor.close);
 const busy = editor.busy || marking || frozen;
 async function markDone() {
  setMarking(true);
  if (dirty && !await editor.save(!!clash)) { setMarking(false); return; }
  const ok = await actions.setDone(session, true);
  setMarking(false);
  if (ok) setJustDone(true);
 }
 const foot = <>
  <Gains gains={session.skill_gains} levels={levels} done={done} />
  <div className="tm-actions">
   {editor.problem && <p role="alert" className="rv-clash">{editor.problem}</p>}
   {done ? <>
    <button className="rv-btn sm" type="button" disabled={busy} onClick={() => void actions.setDone(session, false)}>Mark not done</button>
    {dirty ? <button className="rv-btn sm pri" type="button" disabled={busy || tooLate} onClick={() => void editor.save(!!clash, () => undefined)}>{justDone ? 'Save ratings' : 'Save'}</button>
     : <button className="rv-btn sm pri" type="button" onClick={editor.close}>{justDone ? 'Skip' : 'Close'}</button>}
   </> : <>
    {dirty && <button className="rv-btn sm" type="button" disabled={busy || tooLate} onClick={() => void editor.save(!!clash)}>Save changes</button>}
    <button className="rv-btn sm pri" type="button" disabled={busy || tooLate} onClick={() => void markDone()}>{marking ? 'Marking done…' : 'Mark done'}</button>
   </>}
  </div>
 </>;
 return <Shell label={session.title} onClose={close} foot={foot}
  bar={<TimingBar lead={session.date === today ? 'Today' : weekdayName(session.date)} status={<span className={`rv-tag ${tone} tm-status`}>{label}</span>} draft={draft} others={others} days={dayChoices(context, session.date)} locked={done || busy} onChange={editor.change} onClose={close} />}>
  <div className="tm-main">
   <h2 className="tm-title">{session.title}</h2>
   {origin && <p className="tm-from">{originText(origin)} · {levelRange(origin.plan)}</p>}
   {session.skills.length > 0 && <div className="rv-chips tm-skills" aria-label="Skills it works on" role="list">{session.skills.map(skill => <span key={skill.name} role="listitem" className="rv-tag sk">{skill.name}</span>)}</div>}
   <Steps session={session} />
   <div className="tm-donewhen"><b>Done when</b> {session.completion_criterion}</div>
   {session.missed && !done && <p className="rv-note">You didn’t tick this off. It’s waiting in your backlog.</p>}
  </div>
  <div className="tm-side">
   {done && <section className="tm-rating" aria-label="How it went">
    {justDone && <p className="tm-rating-lead">Nice work. How did it go?</p>}
    <RatingScale label="How confident are you that you could do this again on your own?" value={draft.confidence} low="Not yet" high="Completely" disabled={busy} onChange={confidence => editor.change({ confidence })} />
    <RatingScale label="How difficult was it?" value={draft.difficulty} low="Very easy" high="Very hard" disabled={busy} onChange={difficulty => editor.change({ difficulty })} />
   </section>}
   <h3 className="tm-lab">Your notes</h3>
   <NotesEditor label={`Notes for ${base.title}`} value={base.notes} disabled={busy} onDraft={notes => editor.change({ notes })} />
  </div>
 </Shell>;
}

function NewTask({ context, editor }: { context: ViewContext; editor: TaskEditor }) {
 const { sessions, frozen, catalog } = context;
 const { draft } = editor.adding!;
 const id = useId();
 const change = editor.changeNew;
 const others = onDay(sessions, draft.date);
 const clash = clashWith(others, draft.time, draft.minutes);
 const tooLate = !!draft.time && toMinutes(draft.time) + draft.minutes > 1440;
 const words = titleWords(draft.title);
 const ready = titleFits(draft.title) && !tooLate && !frozen && !editor.busy;
 const status = !words ? 'Give the task a name to add it' : !titleFits(draft.title) ? 'Use at most 11 words and 160 characters' : tooLate ? 'Choose a time that ends by midnight' : 'Ready to add';
 const close = () => editor.leaveNew(editor.cancelNew);
 const setStep = (index: number, value: string) => change({ steps: draft.steps.map((step, at) => at === index ? value : step) });
 const foot = <>
  <span className="tm-status-text" role="status">{status}</span>
  <div className="tm-actions">
   {editor.problem && <p role="alert" className="rv-clash">{editor.problem}</p>}
   <button className="rv-btn sm" type="button" onClick={close}>Cancel</button>
   <button className="rv-btn sm pri" type="button" disabled={!ready} onClick={() => void editor.add(!!clash)}>Add task</button>
  </div>
 </>;
 return <Shell label="New task" onClose={close} foot={foot}
  bar={<TimingBar lead="New task" draft={draft} others={others} days={dayChoices(context, draft.date)} locked={frozen || editor.busy} onChange={change} onClose={close} />}>
  <div className="tm-main">
   <label htmlFor={`${id}-title`} className="tm-lab">Task name</label>
   <input id={`${id}-title`} type="text" className="rv-input tm-name" maxLength={160} autoFocus placeholder="What will you do?" aria-describedby={`${id}-words`} value={draft.title}
    onChange={event => change({ title: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (ready) void editor.add(!!clash); } }} />
   <p id={`${id}-words`} className="rv-note tm-words">{words} of 11 words</p>
   <div className="tm-section"><SkillPicker id={`${id}-skill`} value={draft.skills} catalog={catalog} onChange={skills => change({ skills })} /></div>
   <fieldset className="tm-section tm-step-edit">
    <legend className="tm-lab">Steps to follow</legend>
    <ol>{draft.steps.map((step, index) => <li key={index}>
     <span className="tm-n" aria-hidden="true">{index + 1}</span>
     <input type="text" className="rv-input" maxLength={300} aria-label={`Step ${index + 1}`} placeholder="Describe a step" value={step} onChange={event => setStep(index, event.target.value)} />
     {draft.steps.length > 1 && <button type="button" className="rv-ico" aria-label={`Remove step ${index + 1}`} onClick={() => change({ steps: draft.steps.filter((_, at) => at !== index) })}><Close /></button>}
    </li>)}</ol>
    {draft.steps.length < MAX_STEPS && <button type="button" className="rv-link" onClick={() => change({ steps: [...draft.steps, ''] })}>+ Add step</button>}
   </fieldset>
   <div className="tm-section"><label htmlFor={`${id}-done`} className="tm-lab">Done when <span className="tm-optional">optional</span></label>
    <textarea id={`${id}-done`} className="rv-input" maxLength={4000} placeholder="How you’ll know it’s finished" value={draft.doneWhen} onChange={event => change({ doneWhen: event.target.value })} /></div>
  </div>
  <div className="tm-side">
   <h3 className="tm-lab">Your notes</h3>
   <NotesEditor label="Notes for the new task" value={editor.adding!.base.notes} disabled={frozen || editor.busy} onDraft={notes => change({ notes })} />
  </div>
 </Shell>;
}

export function TaskModal({ context, editor, levels }: { context: ViewContext; editor: TaskEditor; levels?: SkillLevel[] | null }) {
 if (editor.adding) return <NewTask context={context} editor={editor} />;
 if (editor.editing && editor.session) return <ExistingTask key={editor.session.id} context={context} editor={editor} levels={levels} session={editor.session} />;
 return null;
}

