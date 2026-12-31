"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { formatLevel } from '@/features/assessment/levels';
import { NotesEditor, notesProblem } from './notes-editor';
import { addDays, shortDate, weekdayName } from './roadmap-calendar';
import { clashWith, currentSession, earliestTaskStart, isDone, onDay, toMinutes } from './roadmap-day';
import { DEFAULT_TASK_TITLE, RatingScale, SkillPicker, isDirty, resourceUrl, titleFits, titleWords } from './task-form';
import { CheckYourself, CopyTask, DoneWhen, FeelScale, Outcome, Prerequisites, Replan, Resources, Steps, TaskTags, type TaskPanel } from './task-sections';
import { useStudyTimes } from './study-times';
import { TaskTimer } from './task-timer';
import { EndBar, EndOfTasks, TaskNav } from './task-nav';
import { TimingBar, type FullScreen } from './task-timing';
import './task-modal.css';
import type { TaskEditor, ViewContext } from './day-list';
import type { Session, TaskResource } from './types';

const Close = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const MAX_STEPS = 12;
const MAX_RESOURCES = 8;
const validResource = ({ name, url }: TaskResource) => !url?.trim() || (!!name.trim() && !!resourceUrl(url.trim()));

function dayChoices(context: Pick<ViewContext, 'today' | 'plan'>, current: string) {
 const { today, plan } = context;
 const first = plan.config.start_date && plan.config.start_date < today ? plan.config.start_date : today;
 const last = [plan.config.target_date, addDays(today, 56)].filter((value): value is string => !!value).sort().pop()!;
 const days: string[] = [];
 for (let day = first; day <= last && days.length < 366; day = addDays(day, 1)) days.push(day);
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

export const typing = (target: EventTarget) => target instanceof HTMLElement && !!target.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]');

export const isDeleteShortcut = (event: { metaKey: boolean; ctrlKey: boolean; key: string }) => (event.metaKey || event.ctrlKey) && (event.key === 'Backspace' || event.key === 'Delete');

