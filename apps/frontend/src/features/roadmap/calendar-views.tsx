"use client";
import { useEffect, useRef, useState } from 'react';
import { Backlog, ReschedulePanel } from './backlog';
import { DayTimeline, NewTaskForm, TaskList, Tick, type TaskEditor, type ViewContext } from './day-list';
import { addDays, addMonths, dayOfMonth, fullDate, monthKey, monthName, monthTitle, monthWeeks, shortDate, weekColumns, weekDates, weekStart, weekdayName } from './roadmap-calendar';
import { blockedOutDay, currentMilestone, isDone, listOrder, milestoneProgress, minutesOf, nextCheckpoint, onDay, orderedMilestones, shortLength, studyBlocks, timeRange, toMinutes, weekSummary } from './roadmap-day';
import { TaskGains } from './skill-gains';
import { TaskGuide } from './task-form';
import { originText, levelRange, taskOrigin } from './closing-plans';
import { BriefGroups, WeekBrief } from './week-brief';
import type { Session, WeeklyObjective } from './types';

const Chevron = ({ back = false }: { back?: boolean }) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={back ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></svg>;
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
const dayTitle = (day: string) => `${weekdayName(day)}, ${shortDate(day)}`;
export const weekRange = (day: string, startDay = 0) => { const first = weekStart(day, startDay), last = addDays(first, 6); return monthKey(first) === monthKey(last) ? `${dayOfMonth(first)}–${dayOfMonth(last)} ${monthName(last)}` : `${shortDate(first)} – ${shortDate(last)}`; };
export function planBounds({ plan, sessions, today }: ViewContext) {
 const edges = [plan.config.start_date, plan.config.target_date, today, ...sessions.map(item => item.date), ...plan.milestones.flatMap(item => [item.projected_start, item.projected_end])].filter((value): value is string => !!value).sort();
 return { first: edges[0], last: edges[edges.length - 1] };
}
export function upNext({ sessions, today, nowMinute }: ViewContext) {
 return [...sessions].sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b)).find(item => !isDone(item) && !!item.start_time && (item.date > today || (item.date === today && toMinutes(item.start_time) + item.duration_minutes > (nowMinute ?? 0))))?.id ?? null;
}

const hoursValue = (minutes: number) => Math.round(minutes / 6) / 10;
export const hoursLeft = (minutes: number) => { if (minutes > 0 && minutes < 60) return count(minutes, 'minute'); const value = hoursValue(minutes); return `${value} ${value === 1 ? 'hour' : 'hours'}`; };
export const budgetLength = (minutes: number) => minutes < 60 ? `${minutes}-minute` : `${hoursValue(minutes)}-hour`;
const Plus = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;

function WeekGoal({ context, objective }: { context: ViewContext; objective: string | null }) {
 const { sessions, today, plan } = context;
 const week = weekSummary(sessions, today, today, plan.config.weekly_minutes || 0, plan.config.week_start_day);
 const title = objective || currentMilestone(plan).current?.title || 'No objective set for this week';
 const percent = week.total ? Math.round(week.done / week.total * 100) : 0;
 return <section className="rv-card rv-glance" aria-labelledby="goal-h">
  <h2 id="goal-h" className="rv-kicker">This week’s goal</h2>
  <p className="rv-glance-title">{title}</p>
  <dl className="rv-trio"><div><dt>Tasks</dt><dd>{week.total}</dd></div><div><dt>Hours</dt><dd>{hoursValue(week.planned)}</dd></div><div><dt>Done</dt><dd>{week.done}</dd></div></dl>
  <div className="rv-bar thin" role="progressbar" aria-label="Tasks done this week" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
 </section>;
}

function NextCheckpoint({ context }: { context: ViewContext }) {
 const { plan, go } = context;
 const next = nextCheckpoint(plan); const { current } = currentMilestone(plan);
 const milestone = next?.milestone ?? current;
 if (!milestone) return null;
 return <section className="rv-card rv-glance" aria-labelledby="cp-h">
  <h2 id="cp-h" className="rv-kicker">Next checkpoint</h2>
  <p className="rv-glance-title">{next ? next.checkpoint.title : milestone.title}</p>
  <p className="rv-note">{next ? `By ${fullDate(next.checkpoint.date)}` : `No checkpoints left. This milestone is projected to finish ${fullDate(milestone.projected_end)}.`}</p>
  <button type="button" className="rv-link go" onClick={() => go('milestones')}>All milestones</button>
 </section>;
}

