"use client";
import { useEffect, useRef, useState } from 'react';
import { newTaskDraft } from '@/features/roadmap/day-list';
import { planSessions } from '@/features/roadmap/roadmap-day';
import { skillCatalog } from '@/features/roadmap/roadmap-views';
import { isDirty, newSessionOf, UnsavedDialog, type TaskDraft } from '@/features/roadmap/task-form';
import { NewTask } from '@/features/roadmap/task-modal';
import type { NewSession, PlannedRoadmap, Session, Workspace } from '@/features/roadmap/types';
import { freeStudyTimes, RoadmapError, roadmapApi } from '@/lib/api/roadmap';
import { loadRoadmap } from '@/lib/api/workspace-summary';
import { emitWorkspaceChanged } from '@/lib/workspace-events';

type Snapshot = { workspace: Workspace; plan: PlannedRoadmap; sessions: Session[]; today: string };
type Opening = { token: string; snapshot: Snapshot; draft: TaskDraft };
type AddRequest = { session: NewSession; allow_overlap: boolean; expected_version: number; mutation_id: string };

function taskSnapshot(workspace: Workspace | null, sessions: Session[], today: string | null): Snapshot | null {
 const plan = workspace?.planner.active;
 if (!workspace || !plan || !today) return null;
 return { workspace, plan, sessions, today: workspace.planner.active_review?.remaining.resolved.today ?? today };
}

export function canWrite({ planner, operation }: Workspace) {
 return !!planner.active && operation?.status !== 'pending' && operation?.status !== 'running' && !operation?.retry_after;
}

export function useCalendarTaskEditor({ token, workspace, sessions, today, nowMinute }: {
 token: string | undefined;
 workspace: Workspace | null;
 sessions: Session[];
 today: string | null;
 nowMinute: number | null;
}) {
 const [opening, setOpening] = useState<Opening | null>(null);
 const snapshot = taskSnapshot(workspace, sessions, today);
 const canAdd = !!token && !!snapshot && canWrite(snapshot.workspace);
 useEffect(() => setOpening(current => current?.token === token ? current : null), [token]);

 function startNew(date: string, slot?: { time: string; minutes: number }) {
  if (!token || !canAdd || !snapshot || date < snapshot.today || opening?.token === token) return;
  setOpening({ token, snapshot, draft: newTaskDraft({ ...snapshot, nowMinute }, date, slot) });
 }

 const dialog = opening && opening.token === token && <CalendarTaskDialog key={token}
  opening={opening} snapshot={snapshot} nowMinute={nowMinute} close={() => setOpening(null)} />;
 return { startNew, canAdd, dialog };
}

function CalendarTaskDialog({ opening, snapshot, nowMinute, close }: { opening: Opening; snapshot: Snapshot | null; nowMinute: number | null; close: () => void }) {
 const { token, draft: base } = opening;
 const [draft, setDraft] = useState(base);
 const [problem, setProblem] = useState('');
 const [busy, setBusy] = useState(false);
 const [confirming, setConfirming] = useState(false);
 const [refreshed, setRefreshed] = useState<Workspace | null>(null);
 const request = useRef<AbortController | null>(null);
 const retry = useRef<AddRequest | null>(null);
 const refreshNeeded = useRef(false);
 useEffect(() => () => request.current?.abort(), []);

 const newer = refreshed && (!snapshot || refreshed.version > snapshot.workspace.version) ? refreshed : null;
 const latest = newer ?? snapshot?.workspace;
 const refreshedPlan = newer?.planner.active;
 const current = newer && refreshedPlan
  ? taskSnapshot(newer, planSessions(newer.planner, refreshedPlan, false, opening.snapshot.today), opening.snapshot.today)
  : snapshot;
 const { plan, sessions, today, workspace } = current ?? opening.snapshot;
 const frozen = !latest || !canWrite(latest);

 async function add(allowOverlap: boolean) {
  if (request.current || frozen || !latest) return;
  const controller = new AbortController();
  request.current = controller;
  setBusy(true);
  setProblem('');
  async function refresh() {
   try {
    const loaded = await loadRoadmap(token, controller.signal);
    if (controller.signal.aborted) return;
    setRefreshed(loaded);
    refreshNeeded.current = false;
    setProblem('Your roadmap was refreshed. Check the timing and try again.');
   } catch {
    if (!controller.signal.aborted) setProblem('Couldn’t refresh your roadmap. Your task details are still here. Try again.');
   }
  }
  try {
   if (refreshNeeded.current) {
    await refresh();
    return;
   }
   const session = newSessionOf(draft);
   const prior = retry.current;
   const body = prior && JSON.stringify(prior.session) === JSON.stringify(session) ? prior : {
    session, allow_overlap: allowOverlap, expected_version: latest.version, mutation_id: crypto.randomUUID(),
   };
   retry.current = body;
   await roadmapApi<Workspace>('/planner/sessions/add', token, body, controller.signal);
   if (controller.signal.aborted) return;
   close();
   emitWorkspaceChanged('roadmap');
  } catch (error) {
   if (controller.signal.aborted) return;
   if (error instanceof RoadmapError && error.status < 500) {
    retry.current = null;
    if (error.status === 409 && ['conflict', 'version_conflict', 'inputs_changed'].includes(error.code)) {
     refreshNeeded.current = true;
     await refresh();
     return;
    }
    setProblem(error.message);
   } else {
    setProblem('Couldn’t confirm that your task was added. Your details are still here. Try again.');
   }
  } finally {
   request.current = null;
   if (!controller.signal.aborted) setBusy(false);
  }
 }

 const [full, setFull] = useState(false);
 function leaveNew(next: () => void) {
  if (request.current) return;
  if (isDirty(draft, base)) setConfirming(true);
  else next();
 }

 return <>
  <NewTask context={{ plan, sessions, today, nowMinute, version: workspace.version, freeTimes: minutes => freeStudyTimes(token, minutes), catalog: skillCatalog(plan, workspace.planner), frozen }}
   adding={{ draft, base }} confirming={confirming} editor={{ busy, problem, add, leaveNew, cancelNew: close, full, setFull,
    changeNew: patch => { if (!request.current) setDraft(currentDraft => ({ ...currentDraft, ...patch })); },
   }} />
  {confirming && <UnsavedDialog title="Discard this task?" text="You’ve started a new task. It hasn’t been added yet." canSave={false}
   discard={close} keep={() => setConfirming(false)} />}
 </>;
}
