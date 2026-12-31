"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBanner } from '@/components/ui/banner';
import { clashWith, earliestTaskStart, isDone, isOverdue, listOrder, clockText, nextFree, onDay, shortLength, timeRange, toMinutes, type WeekLock } from './roadmap-day';
import { busyLabel, type BusySpan } from '../calendar/busy-times';
import { SkillLine } from './skill-gains';
import { notesProblem } from './notes-editor';
import { RatingScale, UnsavedDialog, blankDraft, changesOf, draftOf, isDirty, newSessionOf, type SkillOption, type TaskDraft } from './task-form';
import { FeelScale } from './task-sections';
import type { TaskAnswer, TaskAskTurn, TaskCheckGrade, TaskCheckQuestions } from '@/lib/api/roadmap';
import type { BacklogPlan, FreeTimes, NewSession, PlanMilestone, PlanReview, PlannedRoadmap, Session, SessionChanges } from './types';

export type RoadmapActions = {
 setDone: (session: Session, done: boolean) => Promise<boolean>;
 saveSession: (id: string, changes: SessionChanges, allowOverlap: boolean) => Promise<boolean>;
 removeTask: (taskId: Session['task_id']) => Promise<boolean>;
 addSession: (session: NewSession, allowOverlap: boolean) => Promise<boolean>;
 move: (moves: { session_id: string; date: string; start_time: string }[]) => Promise<boolean>;
 skip: (id: string) => Promise<boolean>;
 replan: (session: Session, reasons: string[], note: string) => Promise<boolean>;
 freeTimes: (minutes: number, sessionId?: string, split?: boolean) => Promise<FreeTimes | null>;
 backlogPlan: (sessionIds?: string[]) => Promise<BacklogPlan | null>;
 recordOutcome: (milestone: PlanMilestone, demonstrated: boolean, note: string) => void;
 reachCheckpoint: (milestone: PlanMilestone, key: string, reached: boolean) => void;
 askTask: (session: Session, messages: TaskAskTurn[]) => Promise<TaskAnswer>;
 checkQuestions: (session: Session, avoid: string[]) => Promise<TaskCheckQuestions>;
 gradeCheck: (session: Session, answers: { question: string; answer: string }[]) => Promise<TaskCheckGrade>;
};
export type ViewName = 'day' | 'week' | 'month' | 'week-overview' | 'milestones' | 'progress' | 'backlog' | 'overview';
export type ViewContext = { onMoved?: (session: Session, message: string) => void; reschedule?: (session: Session) => void; busyDays?: Map<string, BusySpan[]>; plan: PlannedRoadmap; review: PlanReview; sessions: Session[]; today: string; nowMinute: number | null; version: number; catalog: SkillOption[]; frozen: boolean; paused?: string | null; addFrozen?: boolean; lockedWeek: WeekLock; actions: RoadmapActions; go: (view: ViewName, date?: string) => void; weekAction?: { title: string; blocked: boolean; reason: string | null; request: () => void } | null };

export function useNowMinute(timeZone: string) {
 const read = useCallback(() => {
  try { const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); return Number(parts.find(part => part.type === 'hour')?.value) * 60 + Number(parts.find(part => part.type === 'minute')?.value); }
  catch { return null; }
 }, [timeZone]);
 const [minute, setMinute] = useState<number | null>(read);
 useEffect(() => { setMinute(read()); const timer = setInterval(() => setMinute(read()), 60000); return () => clearInterval(timer); }, [read]);
 return minute;
}

type Editing = { id: string; draft: TaskDraft; base: TaskDraft; confirmDelete?: boolean };
type Adding = { draft: TaskDraft; base: TaskDraft };
export function newTaskDraft({ plan, sessions, today, nowMinute }: Pick<ViewContext, 'plan' | 'sessions' | 'today' | 'nowMinute'>, date: string, slot?: { time: string; minutes: number }) {
 const earliest = earliestTaskStart(date, today, nowMinute);
 if (slot && toMinutes(slot.time) >= earliest) return { ...blankDraft(date, slot.time), minutes: slot.minutes };
 return blankDraft(date, nextFree(plan.config, date, onDay(sessions, date), 30, earliest));
}

const chronological = (a: Session, b: Session) => a.date.localeCompare(b.date) || (a.start_time ?? '99:99').localeCompare(b.start_time ?? '99:99') || a.title.localeCompare(b.title);

