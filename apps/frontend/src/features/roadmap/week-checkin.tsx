'use client';
import { useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react';
import { shortLength } from './roadmap-day';
import type { WeekFeedback, WeekPlanning } from './types';
import '@/styles/roadmap-week-checkin.css';

const DIFFICULTY = [['too_easy', 'Too easy'], ['about_right', 'Just right'], ['too_hard', 'Too hard']] as const;
const WORK = [['busier', 'Less'], ['same', 'Same'], ['freer', 'More']] as const;
const EMPTY: WeekFeedback = { workload: null, difficulty: null, confidence: null, time_available: null, adjust_days: [], skip_task_ids: [], note: '' };
const toggled = <T,>(list: T[], item: T) => list.includes(item) ? list.filter(other => other !== item) : [...list, item];

function Choices<T extends string>({ name, options, value, pick }: { name: string; options: readonly (readonly [T, string])[]; value: T | null; pick: (value: T) => void }) {
 return <div className="checkin-choices" role="radiogroup" aria-labelledby={name}>{options.map(([option, label], index) => <label key={option} className="checkin-choice">
  <input type="radio" name={name} value={option} checked={value === option} onChange={() => pick(option)} />
  <span className="checkin-card"><span className="checkin-level" aria-hidden="true">{options.map((_, bar) => <i key={bar} className={bar <= index ? 'on' : undefined} />)}</span>{label}</span>
 </label>)}</div>;
}

export function WeekDialog({ title, close, children, fromChat }: { title: string; close: () => void; children: ReactNode; fromChat: boolean }) {
 const dialog = useRef<HTMLDialogElement>(null);
 const id = useId();
 useLayoutEffect(() => {
  const node = dialog.current!;
  node.showModal();
  return () => node.close();
 }, []);
 return <dialog ref={dialog} className="week-dialog" data-chat={fromChat || undefined} aria-labelledby={id}
  onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => event.stopPropagation()}>
  <div className="checkin-head">
   <img src="/brand/pip-avatar.svg" width={40} height={40} alt="" />
   <h2 id={id}>{title}</h2>
   <button type="button" className="checkin-link" aria-label="Close" onClick={close}>×</button>
  </div>
  {children}
 </dialog>;
}

export function WeekCheckin({ planThis, unfinished, focus, disabled, tokens, buyMore, submit, close, message, error }: {
 planThis: boolean; unfinished: NonNullable<WeekPlanning['unfinished']>; focus?: string | null; disabled: boolean;
 tokens?: number; buyMore?: () => void; submit: (feedback: WeekFeedback) => void; close: () => void; message?: string; error?: string;
}) {
 const [answers, setAnswers] = useState<WeekFeedback>({ ...EMPTY, note: message?.slice(0, 500) ?? '' });
 const id = useId();
 const answer = (change: Partial<WeekFeedback>) => setAnswers(current => ({ ...current, ...change }));
 const upcoming = planThis ? 'this week' : 'next week';
 const allSkipped = unfinished.every(task => answers.skip_task_ids.includes(task.task_id));
 return <form className="checkin" aria-label="Weekly check-in" onSubmit={event => {
  event.preventDefault();
  if (!disabled) submit({ ...answers, skip_task_ids: answers.skip_task_ids.filter(taskId => unfinished.some(task => task.task_id === taskId)) });
 }}>
  <div><p id={id + '-difficulty'}>How difficult was the past week’s workload?</p>
   <Choices name={id + '-difficulty'} options={DIFFICULTY} value={answers.difficulty} pick={difficulty => answer({ difficulty })} />
  </div>
  <div><p id={id + '-work'}>How much work would you like {upcoming}?</p>
   <Choices name={id + '-work'} options={WORK} value={answers.time_available} pick={time_available => answer({ time_available })} />
  </div>
  <label className="checkin-note">Anything specific to focus on?
   <textarea rows={2} maxLength={500} placeholder={focus ? 'Suggested focus: ' + focus : 'Optional'} value={answers.note} onChange={event => answer({ note: event.target.value })} />
  </label>
  {unfinished.length > 0 && <details><summary>Unfinished work ({unfinished.length})</summary>
     <div className="checkin-caption"><p id={`${id}-carry`}>Pip will fit unfinished work into {upcoming} where possible. Tick any you&apos;d rather leave in your backlog.</p>
      <button type="button" className="checkin-link" onClick={() => answer({ skip_task_ids: allSkipped ? [] : unfinished.map(task => task.task_id) })}>{allSkipped ? 'Clear' : 'Select all'}</button></div>
     <ul className="checkin-tasks">{unfinished.map(task => <li key={task.task_id}><label>
      <input type="checkbox" aria-describedby={`${id}-carry`} checked={answers.skip_task_ids.includes(task.task_id)} onChange={() => answer({ skip_task_ids: toggled(answers.skip_task_ids, task.task_id) })} />
      <span className="checkin-task">{task.title}</span>{' '}<span className="checkin-length">{shortLength(task.minutes)}</span>
     </label></li>)}</ul>

  </details>}
  {tokens !== undefined && <div className="checkin-balance" id={id + '-token'}>
   <div><strong>Week tokens</strong>
    <p>You have {tokens} week {tokens === 1 ? 'token' : 'tokens'}</p>
    <span>Use 1 for {upcoming} · {Math.max(tokens - 1, 0)} left</span></div>
   {buyMore && <button type="button" className="checkin-get-more" aria-haspopup="dialog" onClick={buyMore}>Get more tokens</button>}
  </div>}
  {error && <p role="alert">{error}</p>}
  <div className="checkin-nav">
   <button type="button" className="checkin-link" onClick={close}>Cancel</button>
   <button type="submit" className="rv-btn pri checkin-next" aria-describedby={tokens !== undefined ? id + '-token' : undefined} disabled={disabled}
    onClick={event => { if (event.detail > 1) event.preventDefault(); }}>{tokens !== undefined ? 'Use 1 token & plan' : 'Create plan'}</button>
  </div>
 </form>;
}