function RoomThisWeek({ context, onFill }: { context: ViewContext; onFill: () => void }) {
 const { sessions, today, plan } = context;
 const goal = plan.config.weekly_minutes || 0;
 const week = weekSummary(sessions, today, today, goal, plan.config.week_start_day);
 return <section className="rv-card rv-glance" aria-labelledby="room-h">
  <h2 id="room-h" className="rv-kicker">Room this week</h2>
  {goal ? <p className="rv-glance-text"><strong>{hoursLeft(week.gap)}</strong> left of your {budgetLength(goal)} budget</p>
   : <p className="rv-note">Set a weekly study budget in Plan settings to see how much room is left.</p>}
  {sessions.some(item => item.missed) && week.gap > 0 && <button className="rv-btn sm" type="button" onClick={onFill}>Fill the gap with backlog</button>}
 </section>;
}

function WeekStrip({ context, day, editor }: { context: ViewContext; day: string; editor: TaskEditor }) {
 const { sessions, today, plan, go } = context;
 const startDay = plan.config.week_start_day;
 const dates = weekDates(day, startDay);
 const { first, last } = planBounds(context);
 const circumference = 2 * Math.PI * 26;
 const pick = (date: string) => editor.leave(() => { editor.cancelNew(); go('day', date); });
 const back = addDays(day, -7), ahead = addDays(day, 7);
 return <div className="rv-strip-wrap">
  <div className="rv-strip-head">
   <span>{weekRange(day, startDay)}</span>
   <div className="rv-nav">
    <button className="rv-ico" type="button" aria-label="Previous week" disabled={addDays(dates[0], -1) < first} onClick={() => pick(back < first ? first : back)}><Chevron back /></button>
    <button className="rv-ico" type="button" aria-label="Next week" disabled={addDays(dates[6], 1) > last} onClick={() => pick(ahead > last ? last : ahead)}><Chevron /></button>
   </div>
  </div>
  <div className="rv-strip" role="group" aria-label="Days this week">
   {dates.map(date => { const items = onDay(sessions, date); const done = items.filter(isDone).length;
    return <button key={date} type="button" className={`rv-strip-day${date === today ? ' today' : ''}`} aria-pressed={date === day}
     aria-label={`${weekdayName(date)} ${shortDate(date)}${date === today ? ', today' : ''}: ${done} of ${count(items.length, 'task')} done. Show this day’s to-do list.`} onClick={() => pick(date)}>
     <span className="rv-strip-name">{weekdayName(date)}</span>
     <span className="rv-strip-ring"><svg viewBox="0 0 64 64" aria-hidden="true">
      {date === today && <circle cx="32" cy="32" r="30.5" fill="none" stroke="var(--mint)" strokeWidth="3" />}
      <circle cx="32" cy="32" r="26" fill="none" stroke="var(--rv-grey)" strokeWidth="5" />
      <circle cx="32" cy="32" r="26" fill="none" stroke="var(--mint)" strokeWidth="5" strokeLinecap={done ? 'round' : 'butt'} strokeDasharray={`${(items.length ? done / items.length * circumference : 0).toFixed(1)} ${circumference.toFixed(1)}`} transform="rotate(-90 32 32)" />
     </svg><span>{dayOfMonth(date)}</span></span>
    </button>; })}
  </div>
  <p className="rv-note rv-strip-note">A full ring means every task that day is done. Today has a green outline. Choose a day to see its to-do list, including past days.</p>
 </div>;
}

