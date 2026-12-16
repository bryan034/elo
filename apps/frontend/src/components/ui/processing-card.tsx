'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PipWorking } from './pip-chat';

export type ProgressTaskStatus = 'pending' | 'running' | 'done' | 'failed';
export type ProgressTask = { id: string; label: string; status: ProgressTaskStatus; detail?: string | null; started_at?: string | null; finished_at?: string | null; subtasks?: ProgressTask[] };

const statusText: Record<ProgressTaskStatus, string> = { pending: 'not started', running: 'in progress', done: 'done', failed: 'failed' };

export function hasFailedTask(tasks: ProgressTask[]): boolean {
 return tasks.some(task => task.status === 'failed' || hasFailedTask(task.subtasks ?? []));
}

export function failedTaskCount(tasks: ProgressTask[]): number {
 return tasks.reduce((sum, task) => sum + (task.subtasks?.length ? failedTaskCount(task.subtasks) : task.status === 'failed' ? 1 : 0), 0);
}

export function currentTask(tasks: ProgressTask[]) {
 const index = tasks.findIndex(task => task.status !== 'done');
 return index < 0 ? null : { task: tasks[index], step: index + 1, total: tasks.length };
}

type Span = { start: number; end?: number };
type Spans = Record<string, Span>;

const timesKey = (title: string) => `elo:processing-times:${title}`;

function readSpans(key: string): Spans {
 try {
  const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
  return value && typeof value === 'object' ? value as Spans : {};
 } catch { return {}; }
}

