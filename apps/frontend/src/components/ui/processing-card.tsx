'use client';
import { useState, type ReactNode } from 'react';
import { PipWorking } from './pip-chat';

export type ProgressTaskStatus = 'pending' | 'running' | 'done' | 'failed';
export type ProgressTask = { id: string; label: string; status: ProgressTaskStatus; detail?: string | null; subtasks?: ProgressTask[] };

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

function TaskMark({ status }: { status: ProgressTaskStatus }) {
 return <span className={`task-mark is-${status}`} aria-hidden="true">
  {status === 'done' && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
  {status === 'failed' && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg>}
 </span>;
}

function TaskRow({ task }: { task: ProgressTask }) {
 const subtasks = task.subtasks ?? [];
 const done = subtasks.filter(subtask => subtask.status === 'done').length;
 const [chosen, setChosen] = useState<boolean | null>(null);
 const open = task.status === 'failed' || hasFailedTask(subtasks) || (chosen ?? task.status !== 'done');
 const listId = `task-subtasks-${task.id}`;
 return <li className={`task-row is-${task.status}`} aria-current={task.status === 'running' ? 'step' : undefined}>
  <TaskMark status={task.status} />
  <span className="task-text">{task.label}{task.detail && <small>{task.detail}</small>}<span className="visually-hidden">, {statusText[task.status]}</span></span>
  {subtasks.length > 0 && <button type="button" className="task-count" aria-expanded={open} aria-controls={listId} onClick={() => setChosen(!open)}>
   {done} of {subtasks.length}<span className="task-chevron" aria-hidden="true" />
  </button>}
  {subtasks.length > 0 && open && <ul id={listId} className="task-subtasks">{subtasks.map(subtask => <li key={subtask.id} className={`task-subrow is-${subtask.status}`}>
   <TaskMark status={subtask.status} />
   <span className="task-text">{subtask.label}{subtask.detail && <small>{subtask.detail}</small>}<span className="visually-hidden">, {statusText[subtask.status]}</span></span>
  </li>)}</ul>}
 </li>;
}

export function TaskChecklist({ tasks, label = 'Progress' }: { tasks: ProgressTask[]; label?: string }) {
 return <ol className="task-checklist" aria-label={label}>{tasks.map(task => <TaskRow key={task.id} task={task} />)}</ol>;
}

export function ProcessingCard({ title, tasks, dark = false, footer, children }: {
 title: string; tasks: ProgressTask[]; dark?: boolean; footer?: ReactNode; children?: ReactNode;
}) {
 const failed = hasFailedTask(tasks);
 const running = currentTask(tasks);
 return <section className={`processing-card${dark ? ' dark' : ''}`} aria-label={title} aria-busy={!failed}>
  <h2>{title}</h2>
  <TaskChecklist tasks={tasks} label={`${title} tasks`} />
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
