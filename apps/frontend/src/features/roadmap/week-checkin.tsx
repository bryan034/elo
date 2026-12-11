"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { shortLength } from './roadmap-day';
import type { WeekFeedback, WeekPlanning } from './types';
import '@/styles/roadmap-week-checkin.css';

const SLIDES = 4;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WORKLOAD = [['too_light', 'Light'], ['about_right', 'Just right'], ['too_much', 'Heavy']] as const;
const DIFFICULTY = [['too_easy', 'Too easy'], ['about_right', 'Just right'], ['too_hard', 'Too hard']] as const;
const CONFIDENCE = [['low', 'Low'], ['ok', 'Okay'], ['high', 'High']] as const;
const TIME = [['busier', 'Busier'], ['same', 'Same'], ['freer', 'More free']] as const;
const EMPTY: WeekFeedback = { workload: null, difficulty: null, confidence: null, time_available: null, adjust_days: [], skip_task_ids: [], note: '' };
const SKIPPED: Partial<WeekFeedback>[] = [{ workload: null }, { difficulty: null, confidence: null }, { time_available: null, adjust_days: [] }];

const toggled = <T,>(list: T[], item: T) => list.includes(item) ? list.filter(other => other !== item) : [...list, item];

function Choices<T extends string>({ name, labelledBy, options, value, pick }: { name: string; labelledBy: string; options: readonly (readonly [T, string])[]; value: T | null; pick: (value: T) => void }) {
 return <div className="checkin-choices" role="radiogroup" aria-labelledby={labelledBy}>{options.map(([option, label], index) => <label key={option} className="checkin-choice">
  <input type="radio" name={name} value={option} checked={value === option} onChange={() => pick(option)} />
  <span className="checkin-card"><span className="checkin-level" aria-hidden="true">{options.map((_, bar) => <i key={bar} className={bar <= index ? 'on' : undefined} />)}</span>{label}</span>
 </label>)}</div>;
}

