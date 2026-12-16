"use client";
import { useEffect, useId, useRef, useState } from 'react';
import { categoryLabels, taskMarkdown } from './task-copy';
import { MaterialText, parseSteps, taskIntro, type TaskDraft } from './task-form';
import { TaskAsk } from './task-ask';
import { TaskQuiz } from './task-quiz';
import type { RoadmapActions } from './day-list';
import type { Session } from './types';

type Feel = NonNullable<Session['feel']>;
const REPLAN_REASONS = [['too_long', 'Too long'], ['too_hard', 'Too hard'], ['no_time', 'No time'], ['missing_prerequisite', 'Missing a prerequisite'], ['other', 'Other']] as const;
const FEELINGS: [Feel, string][] = [['too_easy', 'Too easy'], ['right', 'Right'], ['too_hard', 'Too hard']];
const NOTE_LIMIT = 500;

export function TaskTags({ session }: { session: Session }) {
 if (!session.category && !session.skills.length && !session.repeat_of) return null;
 return <div className="rv-chips tm-skills" aria-label="Skills it works on" role="list">
  {session.category && <span role="listitem" className="rv-tag tm-type">{categoryLabels[session.category]}</span>}
  {session.skills.map(skill => <span key={skill.name} role="listitem" className="rv-tag sk">{skill.name}</span>)}
  {session.repeat_of && <span role="listitem" className="rv-tag am" title={session.repeat_of.reason}>Repeat</span>}
 </div>;
}

export function Outcome({ session }: { session: Session }) {
 if (!session.outcome) return null;
 return <section className="tm-section tm-outcome" aria-labelledby={`outcome-${session.id}`}>
  <h3 id={`outcome-${session.id}`} className="tm-lab">Outcome</h3>
  <p>{session.outcome}</p>
 </section>;
}

export function Prerequisites({ session, open }: { session: Session; open: (id: string) => void }) {
 if (!session.prerequisites?.length) return null;
 return <section className="tm-section" aria-labelledby={`before-${session.id}`}>
  <h3 id={`before-${session.id}`} className="tm-lab">Before you start</h3>
  <ul className="tm-prereqs">{session.prerequisites.map(item => <li key={item.task_id}>
   <input type="checkbox" checked={item.done} readOnly aria-readonly="true" aria-label={`${item.title}: ${item.done ? 'done' : 'not done'}`} onChange={() => undefined} />
   {item.session_id
    ? <button type="button" className="tm-prereq-link" onClick={() => open(item.session_id!)}>{item.title}</button>
    : <span>{item.title}</span>}
  </li>)}</ul>
 </section>;
}

export function Steps({ session }: { session: Session }) {
 const structured = session.steps?.length ? session.steps : null;
 const { intro, steps } = structured ? { intro: taskIntro(session), steps: [] as string[] } : parseSteps(session.description);
 const fallback = !structured && !intro && !steps.length && session.instructions.trim() !== session.title.trim() ? session.instructions : '';
 return <section className="tm-section" aria-labelledby={`steps-${session.id}`}>
  <h3 id={`steps-${session.id}`} className="tm-lab">Steps to follow</h3>
  {(intro || fallback) && <p className="tm-intro">{intro || fallback}</p>}
  {structured && <ol className="tm-steps">{structured.map((step, index) => <li key={index}>
   <span className="tm-n" aria-hidden="true">{index + 1}</span><p>{step.text}</p>{step.minutes != null && <span className="tm-min">{step.minutes} min</span>}
  </li>)}</ol>}
  {steps.length > 0 && <ol className="tm-steps">{steps.map((step, index) => <li key={index}><span className="tm-n" aria-hidden="true">{index + 1}</span><p>{step}</p></li>)}</ol>}
  {!structured && !intro && !fallback && !steps.length && <p className="rv-note">No steps were written for this task.</p>}
 </section>;
}

export function Resources({ session }: { session: Session }) {
 if (!session.materials?.length) return null;
 return <section className="tm-section" aria-labelledby={`resources-${session.id}`}>
  <h3 id={`resources-${session.id}`} className="tm-lab">Resources</h3>
  <ul className="tm-mats">{session.materials.map((item, index) => <li key={index}><span><MaterialText text={item} search={session.origin === 'generated'} /></span><span className="tm-out" aria-hidden="true">↗</span></li>)}</ul>
 </section>;
}

export function DoneWhen({ session }: { session: Session }) {
 return <section className="tm-section tm-donewhen" aria-labelledby={`done-when-${session.id}`}>
  <h3 id={`done-when-${session.id}`} className="tm-lab">Done when</h3>
  <p>{session.completion_criterion}</p>
 </section>;
}

export type TaskPanel = 'ask' | 'quiz' | null;
type PanelProps = { session: Session; actions: RoadmapActions; panel: TaskPanel; setPanel: (panel: TaskPanel) => void };