function Shell({ label, onClose, onDelete, onStep, full, setFull, bar, children, foot, inert }: { label: string; inert?: boolean; onClose: () => void; onDelete?: () => void; onStep?: (delta: 1 | -1) => void; full: boolean; setFull: (on: boolean) => void; bar: (fullScreen: FullScreen) => ReactNode; children: ReactNode; foot?: ReactNode }) {
 const box = useRef<HTMLDivElement>(null);
 const on = full;
 useDialogFocus(box);
 return createPortal(<div className="tm-veil" inert={inert} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
  <div ref={box} className={`tm${on ? ' tm-full' : ''}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    else if (onDelete && isDeleteShortcut(event) && !typing(event.target)) { event.preventDefault(); onDelete(); }
    else if (onStep && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !typing(event.target)) { event.preventDefault(); onStep(event.key === 'ArrowRight' ? 1 : -1); }
    else trapTab(event);
   }}>
   {bar({ on, toggle: () => setFull(!on) })}
   <div className="tm-body">{children}</div>
   {foot && <div className="tm-foot">{foot}</div>}
  </div>
 </div>, document.body);
}

function Gains({ gains, done }: { gains: Session['skill_gains']; done: boolean }) {
 if (!gains?.length) return null;
 return <div className="tm-gains" aria-label={done ? 'Added to your skills' : 'Finishing this adds'} role="group">
  {gains.map(gain => {
   const { level = null, target = null, projected_level: newLevel = null } = gain;
   const scale = target && target > 0 ? target : 10;
   const current = level === null ? 0 : Math.min(level / scale, 1);
   const projected = Math.min(gain.points / scale, 1 - current);
   const points = formatLevel(gain.points);
   const currentScore = level !== null ? formatLevel(level) : newLevel !== null ? 'Not rated' : '–';
   const newScore = newLevel !== null ? formatLevel(newLevel) : '–';
   return <div key={gain.canonical_skill_id ?? gain.name} className="tm-gain">
    <span><strong>{gain.name}</strong>{' '}
     {done ? (level === null ? <b>+{points}</b> : currentScore) : <>{currentScore} <b>+{points}</b> → {newScore}</>}
     {target !== null && <> / {formatLevel(target)} role target</>}
    </span>
    {level !== null && <span className="tm-gain-bar" role="img"
     aria-label={`${gain.name}, level ${formatLevel(level)} of ${formatLevel(scale)}${target !== null ? ' role target' : ''}${done ? '' : `, adds ${points} on completion`}`}>
     <i style={{ width: `${current * 100}%` }} />{!done && <span style={{ left: `${current * 100}%`, width: `${projected * 100}%` }} />}
    </span>}
   </div>;
  })}
 </div>;
}

function ResourceFields({ resources, onChange }: { resources: TaskResource[]; onChange: (resources: TaskResource[]) => void }) {
 const change = (index: number, patch: Partial<TaskResource>) => onChange(resources.map((resource, at) => at === index ? { ...resource, ...patch } : resource));
 return <fieldset className="tm-section tm-step-edit">
  <legend className="tm-lab">Resources <span className="tm-optional">optional</span></legend>
  {resources.map((resource, index) => <div key={index} className="tm-resource">
   <input type="text" className="rv-input" aria-label={`Resource name ${index + 1}`} placeholder="Name, e.g. LeetCode #1 · Two Sum"
    maxLength={200} value={resource.name} onChange={event => change(index, { name: event.target.value })} />
   <input type="url" className="rv-input" aria-label={`Resource link ${index + 1}`} placeholder="https://… (optional)"
    maxLength={2083} value={resource.url ?? ''} onChange={event => change(index, { url: event.target.value })} aria-invalid={!validResource(resource)} />
   <button type="button" className="rv-ico" aria-label={`Remove resource ${index + 1}`} onClick={() => onChange(resources.filter((_, at) => at !== index))}><Close /></button>
   {!validResource(resource) && <p className="rv-clash">Enter a resource name and a valid HTTPS link.</p>}
  </div>)}
  {resources.length < MAX_RESOURCES && <button type="button" className="rv-link" onClick={() => onChange([...resources, { name: '' }])}>+ Add resource</button>}
 </fieldset>;
}

export function DeleteTaskDialog({ title, busy, disabled, error, trigger, cancel, confirm }: { title: string; busy: boolean; disabled: boolean; error: string; trigger: RefObject<HTMLButtonElement | null>; cancel: () => void; confirm: () => void }) {
 const id = useId();
 const box = useRef<HTMLDivElement>(null);
 const cancelButton = useRef<HTMLButtonElement>(null);
 useEffect(() => {
  const button = trigger.current;
  cancelButton.current?.focus();
  return () => { if (button?.isConnected) button.focus(); };
 }, [trigger]);
 return createPortal(<div className="rv-dialog-veil">
  <div ref={box} className="rv-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-h`} aria-describedby={`${id}-p`} tabIndex={-1}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); if (!busy) cancel(); }
    if (busy && event.key === 'Tab') event.preventDefault(); else trapTab(event);
   }}>
   <h2 id={`${id}-h`}>Delete this task?</h2>
   <p id={`${id}-p`}>“{title}” and all its sessions will be removed from your roadmap.</p>
   {error && <p role="alert" className="rv-clash">{error}</p>}
   <div className="rv-dialog-actions">
    <button ref={cancelButton} className="rv-btn sm" type="button" disabled={busy} onClick={cancel}>Cancel</button>
    <button className="rv-btn sm danger" type="button" disabled={busy || disabled} onClick={() => { box.current?.focus(); confirm(); }}>{busy ? 'Deleting…' : 'Delete'}</button>
   </div>
  </div>
 </div>, document.body);
}

