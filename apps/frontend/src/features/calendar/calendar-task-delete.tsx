"use client";
import { useEffect, useRef, useState } from 'react';
import type { Session, Workspace } from '@/features/roadmap/types';
import { DeleteTaskDialog, isDeleteShortcut, typing } from '@/features/roadmap/task-modal';
import { RoadmapError, roadmapApi } from '@/lib/api/roadmap';
import { emitWorkspaceChanged } from '@/lib/workspace-events';
import { canWrite } from './calendar-task-editor';

export function useCalendarTaskDelete({ token, workspace, session, onDeleted }: {
 token: string | undefined;
 workspace: Workspace | null;
 session: Session | undefined;
 onDeleted: () => void;
}) {
 const [target, setTarget] = useState<Pick<Session, 'task_id' | 'title'> | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const trigger = useRef<HTMLButtonElement | null>(null);
 const mutation = useRef<string | null>(null);
 const writable = !!token && !!workspace && canWrite(workspace);

 useEffect(() => {
  if (!session || !writable) return;
  const onKey = (event: KeyboardEvent) => {
   if (event.defaultPrevented || !isDeleteShortcut(event) || typing(event.target!) || document.querySelector('[aria-modal="true"]')) return;
   event.preventDefault();
   trigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
   setTarget({ task_id: session.task_id, title: session.title });
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
 }, [session, writable]);

 const cancel = () => { setTarget(null); setError(''); mutation.current = null; };

 async function confirm() {
  if (!target || !token || !workspace || busy) return;
  setBusy(true);
  setError('');
  mutation.current ??= crypto.randomUUID();
  try {
   await roadmapApi<Workspace>('/planner/tasks/remove', token, { task_id: target.task_id, expected_version: workspace.version, mutation_id: mutation.current });
   setTarget(null);
   mutation.current = null;
   onDeleted();
   emitWorkspaceChanged('roadmap');
  } catch (failure) {
   if (failure instanceof RoadmapError && failure.status < 500) {
    mutation.current = null;
    if (failure.status === 409) emitWorkspaceChanged('roadmap');
   }
   setError('This task couldn’t be deleted.');
  } finally { setBusy(false); }
 }

 const dialog = target && <DeleteTaskDialog title={target.title} busy={busy} disabled={!writable} error={error} trigger={trigger} cancel={cancel} confirm={() => void confirm()} />;
 return { dialog };
}