export function WeekCheckin({ planThis, unfinished, focus, disabled, tokenNote, submit, close }: { planThis: boolean; unfinished: NonNullable<WeekPlanning['unfinished']>; focus?: string | null; disabled: boolean; tokenNote?: string | null; submit: (feedback: WeekFeedback) => void; close: () => void }) {
 const [slide, setSlide] = useState(0);
 const [back, setBack] = useState(false);
 const [answers, setAnswers] = useState<WeekFeedback>(EMPTY);
 const heading = useRef<HTMLHeadingElement>(null);
 const id = useId();
 const titleId = `${id}-title`;
 useEffect(() => { heading.current?.focus(); }, [slide]);
 const answer = (change: Partial<WeekFeedback>) => setAnswers(current => ({ ...current, ...change }));
 const go = (to: number) => { setBack(to < slide); setSlide(to); };
 const last = slide === SLIDES - 1;
 const reviewed = planThis ? 'last week' : 'this week';
 const upcoming = planThis ? 'this week' : 'next week';
 const Upcoming = planThis ? 'This week' : 'Next week';
 const title = [`How was the workload ${reviewed}?`, 'How hard were the tasks?', `Is ${upcoming} different for you?`, 'Unfinished work'][slide];
 const allSkipped = unfinished.every(task => answers.skip_task_ids.includes(task.task_id));
 function advance(event: FormEvent) {
  event.preventDefault();
  if (!last) return go(slide + 1);
  if (disabled) return;
  submit({ ...answers, skip_task_ids: answers.skip_task_ids.filter(taskId => unfinished.some(task => task.task_id === taskId)) });
 }
 function keys(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  close();
 }
 return <form className="checkin" aria-label="Weekly check-in" tabIndex={-1} onSubmit={advance} onKeyDown={keys}>
  <div className="checkin-head">
   <p className="checkin-count" aria-live="polite">Question {slide + 1} of {SLIDES}</p>
   <button type="button" className="checkin-link" onClick={close}>Close</button>
   <div className="checkin-track" aria-hidden="true">{Array.from({ length: SLIDES }, (_, step) => <i key={step} className={step <= slide ? 'on' : undefined} />)}</div>
  </div>
  <div key={slide} className="checkin-slide" data-back={back || undefined}>
   <h2 ref={heading} id={titleId} className="checkin-title" tabIndex={-1}>{title}</h2>
   {slide === 0 && <Choices name={`${id}-workload`} labelledBy={titleId} options={WORKLOAD} value={answers.workload} pick={workload => answer({ workload })} />}
   {slide === 1 && <>
    <Choices name={`${id}-difficulty`} labelledBy={titleId} options={DIFFICULTY} value={answers.difficulty} pick={difficulty => answer({ difficulty })} />
    <fieldset className="checkin-group"><legend>How confident do you feel about {planThis ? "last week's" : "this week's"} topics?</legend>
     <div className="checkin-pills">{CONFIDENCE.map(([value, label]) => <label key={value} className="checkin-pill"><input type="radio" name={`${id}-confidence`} value={value} checked={answers.confidence === value} onChange={() => answer({ confidence: value })} /><span>{label}</span></label>)}</div>
    </fieldset>
   </>}
   {slide === 2 && <>
    <Choices name={`${id}-time`} labelledBy={titleId} options={TIME} value={answers.time_available} pick={time_available => answer({ time_available, adjust_days: [] })} />
    {(answers.time_available === 'busier' || answers.time_available === 'freer') && <fieldset className="checkin-group checkin-reveal"><legend>Which days would you like to spend {answers.time_available === 'busier' ? 'less' : 'more'} time on?</legend>
     <div className="checkin-days">{DAYS.map((day, index) => <label key={day} className="checkin-pill"><input type="checkbox" checked={answers.adjust_days.includes(index)} onChange={() => answer({ adjust_days: toggled(answers.adjust_days, index).sort() })} /><span>{day}</span></label>)}</div>
    </fieldset>}
   </>}
   {last && <>
    {unfinished.length ? <>
     <div className="checkin-caption"><p id={`${id}-carry`}>All unfinished tasks carry over to {upcoming} by default. Tick any you&apos;d rather leave in your backlog.</p>
      <button type="button" className="checkin-link" onClick={() => answer({ skip_task_ids: allSkipped ? [] : unfinished.map(task => task.task_id) })}>{allSkipped ? 'Clear' : 'Select all'}</button></div>
     <ul className="checkin-tasks">{unfinished.map(task => <li key={task.task_id}><label>
      <input type="checkbox" aria-describedby={`${id}-carry`} checked={answers.skip_task_ids.includes(task.task_id)} onChange={() => answer({ skip_task_ids: toggled(answers.skip_task_ids, task.task_id) })} />
      <span className="checkin-task">{task.title}</span>{' '}<span className="checkin-length">{shortLength(task.minutes)}</span>
     </label></li>)}</ul>
    </> : <p className="checkin-empty">There&apos;s nothing unfinished to carry over.</p>}
    {focus && <div className="checkin-focus"><img src="/brand/pip-avatar.svg" alt="" width={36} height={36} /><p>{Upcoming}, Pip will focus on: <strong>{focus}</strong></p></div>}
    <label className="checkin-note">Anything you want more of {upcoming}?<textarea rows={3} maxLength={500} value={answers.note} onChange={event => answer({ note: event.target.value })} /></label>
    {tokenNote && <p className="small" id={`${id}-token`}>{tokenNote}</p>}
   </>}
  </div>
  <div className="checkin-nav">
   {slide > 0 && <button type="button" className="btn ghost" onClick={() => go(slide - 1)}>Back</button>}
   {!last && <button type="button" className="checkin-link checkin-skip" onClick={() => { answer(SKIPPED[slide]); go(slide + 1); }}>Skip question</button>}
   {/* Ignores the second click of a double-click on "Next", which lands on the submit button. */}
   <button type="submit" className="btn primary checkin-next" aria-describedby={last && tokenNote ? `${id}-token` : undefined} disabled={last && disabled} onClick={event => { if (last && event.detail > 1) event.preventDefault(); }}>{last ? `Plan ${upcoming}` : 'Next'}</button>
  </div>
 </form>;
}