function ExistingTask({ context, editor, session }: { context: ViewContext; editor: TaskEditor; session: Session }) {
 const { plan, sessions, today, nowMinute, frozen, actions } = context;
 const { draft, base } = editor.editing!;
 const [panel, setPanel] = useState<TaskPanel>(null);
 const [marking, setMarking] = useState(false);
 const [justDone, setJustDone] = useState(false);
 const [confirmDelete, setConfirmDelete] = useState(!!editor.editing?.confirmDelete);
 const [deleting, setDeleting] = useState(false);
 const [deleteError, setDeleteError] = useState('');
 const deleteButton = useRef<HTMLButtonElement>(null);
 const done = isDone(session);
 const dirty = isDirty(draft, base);
 const invalidNotes = !!notesProblem(draft.notes);
 const others = onDay(sessions, draft.date).filter(item => item.id !== session.id);
 const clash = clashWith(others, draft.time, draft.minutes);
 const current = currentSession(sessions, today, nowMinute)?.id === session.id;
 const [label, tone] = done ? ['Done', 'sk'] : current ? ['Now', 'sk'] : session.missed ? ['Missed', 'am'] : session.date === today ? ['Today', 'dk'] : ['Scheduled', 'dk'];
 const close = () => editor.leave(editor.close);
 const busy = editor.busy || marking || frozen;
 async function deleteTask() {
  if (busy || deleting) return;
  setDeleting(true);
  setDeleteError('');
  const removed = await actions.removeTask(session.task_id);
  setDeleting(false);
  if (removed) editor.close();
  else setDeleteError('This task couldn’t be deleted.');
 }
 async function markDone() {
  setMarking(true);
  if (dirty && !await editor.save(!!clash)) { setMarking(false); return; }
  const ok = await actions.setDone(session, true);
  setMarking(false);
  if (ok) setJustDone(true);
 }
 async function replan(reasons: string[], note: string) {
  if (dirty && !await editor.save(!!clash)) return false;
  const ok = await actions.replan(session, reasons, note);
  if (ok) editor.close();
  return ok;
 }
 const foot = <>
  <Gains gains={session.skill_gains} done={done} />
  <div className="tm-actions">
   {invalidNotes && <p role="alert" className="rv-clash">Check your notes before saving.</p>}
   {editor.problem && <p role="alert" className="rv-clash">{editor.problem}</p>}
   <button ref={deleteButton} className="rv-btn sm danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete task</button>
   {done ? <>
    <button className="rv-btn sm" type="button" disabled={busy} onClick={() => void actions.setDone(session, false)}>Mark not done</button>
    <button className="rv-btn sm pri" type="button" disabled={busy} onClick={close}>Done</button>
   </> : <>
    <button className="rv-btn sm pri" type="button" disabled={busy || invalidNotes} onClick={() => void markDone()}>{marking ? 'Marking done…' : 'Mark done'}</button>
   </>}
  </div>
 </>;
 return <><Shell label={session.title} onClose={close} full={editor.full} setFull={editor.setFull} onStep={editor.step} onDelete={() => { if (!busy && !deleting) setConfirmDelete(true); }} foot={foot} inert={confirmDelete}
  bar={fullScreen => <TimingBar fullScreen={fullScreen} lead={session.date === today ? 'Today' : weekdayName(session.date)} status={<span className={`rv-tag ${tone} tm-status`}>{label}</span>} timer={<TaskTimer key={session.id} sessionId={session.id} minutes={session.duration_minutes} />} nav={<TaskNav position={editor.position} total={editor.total} step={editor.step} />} draft={draft} others={others} days={dayChoices(context, session.date)} startDay={plan.config.week_start_day ?? 0} defaultTime={plan.config.blocks[0]?.start_time ?? '09:00'} locked={done || busy} onChange={editor.change} onClose={close} />}>
  <div className="tm-main">
   <h2 className="tm-title">{session.title}</h2>
   <TaskTags session={session} />
   <Outcome session={session} />
   <Prerequisites session={session} open={editor.open} />
   <Steps session={session} />
   <Resources session={session} />
   <DoneWhen session={session} />
   {session.missed && !done && <p className="rv-note">You didn’t tick this off. It’s waiting in your backlog.</p>}
  </div>
  <div className="tm-side">
   {done && <section className="tm-rating" aria-label="How it went">
    {justDone && <p className="tm-rating-lead">Nice work. How did it go?</p>}
    <RatingScale label="How confident are you that you could do this again on your own?" value={draft.confidence} low="Not yet" high="Completely" disabled={busy} onChange={confidence => editor.change({ confidence })} />
    <FeelScale value={draft.feel} disabled={busy} onChange={feel => editor.change({ feel })} />
   </section>}
   <CopyTask session={session} draft={draft} actions={actions} panel={panel} setPanel={setPanel} />
   <h3 className="tm-lab">Your notes</h3>
   <NotesEditor label={`Notes for ${base.title}`} value={base.notes} disabled={busy} onDraft={notes => editor.change({ notes })} />
   <CheckYourself session={session} actions={actions} panel={panel} setPanel={setPanel} />
   {!done && <Replan session={session} disabled={busy || invalidNotes} onReplan={replan} />}
  </div>
 </Shell>
 {confirmDelete && <DeleteTaskDialog title={session.title} busy={deleting} disabled={busy} error={deleteError} trigger={deleteButton} cancel={() => { setConfirmDelete(false); setDeleteError(''); }} confirm={() => void deleteTask()} />}
 </>;
}

type NewTaskContext = { freeTimes: ViewContext['actions']['freeTimes'] } & Pick<ViewContext, 'version' | 'sessions' | 'frozen' | 'catalog' | 'today' | 'nowMinute' | 'plan'>;
type NewTaskEditor = Pick<TaskEditor, 'changeNew' | 'add' | 'leaveNew' | 'cancelNew' | 'problem' | 'busy' | 'full' | 'setFull'>;

