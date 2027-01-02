"use client";
import { useEffect, useRef, useState } from 'react';
import { addDays, monthName, dayOfMonth, shortDate, weekStart, weekdayName } from './roadmap-calendar';
import { minutesOf, shortLength, toClock, toMinutes } from './roadmap-day';
import { SkillTags } from './skill-gains';
import type { TaskEditor, ViewContext } from './day-list';
import type { BacklogPlan, FreeDay, Session } from './types';

const range = (start: string, minutes: number) => `${start}–${toClock(toMinutes(start) + minutes)}`;
const dayLabel = (day: string, today: string) => day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : `${weekdayName(day)} ${dayOfMonth(day)}${weekStart(day) !== weekStart(today) ? ` ${monthName(day)}` : ''}`;
const dayText = (day: string, today: string) => day === today ? 'today' : `${weekdayName(day)} ${shortDate(day)}`;

export function ReschedulePanel({ session, context, onMoved, onClose }: { session: Session; context: ViewContext; onMoved: (message: string) => void; onClose: () => void }) {
 const { actions, today, version, frozen } = context;
 const [days, setDays] = useState<FreeDay[] | null>(null); const [failed, setFailed] = useState(false);
 const [choice, setChoice] = useState<{ date: string; start: string } | null>(null);
 const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
 const chosen = useRef(choice); chosen.current = choice;
 useEffect(() => {
  let live = true;
  void actions.freeTimes(session.duration_minutes, session.id).then(value => {
   if (!live) return;
   if (!value || value.version !== version) { setDays(null); setFailed(true); return; }
   const options = value.days.map(day => day.date === session.date ? { ...day, starts: day.starts.filter(start => start !== session.start_time) } : day);
   setFailed(false); setDays(options);
   const current = chosen.current;
   if (!current) { const first = options.find(day => !day.rest_day && day.starts.length); if (first) setChoice({ date: first.date, start: first.starts[0] }); return; }
   const day = options.find(item => item.date === current.date);
   if (day && !day.starts.includes(current.start) && day.starts.length) {
    const next = day.starts.find(start => start > current.start) || day.starts[0];
    setChoice({ date: current.date, start: next });
    setNote(`${current.start} ${current.date === today ? 'today' : `on ${dayText(current.date, today)}`} was just taken, so this moved to the next free time, ${range(next, session.duration_minutes)}.`);
   }
  });
  return () => { live = false; };
 }, [version, session.id, session.duration_minutes, session.date, session.start_time]);
 const pick = (date: string, start: string | undefined) => { setNote(''); setChoice(start ? { date, start } : { date, start: '' }); };
 const day = choice ? days?.find(item => item.date === choice.date) : undefined;
 const valid = !!choice && !!day && day.starts.includes(choice.start);
 const thisWeek = weekStart(today);
 const chip = (item: FreeDay) => <button key={item.date} type="button" className={`rv-opt${item.rest_day ? ' rest' : ''}`} aria-pressed={choice?.date === item.date} disabled={!item.starts.length} onClick={() => pick(item.date, item.starts[0])}>{item.rest_day ? `${weekdayName(item.date)} ${dayOfMonth(item.date)} · rest day` : dayLabel(item.date, today)}</button>;
 async function confirm() {
  if (!valid || busy) return;
  setBusy(true);
  const moved = await actions.move([{ session_id: session.id, date: choice!.date, start_time: choice!.start }]);
  setBusy(false);
  if (moved) onMoved(`Moved “${session.title}” to ${dayText(choice!.date, today)}, ${range(choice!.start, session.duration_minutes)}.`);
 }
 async function eloPick() {
  const plan = session.missed ? await actions.backlogPlan([session.id]) : null; const move = plan?.moves?.find(item => item.session_id === session.id);
  if (move?.date && move.start_time) pick(move.date, move.start_time);
  else { const first = days?.find(item => !item.rest_day && item.starts.length); if (first) pick(first.date, first.starts[0]); }
 }
 return <div className="rv-rs" role="group" aria-label={`Reschedule ${session.title}`}>
  {failed && <p className="rv-rs-warn" role="alert">Free times couldn’t be loaded. Close this and try again.</p>}
  {!days && !failed && <p className="rv-note" role="status">Finding free times…</p>}
  {days && <>
   <p className="rv-rs-h">Suggested times<span>Never overlaps your other tasks</span></p>
   <div className="rv-rs-sugs">{days.filter(item => !item.rest_day && item.starts.length).slice(0, 3).map(item => <button key={item.date} type="button" className="rv-rs-sug" aria-pressed={choice?.date === item.date && choice.start === item.starts[0]} onClick={() => pick(item.date, item.starts[0])}>{dayLabel(item.date, today)}<span>{range(item.starts[0], session.duration_minutes)}{item.kind === 'after_block' ? ', after your block' : ''}</span></button>)}</div>
   {!days.some(item => item.starts.length) && <p className="rv-note">No free time in the next two weeks.</p>}
   <p className="rv-rs-h">Or choose a day</p>
   <p className="rv-rs-sub">This week</p>
   <div className="rv-chips">{days.filter(item => weekStart(item.date) === thisWeek).map(chip)}</div>
   {days.some(item => weekStart(item.date) !== thisWeek) && <><p className="rv-rs-sub">Next week</p><div className="rv-chips">{days.filter(item => weekStart(item.date) !== thisWeek).map(chip)}</div></>}
   {day && <>
    {day.rest_day && <p className="rv-rs-rest">{weekdayName(day.date)} is a rest day in your plan. You can still use it; Pip just won’t suggest it.</p>}
    <p className="rv-rs-h">Free times {day.date === today ? 'today' : `on ${dayText(day.date, today)}`}</p>
    {day.starts.length > 0 ? <div className="rv-chips">{day.starts.slice(0, 8).map(start => <button key={start} type="button" className="rv-opt" aria-pressed={choice?.start === start} onClick={() => pick(day.date, start)}>{range(start, session.duration_minutes)}</button>)}</div>
     : <p className="rv-note">No free time left that day. Choose another day.</p>}
    {day.kind === 'after_block' && <p className="rv-note">Your study block is full that day, so these start after it.</p>}
   </>}
   {note && <p className="rv-rs-warn" role="status">{note}</p>}
  </>}
  {frozen && context.paused && <p className="rv-rs-warn" role="status">{context.paused}</p>}
  <div className="rv-chips"><button className="rv-btn sm pri" type="button" disabled={!valid || busy || frozen} onClick={() => void confirm()}>{valid ? `Move to ${dayText(choice!.date, today)}, ${range(choice!.start, session.duration_minutes)}` : 'Choose a day'}</button><button className="rv-btn sm" type="button" onClick={onClose}>Cancel</button></div>
  <div className="rv-rs-more"><button type="button" className="rv-link" disabled={!days || busy} onClick={() => void eloPick()}>Let Pip pick a time</button>
   {session.missed && <button type="button" className="rv-link danger" disabled={busy || frozen} onClick={() => void actions.skip(session.id).then(done => { if (done) onMoved(`Skipped “${session.title}”.`); })}>Skip this session</button>}</div>
 </div>;
}

