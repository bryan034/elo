"use client";
import { useEffect, useRef, useState } from 'react';
import { fullDate } from './roadmap-calendar';
import { isDone, shortLength, timeRange, toMinutes } from './roadmap-day';
import { formatCountdown, startSessionTimer, useSessionTimer } from './task-timer';
import type { TaskEditor, ViewContext } from './day-list';
import type { Session } from './types';

export function stoppingPoints(session: Session, { plan, nowMinute }: Pick<ViewContext, 'plan' | 'nowMinute'>) {
 if (!session.start_time || (session.slots ?? 1) > 1 || isDone(session)) return [];
 const steps = session.steps ?? [];
 const timed = steps.length > 0 && steps.every(step => step.minutes);
 let minutes = 0;
 const points = timed ? steps.map(step => ({ minutes: minutes += step.minutes!, text: step.text }))
  : [15, 25, 45].map(minutes => ({ minutes, text: '' }));
 if (timed && minutes !== session.duration_minutes) return [];
 const { preferred_session_minutes: maximum, min_session_minutes = 25 } = plan.config;
 const elapsed = (nowMinute ?? 0) - toMinutes(session.start_time);
 return points.filter(point => {
  const remaining = session.duration_minutes - point.minutes;
  return point.minutes >= 5 && point.minutes > elapsed && remaining >= Math.min(min_session_minutes, maximum) && remaining <= maximum;
 });
}

type Props = { session: Session; context: ViewContext; editor: TaskEditor };

function ShortSession({ session, context, editor, close }: Props & { close: () => void }) {
 const dialog = useRef<HTMLDialogElement>(null);
 const points = stoppingPoints(session, context);
 const [minutes, setMinutes] = useState(points[0]?.minutes ?? 0);
 const [target, setTarget] = useState<{ date: string; start_time: string } | null>();
 const [pending, setPending] = useState(false);
 const [error, setError] = useState('');
 const [saved, setSaved] = useState(false);
 useEffect(() => {
  if (!saved || session.duration_minutes !== minutes) return;
  close();
  startSessionTimer(session.id);
  editor.open(session.id);
 }, [saved, session.id, session.duration_minutes, minutes, editor, close]);
 const remaining = session.duration_minutes - minutes;
 useEffect(() => {
  const node = dialog.current!;
  node.showModal();
  return () => node.close();
 }, []);
 useEffect(() => {
  let active = true;
  if (pending) return;
  setTarget(undefined);
  void context.actions.freeTimes(remaining, session.id, true).then(result => {
   if (!active) return;
   if (!result || result.version !== context.version) { setError('Free times changed or could not be loaded. Reopen this panel to try again.'); return; }
   const day = result.days.find(d => d.date >= session.date && !d.rest_day && d.kind === 'study' && d.starts.length && context.lockedWeek(d.date) === null);
   setTarget(day ? { date: day.date, start_time: day.starts[0] } : null);
  });
  return () => { active = false; };
 }, [remaining, session.id, session.date, context.version, pending]);
 async function split() {
  if (!target || pending) return;
  setPending(true);
  const success = await context.actions.saveSession(session.id, { split: { minutes, ...target } }, false);
  if (!success) {
   setPending(false);
   setError('This change wasn’t saved. Close and check the available times again.');
   return;
  }
  setSaved(true);
 }
 return <dialog className="schedule-dialog" ref={dialog} aria-labelledby="short-h" onCancel={event => { event.preventDefault(); if (!pending) close(); }}>
  <h2 id="short-h">How much time do you have?</h2>
  <div className="rv-chips">{points.map(point => <button key={point.minutes} type="button" className="rv-opt" disabled={pending} aria-pressed={minutes === point.minutes} onClick={() => { setError(''); setMinutes(point.minutes); }}>{shortLength(point.minutes)}</button>)}</div>
  <p>{points.find(point => point.minutes === minutes)?.text || session.title}</p>
  <p className="rv-note" role="status">{error || (target === undefined ? 'Finding a study block…' : target
   ? `Continue for ${shortLength(remaining)} on ${fullDate(target.date)} at ${target.start_time}. Your notes stay with both sessions.`
   : 'No later study block fits the rest. Try a different stopping point or move the whole session.')}</p>
  <div className="rv-chips">
   <button type="button" className="rv-btn pri" aria-busy={pending} disabled={pending || !target || !!error || context.frozen} onClick={() => void split()}>Start {shortLength(minutes)} and schedule the rest</button>
   <button type="button" className="rv-btn" disabled={pending} onClick={close}>Cancel</button>
  </div>
 </dialog>;
}

export function FocusSession({ session, context, editor }: Props) {
 const [short, setShort] = useState(false);
 const { secondsLeft, saved, running } = useSessionTimer(session.id, session.duration_minutes);
 const today = session.date === context.today;
 const current = today && session.start_time && context.nowMinute !== null && toMinutes(session.start_time) <= context.nowMinute;
 const left = current ? toMinutes(session.start_time!) + session.duration_minutes - context.nowMinute! : 0;
 const canSplit = today && !saved && !context.frozen && stoppingPoints(session, context).length > 0;
 const start = () => { if (today) startSessionTimer(session.id); editor.open(session.id); };
 const detail = session.steps?.[0]?.text || session.outcome || session.completion_criterion || session.instructions;
 return <section className="study-focus" aria-label="Focus session">
  <div className="study-copy">
   <div className="study-when"><strong>{running ? 'In focus' : saved ? 'Paused' : current ? 'Now' : today ? 'Up next' : 'Planned'}</strong>{timeRange(session)}{left > 0 && !saved && ` · ${shortLength(left)} left`}</div>
   <h3><button type="button" onClick={() => editor.open(session.id)}>{session.title}</button></h3>
   {detail && detail !== session.title && <p>{detail}</p>}
   <div className="study-actions">
    <button className="rv-btn" type="button" onClick={start}>
     <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 2v16l13-8Z" fill="currentColor" /></svg>
     {!today ? 'View task' : running ? 'Open timer' : saved ? 'Resume focus' : 'Start focus'}
    </button>
    {canSplit && <button className="rv-btn" type="button" onClick={() => setShort(true)}>I have less time</button>}
    <button type="button" className="study-move" aria-label={`Mark done: ${session.title}`} disabled={context.frozen} onClick={() => void context.actions.setDone(session, true)}>Mark done</button>
    {!context.frozen && <button type="button" className="study-move" onClick={() => context.reschedule?.(session)}>Move</button>}
   </div>
  </div>
  <div className="study-dial">
   <svg viewBox="0 0 180 180" aria-hidden="true">{Array.from({ length: 60 }, (_, i) =>
    <path key={i} d={i % 5 ? 'M90 8V14' : 'M90 4V17'} transform={`rotate(${i*6} 90 90)`} stroke={i < secondsLeft / session.duration_minutes ? 'var(--mint)' : 'var(--slate)'} strokeWidth={i % 5 ? 1.6 : 2.5} strokeLinecap="round" />)}</svg>
   <span className={secondsLeft >= 3600 ? 'long' : ''}>{formatCountdown(secondsLeft)}</span>
   <small>{saved ? 'Time left' : 'Focus timer'}</small>
  </div>
  {short && <ShortSession context={context} session={session} editor={editor} close={() => setShort(false)} />}
 </section>;
}