export function NewTask({ context, editor, adding, confirming }: {
 context: NewTaskContext;
 editor: NewTaskEditor;
 adding: NonNullable<TaskEditor['adding']>;
 confirming?: boolean;
}) {
 const { sessions, frozen, catalog } = context;
 const { draft, base } = adding;
 const openings = useStudyTimes(context.freeTimes, context.version, draft.minutes, context.today, context.nowMinute, frozen);
 const id = useId();
 const change = editor.changeNew;
 const others = onDay(sessions, draft.date);
 const clash = clashWith(others, draft.time, draft.minutes);
 const earliest = earliestTaskStart(draft.date, context.today, context.nowMinute);
 const elapsed = draft.time !== null && toMinutes(draft.time) < earliest;
 const words = titleWords(draft.title);
 const resourcesValid = draft.resources.every(validResource);
 const invalidNotes = !!notesProblem(draft.notes);
 const ready = titleFits(draft.title) && !elapsed && resourcesValid && !invalidNotes && !frozen && !editor.busy;
 const status = !titleFits(draft.title) ? 'Use at most 11 words and 160 characters' : elapsed ? 'Choose a later time or Anytime' : !resourcesValid ? 'Check your resource links' : invalidNotes ? 'Check your notes' : 'Ready to add';
 const close = () => editor.leaveNew(editor.cancelNew);
 const setStep = (index: number, value: string) => change({ steps: draft.steps.map((step, at) => at === index ? value : step) });
 const foot = <>
  <span className="tm-status-text" role="status">{status}</span>
  <div className="tm-actions">
   {editor.problem && <p role="alert" className="rv-clash">{editor.problem}</p>}
   <button className="rv-btn sm" type="button" onClick={close}>Cancel</button>
   <button className="rv-btn sm pri" type="button" aria-busy={editor.busy} disabled={!ready} onClick={() => void editor.add(!!clash)}>Add task</button>
  </div>
 </>;
 return <Shell label="New task" onClose={close} full={editor.full} setFull={editor.setFull} foot={foot} inert={confirming}
  bar={fullScreen => <TimingBar fullScreen={fullScreen} lead="New task" draft={draft} others={others} days={dayChoices(context, draft.date)} earliest={earliest} startDay={context.plan.config.week_start_day ?? 0} defaultTime={context.plan.config.blocks[0]?.start_time ?? '09:00'} locked={frozen || editor.busy} onChange={change} onClose={close} />}>
  <div className="tm-main">
   <label htmlFor={`${id}-title`} className="tm-lab">Task name</label>
   <input id={`${id}-title`} type="text" className="rv-input tm-name" maxLength={160} autoFocus placeholder={DEFAULT_TASK_TITLE} aria-describedby={`${id}-words`} value={draft.title}
    onChange={event => change({ title: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (ready) void editor.add(!!clash); } }} />
   <p id={`${id}-words`} className="rv-note tm-words">{words} of 11 words</p>
   {openings.length > 0 && <div className="rv-chips tm-openings" role="group" aria-label="Available study times">
    <span className="rv-note">Free for {draft.minutes} min</span>
    {openings.slice(0, 3).map(({ date, time }) => <button type="button" className="rv-opt" key={date} disabled={editor.busy}
     aria-pressed={draft.date === date && draft.time === time} onClick={() => change({ date, time })}>
     {date === context.today ? 'Today' : shortDate(date)} · {time}
    </button>)}
   </div>}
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
   <ResourceFields resources={draft.resources} onChange={resources => change({ resources })} />
   <div className="tm-section"><label htmlFor={`${id}-done`} className="tm-lab">Done when <span className="tm-optional">optional</span></label>
    <textarea id={`${id}-done`} className="rv-input" maxLength={4000} placeholder="How you’ll know it’s finished" value={draft.doneWhen} onChange={event => change({ doneWhen: event.target.value })} /></div>
  </div>
  <div className="tm-side">
   <h3 className="tm-lab">Your notes</h3>
   <NotesEditor label="Notes for the new task" value={base.notes} disabled={frozen || editor.busy} onDraft={notes => change({ notes })} />
  </div>
 </Shell>;
}

export function TaskModal({ context, editor }: { context: ViewContext; editor: TaskEditor }) {
 if (editor.ended) return <Shell label="No more tasks" onClose={editor.close} onStep={editor.step} full={editor.full} setFull={editor.setFull}
  bar={fullScreen => <EndBar fullScreen={fullScreen} nav={<TaskNav position={editor.position} total={editor.total} step={editor.step} />} onClose={editor.close} />}>
  <div className="tm-end-screen"><EndOfTasks context={context} editor={editor} /></div>
 </Shell>;
 if (editor.adding) return <NewTask context={{ ...context, freeTimes: context.actions.freeTimes, frozen: context.addFrozen ?? context.frozen }} editor={editor} adding={editor.adding} />;
 if (editor.editing && editor.session) return <ExistingTask key={editor.session.id} context={context} editor={editor} session={editor.session} />;
 return null;
}

