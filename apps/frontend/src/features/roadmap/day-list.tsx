"use client";
import { useCallback, useEffect, useState } from 'react';
import { clashWith, earliestTaskStart, isDone, isOverdue, listOrder, nextFree, onDay, shortLength, timeRange, toMinutes, type WeekLock } from './roadmap-day';
import { SkillLine } from './skill-gains';
import { UnsavedDialog, blankDraft, changesOf, draftOf, isDirty, newSessionOf, type SkillOption, type TaskDraft } from './task-form';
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
 freeTimes: (minutes: number, sessionId?: string) => Promise<FreeTimes | null>;
 backlogPlan: (sessionIds?: string[]) => Promise<BacklogPlan | null>;
 recordOutcome: (milestone: PlanMilestone, demonstrated: boolean, note: string) => void;
 reachCheckpoint: (milestone: PlanMilestone, key: string, reached: boolean) => void;
 askTask: (session: Session, messages: TaskAskTurn[]) => Promise<TaskAnswer>;
 checkQuestions: (session: Session, avoid: string[]) => Promise<TaskCheckQuestions>;
 gradeCheck: (session: Session, answers: { question: string; answer: string }[]) => Promise<TaskCheckGrade>;
};
export type ViewName = 'day' | 'week' | 'month' | 'week-overview' | 'milestones' | 'progress' | 'backlog' | 'overview';
export type ViewContext = { plan: PlannedRoadmap; review: PlanReview; sessions: Session[]; today: string; nowMinute: number | null; version: number; catalog: SkillOption[]; frozen: boolean; paused?: string | null; addFrozen?: boolean; lockedWeek: WeekLock; actions: RoadmapActions; go: (view: ViewName, date?: string) => void };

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

export function useTaskEditor(context: ViewContext) {
 const { sessions, actions } = context;
 const [editing, setEditing] = useState<Editing | null>(null);
 const [adding, setAdding] = useState<Adding | null>(null);
 const [pending, setPending] = useState<(() => void) | null>(null);
 const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
 const session = editing ? sessions.find(item => item.id === editing.id) : undefined;
 const dirty = !!editing && isDirty(editing.draft, editing.base);
 useEffect(() => { if (editing && !session) setEditing(null); }, [editing, session]);
 const leave = (next: () => void) => {
  if (!dirty || !editing || !session) { next(); return; }
  const { draft } = editing;
  if (draft.time && toMinutes(draft.time) + draft.minutes > 1440) return;
  const clash = clashWith(onDay(sessions, draft.date).filter(item => item.id !== session.id), draft.time, draft.minutes);
  void save(!!clash, next);
 };
 const close = () => { setEditing(null); setProblem(''); };
 const open = (id: string, confirmDelete = false) => {
  if (editing?.id === id) return;
  const target = sessions.find(item => item.id === id); if (!target) return;
  leave(() => { const base = draftOf(target); setAdding(null); setProblem(''); setEditing({ id, draft: base, base, confirmDelete }); });
 };
 const startNew = (date: string, slot?: { time: string; minutes: number }) => leave(() => {
  const base = newTaskDraft(context, date, slot);
  setEditing(null); setProblem(''); setAdding({ draft: base, base });
 });
 async function save(allowOverlap = false, then?: () => void) {
  if (!editing || !session || busy) return false;
  const changes = changesOf(editing.draft, editing.base, session);
  setBusy(true); setProblem('');
  const saved = Object.keys(changes).length ? await actions.saveSession(session.id, changes, allowOverlap) : true;
  setBusy(false);
  if (!saved) { setProblem('This wasn’t saved. Your changes are still here, so you can try again.'); return false; }
  if (then) { close(); then(); } else setEditing(current => current && { ...current, base: current.draft });
  return true;
 }
 async function add(allowOverlap: boolean) {
  if (!adding || busy) return;
  setBusy(true); setProblem('');
  const saved = await actions.addSession(newSessionOf(adding.draft), allowOverlap);
  setBusy(false);
  if (saved) setAdding(null); else setProblem('This task wasn’t added. Your details are still here, so you can try again.');
 }
 const addingDirty = !!adding && isDirty(adding.draft, adding.base);
 const leaveNew = (next: () => void) => { if (addingDirty) setPending(() => next); else next(); };
 const dialog = pending && adding && <UnsavedDialog title="Discard this task?" text="You’ve started a new task. It hasn’t been added yet." canSave={false}
  discard={() => { const next = pending; setPending(null); setAdding(null); setProblem(''); next(); }} keep={() => setPending(null)} />;
 return { editing, session, adding, busy, problem, open, close, leave, leaveNew, startNew, save, add, dialog,
  change: (patch: Partial<TaskDraft>) => setEditing(current => current && { ...current, draft: { ...current.draft, ...patch } }),
  changeNew: (patch: Partial<TaskDraft>) => setAdding(current => current && { ...current, draft: { ...current.draft, ...patch } }),
  cancelNew: () => { setAdding(null); setProblem(''); } };
}
export type TaskEditor = ReturnType<typeof useTaskEditor>;