export function useTaskEditor(context: ViewContext) {
 const { sessions, actions } = context;
 const [, show] = useBanner();
 const [editing, setEditing] = useState<Editing | null>(null);
 const [adding, setAdding] = useState<Adding | null>(null);
 const [pending, setPending] = useState<(() => void) | null>(null);
 const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
 const [ended, setEnded] = useState(false);
 const [full, setFull] = useState(false);
 const session = editing ? sessions.find(item => item.id === editing.id) : undefined;
 const dirty = !!editing && isDirty(editing.draft, editing.base);
 const ordered = useMemo(() => [...sessions].sort(chronological), [sessions]);
 const position = session ? ordered.findIndex(item => item.id === session.id) : ended ? ordered.length : -1;
 useEffect(() => { if (editing && !session) setEditing(null); }, [editing, session]);
 useEffect(() => { if (!editing && !adding && !ended) setFull(false); }, [editing, adding, ended]);
 const leave = (next: () => void) => {
  if (!dirty || !editing || !session) { next(); return; }
  const { draft } = editing;
  const clash = clashWith(onDay(sessions, draft.date).filter(item => item.id !== session.id), draft.time, draft.minutes);
  void save(!!clash, next);
 };
 const close = () => { setEditing(null); setProblem(''); setEnded(false); };
 const open = (id: string, confirmDelete = false) => {
  if (editing?.id === id) return;
  const target = sessions.find(item => item.id === id); if (!target) return;
  leave(() => { const base = draftOf(target); setAdding(null); setEnded(false); setProblem(''); setEditing({ id, draft: base, base, confirmDelete }); });
 };
 const startNew = (date: string, slot?: { time: string; minutes: number }) => leave(() => {
  const base = newTaskDraft(context, date, slot);
  setEditing(null); setEnded(false); setProblem(''); setAdding({ draft: base, base });
 });
 const step = (delta: 1 | -1) => {
  const target = position + delta;
  if (position < 0 || target < 0 || target > ordered.length) return;
  if (target === ordered.length) { leave(() => { setEditing(null); setProblem(''); setEnded(true); }); return; }
  open(ordered[target].id);
 };
 async function save(allowOverlap = false, then?: () => void) {
  if (!editing || !session || busy || notesProblem(editing.draft.notes)) return false;
  const changes = changesOf(editing.draft, editing.base, session);
  setBusy(true); setProblem('');
  const saved = Object.keys(changes).length ? await actions.saveSession(session.id, changes, allowOverlap) : true;
  setBusy(false);
  if (!saved) { setProblem('This wasn’t saved. Your changes are still here, so you can try again.'); return false; }
  if (Object.keys(changes).length) show('Task saved');
  if (then) { close(); then(); } else setEditing(current => current && { ...current, base: current.draft });
  return true;
 }
 async function add(allowOverlap: boolean) {
  if (!adding || busy || notesProblem(adding.draft.notes)) return;
  setBusy(true); setProblem('');
  const saved = await actions.addSession(newSessionOf(adding.draft), allowOverlap);
  setBusy(false);
  if (saved) { setAdding(null); show('Task added'); } else setProblem('This task wasn’t added. Your details are still here, so you can try again.');
 }
 const addingDirty = !!adding && isDirty(adding.draft, adding.base);
 const leaveNew = (next: () => void) => { if (addingDirty) setPending(() => next); else next(); };
 const dialog = pending && adding && <UnsavedDialog title="Discard this task?" text="You’ve started a new task. It hasn’t been added yet." canSave={false}
  discard={() => { const next = pending; setPending(null); setAdding(null); setProblem(''); next(); }} keep={() => setPending(null)} />;
 return { editing, session, adding, busy, problem, ended, full, setFull, position, total: ordered.length, step, open, close, leave, leaveNew, startNew, save, add, dialog,
  change: (patch: Partial<TaskDraft>) => setEditing(current => current && { ...current, draft: { ...current.draft, ...patch } }),
  changeNew: (patch: Partial<TaskDraft>) => setAdding(current => current && { ...current, draft: { ...current.draft, ...patch } }),
  cancelNew: () => { setAdding(null); setProblem(''); } };
}
export type TaskEditor = ReturnType<typeof useTaskEditor>;