export function formatElapsed(ms: number) {
 const seconds = Math.max(0, Math.floor(ms / 1000));
 return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Start/end times per top-level task, kept in localStorage so a reload keeps them. A task first
 * seen running starts now; one that skipped straight from pending to finished starts where the
 * previous task ended. A finished span restarts when its task runs again. */
export function nextSpans(previous: Spans, tasks: ProgressTask[], seenPending: Set<string>, now: number): Spans {
 const spans: Spans = {};
 let lastEnd: number | undefined;
 for (const task of tasks) {
  const span = previous[task.id];
  if (task.status === 'pending') { seenPending.add(task.id); continue; }
  if (task.status === 'running') spans[task.id] = span && span.end === undefined ? span : { start: now };
  else if (span) spans[task.id] = span.end === undefined ? { ...span, end: now } : span;
  else if (seenPending.has(task.id)) spans[task.id] = { start: lastEnd ?? now, end: now };
  lastEnd = spans[task.id]?.end ?? lastEnd;
 }
 return spans;
}

/** Spans the backend recorded; they win over locally observed ones so time spent away from the screen still counts. */
export function serverSpans(tasks: ProgressTask[]): Spans {
 const spans: Spans = {};
 for (const task of tasks) {
  const start = task.started_at ? Date.parse(task.started_at) : NaN;
  if (Number.isNaN(start)) continue;
  const end = task.finished_at ? Date.parse(task.finished_at) : NaN;
  spans[task.id] = Number.isNaN(end) ? (task.status === 'running' ? { start } : { start, end: start }) : { start, end };
 }
 return spans;
}

/** Stored spans that belong to the current run: spans from before the backend's earliest recorded
 * start, or a stored set in which every task already finished, are left over from an earlier run. */
export function currentRunSpans(stored: Spans, tasks: ProgressTask[], server: Spans): Spans {
 const starts = Object.values(server).map(span => span.start);
 const runStart = starts.length ? Math.min(...starts) : -Infinity;
 const kept = Object.fromEntries(Object.entries(stored).filter(([, span]) => (span.end ?? span.start) >= runStart));
 return tasks.length && tasks.every(task => kept[task.id]?.end !== undefined) ? {} : kept;
}

function useTaskTimes(title: string, tasks: ProgressTask[]) {
 const [spans, setSpans] = useState<Spans>({});
 const [now, setNow] = useState<number | null>(null);
 const seenPending = useRef(new Set<string>());
 const signature = tasks.map(task => `${task.id}:${task.status}:${task.started_at ?? ''}:${task.finished_at ?? ''}`).join('|');
 useEffect(() => {
  const key = timesKey(title);
  const current = Date.now();
  const server = serverSpans(tasks);
  const finished = tasks.length > 0 && tasks.every(task => task.status === 'done');
  const next = nextSpans(finished ? readSpans(key) : currentRunSpans(readSpans(key), tasks, server), tasks, seenPending.current, current);
  try {
   if (finished) localStorage.removeItem(key);
   else localStorage.setItem(key, JSON.stringify(next));
  } catch {}
  setSpans({ ...next, ...server });
  setNow(current);
 }, [title, signature]);
 const running = Object.values(spans).some(span => span.end === undefined);
 useEffect(() => {
  if (!running) return;
  const timer = setInterval(() => setNow(Date.now()), 1000);
  return () => clearInterval(timer);
 }, [running]);
 const elapsed = (span?: Span) => span && now !== null ? formatElapsed((span.end ?? Math.max(now, span.start)) - span.start) : null;
 const all = Object.values(spans);
 const total: Span | undefined = all.length ? { start: Math.min(...all.map(span => span.start)), end: running || tasks.some(task => task.status === 'pending') ? undefined : Math.max(...all.map(span => span.end ?? 0)) } : undefined;
 return { task: (id: string) => elapsed(spans[id]), total: elapsed(total) };
}

function TaskMark({ status }: { status: ProgressTaskStatus }) {
 return <span className={`task-mark is-${status}`} aria-hidden="true">
  {status === 'done' && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
  {status === 'failed' && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg>}
 </span>;
}

export type ProcessingRetry = { onRetry: () => void; disabled?: boolean; label?: string };

function TaskRow({ task, time, retry }: { task: ProgressTask; time?: string | null; retry?: ProcessingRetry }) {
 const subtasks = task.subtasks ?? [];
 const done = subtasks.filter(subtask => subtask.status === 'done').length;
 const [chosen, setChosen] = useState<boolean | null>(null);
 const open = chosen ?? (task.status === 'failed' || hasFailedTask(subtasks));
 const listId = `task-subtasks-${task.id}`;
 return <li className={`task-row is-${task.status}`} aria-current={task.status === 'running' ? 'step' : undefined}>
  <TaskMark status={task.status} />
  <span className="task-text">{task.label}<span className="visually-hidden">, {statusText[task.status]}</span>{time && <span className="task-time">{time}</span>}{task.detail && <small>{task.detail}</small>}</span>
  {subtasks.length > 0 && <button type="button" className="task-count" aria-expanded={open} aria-controls={listId} onClick={() => setChosen(!open)}>
   {done} of {subtasks.length}<span className="task-chevron" aria-hidden="true" />
  </button>}
  {retry && (task.status === 'failed' || hasFailedTask(subtasks)) && <button type="button" className="btn processing-retry task-retry" disabled={retry.disabled} aria-label={`${retry.label ?? 'Retry'}: ${task.label}`} onClick={retry.onRetry}>{retry.label ?? 'Retry'}</button>}
  {subtasks.length > 0 && open && <ul id={listId} className="task-subtasks">{subtasks.map(subtask => <li key={subtask.id} className={`task-subrow is-${subtask.status}`}>
   <TaskMark status={subtask.status} />
   <span className="task-text">{subtask.label}{subtask.detail && <small>{subtask.detail}</small>}<span className="visually-hidden">, {statusText[subtask.status]}</span></span>
  </li>)}</ul>}
 </li>;
}

function TaskChecklist({ tasks, label, time, retry }: { tasks: ProgressTask[]; label: string; time: (id: string) => string | null; retry?: ProcessingRetry }) {
 return <ol className="task-checklist" aria-label={label}>{tasks.map(task => <TaskRow key={task.id} task={task} time={time(task.id)} retry={retry} />)}</ol>;
}

export function ProcessingCard({ title, tasks, dark = false, footer, children, estimateMinutes, retry }: {
 title: string; tasks: ProgressTask[]; dark?: boolean; footer?: ReactNode; children?: ReactNode; estimateMinutes?: number; retry?: ProcessingRetry;
}) {
 const failed = hasFailedTask(tasks);
 const running = currentTask(tasks);
 const times = useTaskTimes(title, tasks);
 return <section className={`processing-card${dark ? ' dark' : ''}`} aria-label={title} aria-busy={!failed}>
  <h2>{title}{times.total && <span className="processing-time">{times.total}</span>}</h2>
  {estimateMinutes && !failed && running && <p className="processing-estimate">Estimated time about {estimateMinutes} min</p>}
  <TaskChecklist tasks={tasks} label={`${title} tasks`} time={times.task} retry={retry} />
  <p className="visually-hidden" role="status">{failed ? 'A task failed.' : running ? `Step ${running.step} of ${running.total}: ${running.task.label}` : tasks.length ? 'All tasks done.' : 'Waiting for task updates.'}</p>
  {children}
  <PipWorking paused={failed} />
  {footer && <div className="processing-footer">{footer}</div>}
 </section>;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
 const widths = [36, 28, 42, 32, 38];
 return <div className="skeleton-rows" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton-row"><span className="sk dot" /><span className="sk" style={{ width: `${widths[index % widths.length]}%` }} /><span className="sk small" /><span className="sk pill" /></div>)}</div>;
}