const Tick = ({ size = 14 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>;
const Star = ({ size = 11 }: { size?: number }) => <svg className="rv-star" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.94 6.13 6.71.9-4.9 4.67 1.2 6.67L12 17.6l-5.95 3.27 1.2-6.67-4.9-4.67 6.71-.9L12 2.5z" fill="currentColor" /></svg>;
export { Tick, Star };

export function TaskList({ items, context, editor, currentId = null, readOnly = false }: { items: Session[]; context: ViewContext; editor: TaskEditor | null; currentId?: string | null; readOnly?: boolean }) {
 const { actions, frozen } = context;
 const [ticking, setTicking] = useState<Record<string, boolean>>({});
 const tick = (session: Session, done: boolean) => { setTicking(current => ({ ...current, [session.id]: done })); void actions.setDone(session, done).finally(() => setTicking(current => { const next = { ...current }; delete next[session.id]; return next; })); };
 const shown = items.map(item => item.id in ticking ? { ...item, status: ticking[item.id] ? 'completed' as const : 'scheduled' as const } : item).sort(listOrder);
 return <ul className="rv-list">
  {shown.map(session => {
   const done = isDone(session); const now = session.id === currentId && !done; const overdue = !done && !now && isOverdue(session, context.today, context.nowMinute);
   return <li key={session.id} id={`row-${session.id}`} className={`rv-task${done ? ' done' : ''}${now ? ' now' : ''}${overdue ? ' overdue' : ''}${editor ? ' open' : ''}`} onClick={editor ? () => editor.open(session.id) : undefined}>
    {readOnly ? <span className="rv-ck static" aria-hidden="true" /> : <button type="button" className="rv-ck" aria-pressed={done} aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${session.title}`} disabled={frozen} onClick={event => { event.stopPropagation(); tick(session, !done); }}>{done && <Tick />}</button>}
    <div className="rv-task-body">
     {editor ? <button type="button" className="rv-ttl" aria-haspopup="dialog" onClick={event => { event.stopPropagation(); editor.open(session.id); }}>{session.title}</button> : <div className="rv-ttl">{session.title}</div>}
     <div className="rv-task-meta"><span className="rv-task-time">{timeRange(session)}</span><span className="rv-tag">{shortLength(session.duration_minutes)}</span>
      {session.checkpoint_key && <span className="rv-tag rv-cp-tag"><Star size={12} />Checkpoint</span>}
      {session.label && <span className="rv-tag">{session.label}</span>}
      {session.kind === 'diagnostic' && <span className="rv-tag quiet">Diagnostic</span>}
      {session.moved_from_backlog && <span className="rv-tag quiet am">Moved from backlog</span>}
      {session.origin === 'user' && !session.moved_from_backlog && <span className="rv-tag quiet">Your task</span>}
     </div>
     <SkillLine skills={session.skills} gains={session.skill_gains} />
    </div>
    {now && <span className="rv-now">Now</span>}
    {overdue && <span className="rv-overdue">Overdue</span>}
   </li>;
  })}
 </ul>;
}