export function TodayView({ context, day, editor, objective = null }: { context: ViewContext; day: string; editor: TaskEditor; objective?: string | null }) {
 const { sessions, today, frozen, go } = context;
 const [fill, setFill] = useState(0);
 const items = onDay(sessions, day); const done = items.filter(isDone);
 const isToday = day === today;
 const next = upNext(context);
 return <div className="rv-cols">
  <section className="rv-card wide rv-main rv-today" aria-labelledby="day-title">
   <div className="rv-row-between rv-today-head">
    <h2 id="day-title" className="rv-title">{isToday ? 'Today' : dayTitle(day)}</h2>
    {items.length > 0 && <p className="rv-note rv-count">{done.length}/{items.length} done</p>}
   </div>
   <p className="rv-note rv-lead">Ticking a task adds its points to your skill levels. Unticking takes them away.</p>
   <WeekStrip context={context} day={day} editor={editor} />
   {day < today && <p className="rv-note">This day has passed. You can still tick or untick tasks; anything left unticked goes to your backlog.</p>}
   {isToday && <Backlog context={context} autoOpen={fill} />}
   <TaskList day={day} items={items} context={context} editor={editor} nextId={next} canAdd={false} />
   {!items.length && <p className="rv-empty">{day < today ? `Nothing was planned for ${fullDate(day)}.` : `Nothing planned for ${isToday ? 'today' : 'this day'} yet.`}</p>}
   <DayTimeline day={day} items={items} context={context} editor={editor} />
   <section className="rv-ahead" aria-labelledby="ahead-h">
    <h3 id="ahead-h">Next 2 days</h3>
    {[1, 2].map(offset => { const date = addDays(day, offset); const list = onDay(sessions, date); return <div key={date} className="rv-ahead-day">
     <h4>{date === addDays(today, 1) ? 'Tomorrow' : weekdayName(date)}, {shortDate(date)}</h4>
     {list.length ? <TaskList day={date} items={list} context={context} editor={editor} nextId={next} canAdd={false} /> : <p className="rv-note">Nothing planned</p>}
    </div>; })}
   </section>
   {day >= today && (editor.adding?.date === day ? <div className="rv-add-form"><NewTaskForm day={day} context={context} editor={editor} /></div>
    : <button type="button" className="rv-btn rv-add" disabled={frozen} onClick={() => editor.startNew(day)}><Plus />Add a task</button>)}
  </section>
  <aside className="rv-rail" aria-label="This week at a glance">
   <WeekGoal context={context} objective={objective} />
   <NextCheckpoint context={context} />
   <RoomThisWeek context={context} onFill={() => { if (!isToday) go('day', today); setFill(value => value + 1); }} />
  </aside>
 </div>;
}

function TaskDetails({ session, context, onClose }: { session: Session; context: ViewContext; onClose: () => void }) {
 const { plan, today, go, actions, frozen } = context;
 const [moving, setMoving] = useState(false); const [message, setMessage] = useState('');
 const milestones = orderedMilestones(plan);
 const index = milestones.findIndex(entry => entry.key === session.milestone_key);
 const origin = taskOrigin(plan, session.task_id);
 const [label, tone] = isDone(session) ? ['Done', 'sk'] : session.missed ? ['Missed', 'am'] : [session.date === today ? 'Today' : 'Scheduled', 'dk'];
 return <section className="rv-card rv-detail" aria-labelledby="td-h">
  <div className="rv-row-between"><span className={`rv-tag ${tone}`} style={{ fontWeight: 600 }}>{label}</span><button className="rv-ico" type="button" aria-label="Close task details" onClick={onClose}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button></div>
  <h2 id="td-h" style={{ marginTop: 10, fontSize: 19, lineHeight: 1.35 }}>{session.title}</h2>
  <dl className="rv-dl-list"><dt>When</dt><dd>{dayTitle(session.date)}, {session.start_time ? timeRange(session) : 'any time'}</dd><dt>Length</dt><dd>{shortLength(session.duration_minutes)}</dd>{origin && <><dt>From</dt><dd>{originText(origin)}<span className="rv-from-levels">{levelRange(origin.plan)}</span></dd></>}{session.label && <><dt>For</dt><dd>{session.label}</dd></>}<dt>Skills</dt><dd>{session.skills.length ? session.skills.map(skill => skill.name).join(', ') : 'No specific skill'}</dd><dt>Milestone</dt><dd>{index < 0 ? 'None' : `${index + 1} · ${milestones[index].title}`}</dd></dl>
  <h3 style={{ margin: '18px 0 4px', fontSize: 14, fontWeight: 600 }}>Done when</h3>
  <p className="rv-note" style={{ fontSize: 14, color: 'var(--ink)' }}>{session.completion_criterion}</p>
  <div className="rv-guide"><TaskGains gains={session.skill_gains} /><TaskGuide description={session.description} materials={session.materials} /></div>
  {session.missed && <p className="rv-rs-rest" style={{ marginTop: 16, fontSize: 14 }}>You didn’t tick this off. It’s waiting in your backlog.</p>}
  <div className="rv-chips" style={{ marginTop: 18 }}>
   {!isDone(session) && <button className="rv-btn sm pri" type="button" disabled={frozen} onClick={() => void actions.setDone(session, true)}>Mark done</button>}
   {!isDone(session) && <button className="rv-btn sm" type="button" aria-expanded={moving} onClick={() => setMoving(value => !value)}>Move to another day</button>}
   <button className="rv-btn sm" type="button" onClick={() => go('day', session.date)}>Open {weekdayName(session.date)} {dayOfMonth(session.date)} in Today</button>
  </div>
  {moving && <div style={{ marginTop: 14 }}><ReschedulePanel session={session} context={context} onClose={() => setMoving(false)} onMoved={text => { setMoving(false); setMessage(text); }} /></div>}
  {message && <p className="rv-status" role="status">{message}</p>}
 </section>;
}