export function CheckYourself({ session, actions, panel, setPanel }: PanelProps) {
 const open = panel === 'quiz';
 const button = useRef<HTMLButtonElement>(null);
 const close = () => { setPanel(null); button.current?.focus(); };
 return <div className="tm-side-block">
  <button ref={button} type="button" className="rv-btn sm tm-check tm-pip-button" aria-expanded={open} onClick={() => setPanel('quiz')}>Check yourself</button>
  <p className="tm-hint">Pip asks three questions on this task and reviews your answers.</p>
  {open && <TaskQuiz session={session} actions={actions} onClose={close} />}
 </div>;
}

export function Replan({ session, disabled, onReplan }: { session: Session; disabled: boolean; onReplan: (reasons: string[], note: string) => Promise<boolean> }) {
 const [reasons, setReasons] = useState<string[]>([]);
 const [note, setNote] = useState('');
 const [sending, setSending] = useState(false);
 const [failed, setFailed] = useState(false);
 const ready = reasons.length > 0 || note.trim().length > 0;
 const toggle = (reason: string) => setReasons(current => current.includes(reason) ? current.filter(item => item !== reason) : [...current, reason]);
 async function submit() {
  setSending(true); setFailed(false);
  const ok = await onReplan(REPLAN_REASONS.map(([id]) => id).filter(id => reasons.includes(id)), note);
  setSending(false);
  if (!ok) setFailed(true);
 }
 return <section className="tm-side-block" aria-labelledby={`replan-${session.id}`}>
  <h3 id={`replan-${session.id}`} className="tm-lab">Can’t do this one?</h3>
  <p className="tm-hint">Tell Pip why and it will replan.</p>
  <div className="tm-reasons" role="group" aria-label="Why you can’t do this one">
   {REPLAN_REASONS.map(([id, label]) => <button key={id} type="button" className="rv-opt" aria-pressed={reasons.includes(id)} disabled={disabled || sending} onClick={() => toggle(id)}>{label}</button>)}
  </div>
  <label className="tm-lab sub" htmlFor={`replan-note-${session.id}`}>Add your own reason <span className="tm-optional">optional</span></label>
  <textarea id={`replan-note-${session.id}`} className="rv-input tm-recall" rows={2} maxLength={NOTE_LIMIT} disabled={disabled || sending} value={note} onChange={event => setNote(event.target.value)} />
  {failed && <p role="alert" className="rv-clash">Pip couldn’t replan this task. Try again.</p>}
  <button type="button" className="rv-btn sm pri tm-replan" disabled={!ready || disabled || sending} onClick={() => void submit()}>{sending ? 'Asking Pip…' : 'Ask Pip to replan'}</button>
 </section>;
}

export function FeelScale({ value, disabled, onChange }: { value: Session['feel'] | null; disabled: boolean; onChange: (value: Feel | null) => void }) {
 const label = useId();
 return <div className="tm-feel-block">
  <p className="rv-rate-q" id={label}>How did it feel?</p>
  <div className="tm-feel" role="radiogroup" aria-labelledby={label}>
   {FEELINGS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={value === id} disabled={disabled} onClick={() => onChange(value === id ? null : id)}>{label}</button>)}
  </div>
 </div>;
}

export function CopyTask({ session, draft, actions, panel, setPanel }: PanelProps & { draft: TaskDraft }) {
 const askButton = useRef<HTMLButtonElement>(null);
 const closeAsk = () => { setPanel(null); askButton.current?.focus(); };
 const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
 const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
 useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
 async function copy() {
  try {
   await navigator.clipboard.writeText(taskMarkdown(session, draft));
   setState('copied');
  } catch { setState('failed'); }
  if (timer.current) clearTimeout(timer.current);
  timer.current = setTimeout(() => setState('idle'), 3000);
 }
 return <div className="tm-copy">
  <div className="tm-copy-row">
   <button type="button" className="rv-btn sm" onClick={() => void copy()}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{state === 'copied' ? <path d="m5 12 5 5 9-10" /> : <><rect x="8" y="3" width="8" height="4" rx="1" /><path d="M16 5h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2" /></>}</svg>
    Copy task to clipboard
   </button>
   <button ref={askButton} type="button" className="rv-btn sm tm-pip-button" aria-expanded={panel === 'ask'} onClick={() => setPanel('ask')}>Ask Pip</button>
   <span role="status" className={`tm-copy-state${state === 'failed' ? ' bad' : ''}`}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy. Try again.' : ''}</span>
  </div>
  <p className="tm-hint">Paste this into your own AI assistant so it can guide you through the task step by step.</p>
  {panel === 'ask' && <TaskAsk session={session} actions={actions} onClose={closeAsk} />}
 </div>;
}