const Tick = ({ size = 14 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>;
const Star = ({ size = 11 }: { size?: number }) => <svg className="rv-star" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.94 6.13 6.71.9-4.9 4.67 1.2 6.67L12 17.6l-5.95 3.27 1.2-6.67-4.9-4.67 6.71-.9L12 2.5z" fill="currentColor" /></svg>;
export { Tick, Star };

function RateCard({ session, actions, disabled, close }: { session: Session; actions: RoadmapActions; disabled: boolean; close: () => void }) {
 const [confidence, setConfidence] = useState(session.confidence ?? null);
 const [feel, setFeel] = useState(session.feel ?? null);
 const [busy, setBusy] = useState(false);
 const [failed, setFailed] = useState(false);
 async function save(changes: SessionChanges, both: boolean) {
  setBusy(true); setFailed(false);
  const saved = await actions.saveSession(session.id, changes, true);
  setBusy(false);
  if (!saved) setFailed(true);
  else if (both) close();
 }
 return <section className="rv-rate-card" aria-label={`Rate ${session.title}`} onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
  <RatingScale label="How confident are you that you could do this again on your own?" value={confidence} low="Not yet" high="Completely" disabled={disabled || busy}
   onChange={value => { setConfidence(value); void save({ confidence: value }, value !== null && feel !== null); }} />
  <FeelScale value={feel} disabled={disabled || busy} onChange={value => { setFeel(value); void save({ feel: value }, value !== null && confidence !== null); }} />
  {failed && <p role="alert" className="rv-clash">Your rating wasn’t saved. Try again.</p>}
 </section>;
}

export function TaskList({ items, context, editor, currentId = null, readOnly = false, day }: { day?: string; items: Session[]; context: ViewContext; editor: TaskEditor | null; currentId?: string | null; readOnly?: boolean }) {
 const { actions, frozen } = context;
 const [ticking, setTicking] = useState<Record<string, boolean>>({});
 const [rating, setRating] = useState<string | null>(null);
 const tick = (session: Session, done: boolean) => { setTicking(current => ({ ...current, [session.id]: done })); void actions.setDone(session, done).finally(() => setTicking(current => { const next = { ...current }; delete next[session.id]; return next; })); };
 const shown = items.map(item => item.id in ticking ? { ...item, status: ticking[item.id] ? 'completed' as const : 'scheduled' as const } : item).sort(listOrder);
 const rows = [
  ...shown.map(session => ({ start: session.start_time ? toMinutes(session.start_time) : 1440, session })),
  ...(day ? context.busyDays?.get(day) ?? [] : []).map(span => ({ start: span.start, span })),
 ];
 if (day) rows.sort((a, b) => a.start - b.start);
 return <ul className={day ? 'rv-list study-list' : 'rv-list'}>
  {rows.map(row => {
   if ('span' in row) return <li key={`busy-${row.start}`} className="rv-task study-blocked">{busyLabel(row.span)} · Calendar</li>;
   const { session } = row;
   const done = isDone(session); const now = session.id === currentId && !done; const overdue = !done && !now && isOverdue(session, context.today, context.nowMinute);
   return <li key={session.id} id={`row-${session.id}`} className={`rv-task${done ? ' done' : ''}${now ? ' now' : ''}${overdue ? ' overdue' : ''}${editor ? ' open' : ''}`} onClick={editor ? () => editor.open(session.id) : undefined}>
    {day && <span className="study-time">{session.start_time ? clockText(session.start_time) : 'Anytime'}</span>}
    {readOnly ? <span className="rv-ck static" aria-hidden="true" /> : <button type="button" className="rv-ck" aria-pressed={done} aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${session.title}`} disabled={frozen} onClick={event => { event.stopPropagation(); tick(session, !done); }}>{done && <Tick />}</button>}
    <div className="rv-task-body">
     {editor ? <button type="button" className="rv-ttl" aria-haspopup="dialog" onClick={event => { event.stopPropagation(); editor.open(session.id); }}>{session.title}</button> : <div className="rv-ttl">{session.title}</div>}
     <div className="rv-task-meta"><span className="rv-task-time">{timeRange(session)}</span><span className="rv-tag">{shortLength(session.duration_minutes)}</span>
      {day && overdue && <span className="rv-overdue">Overdue</span>}
      {session.checkpoint_key && <span className="rv-tag rv-cp-tag"><Star size={12} />Checkpoint</span>}
      {session.label && <span className="rv-tag">{session.label}</span>}
      {session.kind === 'diagnostic' && <span className="rv-tag quiet">Diagnostic</span>}
      {session.moved_from_backlog && <span className="rv-tag quiet am">Moved from backlog</span>}
      {session.origin === 'user' && !session.moved_from_backlog && <span className="rv-tag quiet">Your task</span>}
     </div>
     <SkillLine skills={session.skills} gains={session.skill_gains} />
     {rating === session.id && done && !readOnly && <RateCard session={session} actions={actions} disabled={frozen} close={() => setRating(null)} />}
    </div>
    {done && !readOnly && (session.confidence != null
     ? <button type="button" className="rv-rated" aria-expanded={rating === session.id} aria-label={`Rated: ${session.title}. Change rating`} onClick={event => { event.stopPropagation(); setRating(rating === session.id ? null : session.id); }}><Tick size={16} /></button>
     : <button type="button" className="rv-rate-btn" aria-expanded={rating === session.id} disabled={frozen} onClick={event => { event.stopPropagation(); setRating(rating === session.id ? null : session.id); }}>Rate this task</button>)}
    {day && !done && context.reschedule && <button type="button" className="rv-link" aria-label={`Move ${session.title}`} disabled={frozen} onClick={event => { event.stopPropagation(); context.reschedule?.(session); }}>Move</button>}
    {now && <span className="rv-now">Now</span>}
    {!day && overdue && <span className="rv-overdue">Overdue</span>}
   </li>;
  })}
 </ul>;
}