const tileState = (session: Session) => isDone(session) ? 'done' : session.missed ? 'missed' : '';

export function WeekView({ context, day, editor, brief, planWeek }: { context: ViewContext; day: string; editor: TaskEditor; brief?: WeeklyObjective; planWeek?: { label: string; run: () => void } | null }) {
 const { sessions, today, plan, frozen, go } = context;
 const [selected, setSelected] = useState<string | null>(null);
 const details = useRef<HTMLDivElement>(null);
 const dates = weekDates(day, plan.config.week_start_day);
 const items = sessions.filter(item => dates.includes(item.date));
 const { first, last } = planBounds(context);
 const session = items.find(item => item.id === selected);
 useEffect(() => { if (selected) details.current?.scrollIntoView?.({ block: 'nearest', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [selected]);
 const move = (to: string) => editor.leave(() => { setSelected(null); go('week', to); });
 const add = (date: string) => editor.leave(() => { go('day', date); editor.startNew(date); });
 return <><section className="rv-week" aria-labelledby="wk-title">
  <div className="rv-week-head">
   <div className="rv-nav">
    <h2 id="wk-title" className="rv-week-title">Week of {fullDate(dates[0])}</h2>
    <button className="rv-ico" type="button" aria-label="Previous week" disabled={addDays(dates[0], -1) < first} onClick={() => move(addDays(dates[0], -7))}><Chevron back /></button>
    <button className="rv-ico" type="button" aria-label="Next week" disabled={addDays(dates[0], 7) > last} onClick={() => move(addDays(dates[0], 7))}><Chevron /></button>
   </div>
   <p className="rv-note">Choose a task to see its details.</p>
  </div>
  <div className="rv-week-scroll"><div className="rv-week-grid">
   {dates.map(date => { const list = onDay(items, date).sort(listOrder);
    const blocked = blockedOutDay(plan.config, date) || !studyBlocks(plan.config, date).length;
    return <div key={date} className={`rv-wcol${date === today ? ' today' : ''}`} role="group" aria-label={`${weekdayName(date)} ${shortDate(date)}${date === today ? ', today' : ''}`}>
     <h3>{weekdayName(date)} {dayOfMonth(date)}</h3>
     {list.map(item => { const state = tileState(item);
      return <button key={item.id} type="button" className={`rv-wtile${state ? ` ${state}` : ''}`} aria-pressed={selected === item.id}
       aria-label={`${item.title}, ${item.start_time ? timeRange(item) : 'any time'}, ${shortLength(item.duration_minutes)}${state ? `, ${state}` : ''}`} onClick={() => setSelected(selected === item.id ? null : item.id)}>
       <span className="rv-wtile-title">{state === 'done' && <Tick size={12} />}{item.title}</span>
       <span className="rv-wtile-len">{shortLength(item.duration_minutes)}</span>
      </button>; })}
     {!list.length && <p className="rv-wcol-empty">{blocked ? 'Blocked out' : 'No sessions'}</p>}
     {date >= today && <button type="button" className="rv-wadd" disabled={frozen} aria-label={`Add a task to ${date === today ? 'today' : `${weekdayName(date)} ${shortDate(date)}`}`} onClick={() => add(date)}>+ Add</button>}
    </div>; })}
  </div></div>
  {!items.length && (brief && dates[6] >= today ? <WeekBrief week={brief} planWeek={planWeek} frozen={frozen} /> : <p className="rv-empty">{dates[6] < today ? 'No sessions were planned for this week.' : 'Sessions for this week aren’t planned yet. Plan the next week from your milestone outline.'}</p>)}
  <div ref={details}>{session && <TaskDetails key={session.id} session={session} context={context} onClose={() => setSelected(null)} />}</div>
 </section>
 {items.length > 0 && <BriefGroups plan={plan} week={brief} sessions={items} />}
 </>;
}

const Flag = ({ size = 11 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 22V3h11l-2 4 2 4H5" fill="currentColor" /></svg>;
const chipLabel = (session: Session) => `Details: ${isDone(session) ? 'Done · ' : session.missed ? 'Missed · ' : ''}${session.title}${session.start_time ? `, ${session.start_time}` : ''}`;

export function MonthView({ context, day }: { context: ViewContext; day: string }) {
 const { sessions, today, plan, go } = context;
 const [selected, setSelected] = useState<string | null>(null);
 const { first, last } = planBounds(context);
 const milestones = orderedMilestones(plan);
 const checkpoints = milestones.flatMap(milestone => (milestone.checkpoints || []).map(checkpoint => ({ ...checkpoint, milestone })));
 const lastDated = sessions.map(item => item.date).sort().pop() ?? today;
 const inMonth = sessions.filter(item => monthKey(item.date) === monthKey(day));
 const due = inMonth.filter(item => item.date <= today);
 const monthCheckpoints = checkpoints.filter(item => monthKey(item.date) === monthKey(day));
 const session = sessions.find(item => item.id === selected);
 return <div className="rv-cols">
  <section className="rv-card rv-main" style={{ flexBasis: 640 }} aria-labelledby="m-title">
   <div className="rv-row-between" style={{ marginBottom: 14 }}>
    <div className="rv-nav">
     <button className="rv-ico" type="button" aria-label="Previous month" disabled={monthKey(addMonths(day, -1)) < monthKey(first)} onClick={() => go('month', addMonths(day, -1))}><Chevron back /></button>
     <h2 id="m-title" className="rv-title">{monthTitle(day)}</h2>
     <button className="rv-ico" type="button" aria-label="Next month" disabled={monthKey(addMonths(day, 1)) > monthKey(last)} onClick={() => go('month', addMonths(day, 1))}><Chevron /></button>
    </div>
    <p className="rv-legend" style={{ margin: 0 }}><span><i className="rv-chip-dot" />Missed</span><span><i className="rv-chip key proj" />Study time, sessions not planned yet</span><span><Flag size={12} />Checkpoint</span></p>
   </div>
   <div className="rv-month-scroll"><div className="rv-month">
    <div className="rv-month-head" aria-hidden="true">{weekDates('2030-01-09', plan.config.week_start_day).map(date => <span key={date}>{weekdayName(date)}</span>)}</div>
    {monthWeeks(day, plan.config.week_start_day).map(monday => {
     const bars = milestones.flatMap((milestone, index) => { const columns = weekColumns(monday, milestone.projected_start, milestone.projected_end); return columns ? [{ milestone, index, ...columns }] : []; });
     return <div className="rv-month-week" key={monday}>
      {bars.length > 0 && <div className="rv-month-bars">{bars.map(({ milestone, index, from, to, startsHere }) => <button key={milestone.id} type="button" className={`rv-mbar${startsHere ? '' : ' cont'}${milestone.outcome.demonstrated ? ' reached' : ''}`} style={{ gridColumn: `${from} / ${to + 1}` }} onClick={() => go('milestones')}>{index + 1} · {milestone.title}{milestone.outcome.demonstrated ? ' ✓' : startsHere ? '' : ' (continues)'}</button>)}</div>}
      <div className="rv-month-days">{weekDates(monday, plan.config.week_start_day).map(date => {
       const items = onDay(sessions, date).sort(listOrder); const done = items.filter(isDone);
       const flag = checkpoints.find(item => item.date === date);
       const study = studyBlocks(plan.config, date).reduce((total, [start, end]) => total + end - start, 0);
       const projected = !items.length && date > lastDated && date > today && study > 0 && !!plan.config.target_date && date <= plan.config.target_date;
       return <div key={date} className={`rv-cell${monthKey(date) !== monthKey(day) ? ' outside' : ''}${date === today ? ' today' : ''}`}>
        <button type="button" className="rv-daylink" aria-label={`Open ${fullDate(date)} in Today`} onClick={() => go('day', date)} />
        <div className="rv-cell-top"><span className="rv-cell-num">{dayOfMonth(date)}</span>{items.length > 0 && <span className="rv-cell-hours">{done.length && done.length < items.length ? `${shortLength(minutesOf(done))} / ` : ''}{shortLength(minutesOf(items))}</span>}</div>
        {flag && <span className="rv-flag"><Flag />{flag.title}</span>}
        {items.slice(0, 2).map(item => <button key={item.id} type="button" className={`rv-chip${item.missed && !isDone(item) ? ' miss' : ''}`} title={item.title} aria-pressed={selected === item.id} aria-label={chipLabel(item)} onClick={() => setSelected(item.id)}>{isDone(item) ? `✓ ${item.title}` : item.title}</button>)}
        {items.length > 2 && <span className="rv-more">+{items.length - 2} more</span>}
        {projected && <span className="rv-chip proj">{shortLength(study)} study time</span>}
       </div>; })}</div>
     </div>; })}
   </div></div>
   <p className="rv-note" style={{ marginTop: 12 }}>Choose a day to open it in Today, or a task to see its details. Pip dates sessions one week ahead, so later weeks show your study time until they’re planned.</p>
  </section>
  <aside className="rv-rail" style={{ maxWidth: 360 }} aria-label={`Details and ${monthName(day)} summary`}>
   {session && <TaskDetails key={session.id} session={session} context={context} onClose={() => setSelected(null)} />}
   <section className="rv-card" aria-labelledby="ms-h">
    <h2 id="ms-h" className="rv-lab">{monthName(day)} {monthKey(day) <= monthKey(today) ? 'so far' : 'ahead'}</h2>
    <dl className="rv-stats">
     <div><dt>Hours logged</dt><dd>{shortLength(minutesOf(inMonth.filter(isDone)))}</dd></div>
     <div><dt>Tasks done</dt><dd>{inMonth.filter(isDone).length}<span> / {due.length} due</span></dd></div>
     <div><dt>Missed</dt><dd>{inMonth.filter(item => item.missed).length}</dd></div>
     <div><dt>Checkpoints</dt><dd>{monthCheckpoints.filter(item => item.reached_at).length}<span> / {monthCheckpoints.length}</span></dd></div>
    </dl>
   </section>
   <section className="rv-card" aria-labelledby="mm-h">
    <h2 id="mm-h" className="rv-lab">Milestones this month</h2>
    <ul className="rv-plain">{milestones.map((milestone, index) => ({ milestone, index })).filter(({ milestone }) => monthKey(milestone.projected_start) <= monthKey(day) && monthKey(milestone.projected_end) >= monthKey(day)).map(({ milestone, index }) => { const progress = milestoneProgress(milestone, sessions, today);
     return <li key={milestone.id}><div className="rv-row-between" style={{ flexWrap: 'nowrap', alignItems: 'baseline' }}><strong style={{ fontWeight: 600 }}>{index + 1} · {milestone.title}</strong>{milestone.outcome.demonstrated ? <span className="rv-tag sk">Reached</span> : <span className="rv-note" style={{ fontSize: 12 }}>{progress.percent}%</span>}</div>
      <div className="rv-bar thin ink" style={{ marginTop: 8 }}><i style={{ width: `${progress.percent}%`, background: milestone.outcome.demonstrated ? 'var(--mint)' : undefined }} /></div>
      {!milestone.outcome.demonstrated && <p className="rv-note" style={{ marginTop: 6, fontSize: 12 }}>Projected to finish {fullDate(milestone.projected_end)}</p>}</li>; })}</ul>
    <button type="button" className="rv-link" style={{ marginTop: 10 }} onClick={() => go('milestones')}>Open milestones</button>
   </section>
  </aside>
 </div>;
}
export { Tick };