export const backlogItems = (sessions: Session[]) => sessions.filter(item => item.missed);

export function Backlog({ context, editor }: { context: ViewContext; editor: TaskEditor }) {
 const { sessions, actions, today, frozen, paused, version } = context;
 const all = backlogItems(sessions);
 const [limit, setLimit] = useState(0);
 const items = limit ? all.filter(item => item.duration_minutes <= limit) : all;
 const [preview, setPreview] = useState<BacklogPlan | null>(null);
 const proposal = preview?.version === version ? preview.moves : null;
 const [message, setMessage] = useState(''); const [failure, setFailure] = useState(''); const [busy, setBusy] = useState(false);
 async function propose() {
  setPreview(null); setMessage(''); setFailure(''); setBusy(true);
  const plan = await actions.backlogPlan(limit ? items.map(item => item.id) : undefined);
  setBusy(false);
  if (plan && plan.version === version && Array.isArray(plan.moves)) setPreview(plan); else setFailure('Pip couldn’t suggest times right now. Try again in a moment.');
 }
 const placed = proposal?.filter(item => item.date && item.start_time).slice(0, 50) || [];
 async function apply() {
  setBusy(true);
  const moved = await actions.move(placed.map(item => ({ session_id: item.session_id, date: item.date!, start_time: item.start_time! })));
  setBusy(false);
  if (moved) { setPreview(null); setMessage(`Pip moved ${placed.length} ${placed.length === 1 ? 'task' : 'tasks'} into free times this week and next.`); }
 }
 return <section className="rv-card rv-backlog" aria-label="Backlog">
  <div className="schedule-summary">
   <h2>Backlog</h2>
   {all.length > 0 && <span>{items.length} {items.length === 1 ? 'task' : 'tasks'} · {shortLength(minutesOf(items))}</span>}
  </div>
  {!!all.length && <div className="backlog-tools">
   {(all.length > 1 || limit > 0) && <div className="rv-chips" role="group" aria-label="Time available">
    {[0, 15, 30, 60].map(minutes => <button type="button" className="rv-opt" key={minutes} disabled={busy} aria-pressed={limit === minutes}
     onClick={() => { setLimit(minutes); setPreview(null); setFailure(''); setMessage(''); }}>{minutes ? `≤ ${shortLength(minutes)}` : 'All'}</button>)}
   </div>}
   {items.length > 0 && !proposal && (!limit || items.length <= 50) && <button className="rv-btn sm pri" type="button" disabled={busy} onClick={() => void propose()}>
    {busy ? 'Finding times…' : limit ? 'Suggest times for these tasks' : 'Let Pip reschedule all'}
   </button>}
  </div>}
  {failure && <p className="rv-rs-warn" role="alert">{failure}</p>}
  {proposal && items.length > 0 && <div className="rv-rs" role="region" aria-label="Pip’s suggested times for your backlog">
   <p className="rv-rs-h">Pip’s suggested times</p>
   <p className="rv-note" style={{ fontSize: 12 }}>Review the proposed times before moving your tasks. Pip skips rest days and looks for study blocks first.</p>
   <ul className="rv-auto-rows">{proposal.map(item => <li key={item.session_id}><span>{item.title}</span><strong className={item.date ? undefined : 'none'}>{item.date && item.start_time ? `${dayLabel(item.date, today)}, ${range(item.start_time, item.duration_minutes)}` : 'No free time in the next two weeks'}</strong></li>)}</ul>
   {frozen && paused && <p className="rv-rs-warn" role="status">{paused}</p>}
   <div className="rv-chips"><button className="rv-btn sm pri" type="button" disabled={!placed.length || busy || frozen} onClick={() => void apply()}>Move {placed.length} {placed.length === 1 ? 'task' : 'tasks'}</button><button className="rv-btn sm" type="button" onClick={() => setPreview(null)}>Cancel</button></div>
   <p className="rv-note" style={{ fontSize: 12 }}>You can still move any of them afterwards.</p>
  </div>}
  {message && <p className="rv-status" role="status" style={{ margin: '0 0 12px' }}>{message}</p>}
  {!all.length && !message && <p className="rv-note">You’re caught up. Missed sessions will appear here.</p>}
  {!!all.length && !items.length && <p className="rv-note">No tasks fit this time. Choose a longer block or show all.</p>}
  {items.length > 0 && <ul className="rv-backlog-list">{items.map(item =>
   <li className="rv-backlog-item" key={item.id}>
    <div className="rv-task-body">
     <button className="rv-ttl" type="button" aria-haspopup="dialog" onClick={() => editor.open(item.id)}>{item.title}</button>
     <div className="rv-task-meta"><span>Missed {weekdayName(item.date)}, {shortDate(item.date)}</span><span>{shortLength(item.duration_minutes)}</span><SkillTags skills={item.skills} gains={item.skill_gains} /></div>
    </div>
    <button className="rv-btn sm" type="button" aria-haspopup="dialog" aria-label={`Reschedule ${item.title}`} onClick={() => { setPreview(null); context.reschedule?.(item); }}>Reschedule</button>
   </li>
  )}</ul>}
 </section>;
}
