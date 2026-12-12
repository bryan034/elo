"use client";
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BuyWeekDialog } from '@/features/profile/buy-week-dialog';
import { useProfile } from '@/features/profile/profile-provider';
import { deviceTimeZone } from '@/features/profile/planning-preferences';
import { roadmapApi, RoadmapError, type TaskAnswer, type TaskCheckGrade, type TaskCheckQuestions } from '@/lib/api/roadmap';
import { openPremium } from '@/lib/api/premium';
import { usePipHandoff } from '@/lib/pip-handoff';
import { onWorkspaceChanged } from '@/lib/workspace-events';
import { announceInputsChanged, useComparison, COMPARISON_REFRESH } from '@/features/assessment/comparison';
import { EvaluationStatusPanel } from '@/features/assessment/evaluation-status';
import { EvidenceProposals } from './evidence-proposals';
import { AdviserChat } from './adviser-chat';
import { isPipChatOpen, notifyPageSideChatOpened, onPipChatShown, recordPipChat } from '@/components/layout/pip-chat-events';
import { useSearchParams } from 'next/navigation';
import { RoadmapViews } from './roadmap-views';

import type { RoadmapActions } from './day-list';
import { WeeklyPlanning } from './weekly-planning';

import { SettingsPanel, useSettingsDraft, weeklyMinutesFromDailyHours, type AutosaveState, type StudyChange } from './settings-panel';
import type { BacklogPlan, Context, FreeTimes, Outline, Planner, Workspace, MessageRequest, PlannerConfig, StudyTimeChange } from './types';
import '@/styles/roadmap.css';
import '@/styles/evaluate.css';
import { errorText, friendlyOperationError } from '@/lib/errors';
import { humaniseText } from '@/lib/format';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { failedTaskCount, ProcessingCard } from '@/components/ui/processing-card';
import { PipNoticeDialog, useRunNotice } from '@/components/ui/unretrieved-dialog';
import { emptyPlanFields } from './plan-fields';

const outdatedMessage = {
 goal: 'This roadmap was built for a different career goal. Regenerate your roadmap to match your new goal.',
 cv: 'This roadmap was built from a different CV. Regenerate your roadmap to match your current CV.',
 skills: "You've added new skills since this roadmap was built. Regenerate your roadmap to include them.",
} as const;
const explanation = (error: unknown) => errorText(error, 'We couldn’t load your latest work. Try again — nothing was lost.');

export function RoadmapPlanner() {
 const { account, token } = useProfile();
 if (!account || !token) return null;
 return <Planner key={`${account.id}:${token}`} token={token} premium={account.account_type === 'premium'} />;
}
function workspacePath() {
 try { return `/workspace?time_zone=${encodeURIComponent(deviceTimeZone())}`; } catch { return '/workspace'; }
}
const TASK_STATUS_PATH = '/planner/tasks/status';

const chatPreferenceKey = 'elo:roadmap-chat';
function readChatPreference() {
 try { const value = window.localStorage.getItem(chatPreferenceKey); return value === 'open' || value === 'closed' ? value : null; } catch { return null; }
}
function saveChatPreference(value: 'open' | 'closed') {
 try { window.localStorage.setItem(chatPreferenceKey, value); } catch {}
}

function Planner({ token, premium }: { token: string; premium: boolean }) {
 const [buyingWeek, setBuyingWeek] = useState(false);
 const [workspace, setWorkspace] = useState<Workspace | null>(null);
 const [workspaceChanged, setWorkspaceChanged] = useState(false);
 const evaluation = useComparison(token);
 const [text, setText] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
 const [partial, setPartial] = useState(true);
 const chatRequested = useSearchParams()?.get('chat') === '1';
 const [helperOpen, setHelperOpen] = useState(chatRequested || readChatPreference() === 'open');
 const helperDismissed = useRef(isPipChatOpen() || (!chatRequested && readChatPreference() === 'closed')); const helperTakesFocus = useRef(true);
 const [configuring, setConfiguring] = useState(false);
 const [weekRequest, setWeekRequest] = useState<string | null>(null);
 function requestWeek(message: string) {
  setConfiguring(false);
  setWeekRequest(message);
 }
 usePipHandoff('plan_next_week', requestWeek, !!workspace);
 const [studyChange, setStudyChange] = useState<StudyChange | null>(null);
 const [pending, setPending] = useState<MessageRequest | null>(null);
 const mounted = useRef(true); const latest = useRef<Workspace | null>(null); const sequence = useRef(0);
 const pendingRef = useRef<MessageRequest | null>(null);
 const unknownMutation = useRef<{ path: string; body: unknown; method?: 'PATCH' } | null>(null); const [unknown, setUnknown] = useState(false);
 const idle = useRef(false); const ownChange = useRef(false);
 const unrecorded = useRef<{ mutationId: string; subject: string; title: string; sent: string } | null>(null);

 const settings = useSettingsDraft(workspace, token);
 const [autosave, setAutosave] = useState<AutosaveState>('idle');
 const saving = useRef<Promise<void> | null>(null); const draftRef = useRef<PlannerConfig | null>(null); const unsafeDraft = useRef(false);
 draftRef.current = settings.draft; unsafeDraft.current = !!settings.previewError;
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; sequence.current++; }; }, []);
 function recordChat() {
  const turn = unrecorded.current;
  if (!turn) return;
  unrecorded.current = null;
  const messages = (latest.current?.messages ?? []).map(message => ({ role: message.role === 'assistant' ? 'pip' as const : 'user' as const, content: humaniseText(message.content) }));
  if (!latest.current?.messages.some(message => message.role === 'user' && message.content === turn.sent)) messages.push({ role: 'user', content: turn.sent });
  void recordPipChat(token, { kind: 'roadmap', subject: turn.subject, title: turn.title, messages });
 }
 useEffect(() => {
  if (workspace?.operation?.status === 'pending' || workspace?.operation?.status === 'running') return;
  const turn = unrecorded.current;
  const reply = workspace?.messages.at(-1);
  if (turn && reply?.plan_next_week && reply.id === turn.mutationId + ':reply') {
   requestWeek(turn.sent);
  }
  recordChat();
 }, [workspace]);
 useEffect(() => () => recordChat(), []);
 function receive(value: Workspace) {
  if (!mounted.current) return;
  const before = latest.current?.planner;
  const activeId = value.planner.active?.id;
  if (before && activeId && activeId !== before.active?.id) {
   setConfiguring(false); setStudyChange(null);
   if (!before.active || value.planner.outline_active?.id !== before.outline_active?.id) setHelperOpen(false);
  }
  latest.current = value; setWorkspace(value);
 }
 async function load(signal?: AbortSignal) {
  const order = ++sequence.current;
  try { const value = await roadmapApi<Workspace>(workspacePath(), token, undefined, signal); if (mounted.current && order === sequence.current) { receive(value); setError(''); if (pendingRef.current && value.operation?.id === pendingRef.current.mutation_id) { pendingRef.current = null; setPending(null); } } }
  catch (failure) { if (mounted.current && !signal?.aborted && order === sequence.current) setError(explanation(failure)); }
 }
 useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort();  }, []);
 useEffect(() => {
  const refresh = () => { if (document.visibilityState !== 'hidden' && idle.current && !saving.current && !draftRef.current && !latest.current?.operation?.retry_after && !['pending','running'].includes(latest.current?.operation?.status ?? '')) void load(); };
  window.addEventListener('focus', refresh);
  const timer = setInterval(refresh, 10000);
  return () => { window.removeEventListener('focus', refresh); clearInterval(timer); };
 }, []);
 useEffect(() => {
  const refresh = () => { if (!saving.current && !ownChange.current) void load(); };
  window.addEventListener(COMPARISON_REFRESH, refresh);
  return () => window.removeEventListener(COMPARISON_REFRESH, refresh);
 }, []);
 useEffect(() => onWorkspaceChanged('roadmap', () => setWorkspaceChanged(true)), []);
 useEffect(() => {
  if (!workspaceChanged || busy) return;
  let cancelled = false;
  void Promise.resolve(saving.current).then(() => {
   if (cancelled) return;
   setWorkspaceChanged(false);
   void load();
  });
  return () => { cancelled = true; };
 }, [workspaceChanged, busy]);
 const seenEvaluation = useRef<string | null>(null);
 useEffect(() => {
  const status = evaluation.current?.evaluation;
  if (!status) return;
  const key = `${status.freshness}:${status.processing}`;
  const previous = seenEvaluation.current; seenEvaluation.current = key;
  if (previous !== null && previous !== key && !saving.current) void load();
 }, [evaluation.current?.evaluation?.freshness, evaluation.current?.evaluation?.processing]);
 const running = workspace?.operation?.status === 'pending' || workspace?.operation?.status === 'running';
 const firstWeekTask = workspace?.tasks?.find(task => task.id === 'first_week');
 const buildingWeek = ['queued', 'running'].includes(workspace?.planner.first_week?.status ?? '')
  || (running && workspace?.operation?.kind === 'week_generate' && firstWeekTask?.status === 'running')
  || (running && workspace?.operation?.kind === 'week_generate' && workspace.planner.first_week?.status === 'failed' && firstWeekTask?.status === 'pending');
 const generatingOutline = running && workspace?.operation?.kind === 'outline_generate';
 const [poll, setPoll] = useState({ failures: 0, tick: 0 });
 const settled = !busy && !running && !error && !unknown && !pending && !workspace?.operation?.retry_after;
 idle.current = settled;
 function persist(draft: PlannerConfig) {
  const previous = saving.current;
  const task = (async () => {
   await previous;
   if (!mounted.current || !latest.current) return;
   setAutosave('saving'); sequence.current++;
   try {
    const value = await roadmapApi<Workspace>('/planner/config', token, { config: draft, expected_version: latest.current.version, mutation_id: crypto.randomUUID() });
    if (mounted.current) { receive(value); settings.clearIf(draft); setAutosave('saved'); }
   } catch { if (mounted.current) setAutosave('failed'); }
  })();
  saving.current = task;
  return task.finally(() => { if (saving.current === task) saving.current = null; });
 }
 useEffect(() => {
  const draft = settings.draft;
  if (!draft || settings.calculating || settings.previewError || !settled) return;
  const timer = setTimeout(() => void persist(draft), 400);
  return () => clearTimeout(timer);
 }, [settings.draft, settings.calculating, settings.previewError, settled]);
 useEffect(() => {
  const flush = () => {
   const draft = draftRef.current;
   if (!draft || !latest.current || unsafeDraft.current) return;
   void Promise.resolve(roadmapApi('/planner/config', token, { config: draft, expected_version: latest.current.version, mutation_id: crypto.randomUUID() }, undefined, { keepalive: true })).catch(() => {});
  };
  window.addEventListener('pagehide', flush);
  return () => { window.removeEventListener('pagehide', flush); flush(); };
 }, [token]);
 useEffect(() => {
  if (!running && !buildingWeek && !(workspace?.operation?.retry_after && workspace.operation.retry_after > 0)) return;
  const timer = setTimeout(async () => {
   const order = ++sequence.current; let failed = false;
   try {
    const progress = await roadmapApi<Pick<Workspace, 'version' | 'operation'>>('/progress', token);
    if (!mounted.current || order !== sequence.current || !latest.current) return;
    const current = latest.current;
    const settledNow = !['pending', 'running'].includes(progress.operation?.status || '');
    const changed = progress.version !== current.version || progress.operation?.status !== current.operation?.status || progress.operation?.id !== current.operation?.id;
    if ((generatingOutline || buildingWeek) && changed) {
     const value = await roadmapApi<Workspace>(workspacePath(), token);
     if (mounted.current && order === sequence.current) receive(value);
    } else if (settledNow && changed) await load();
    else receive({ ...current, version: progress.version, operation: progress.operation });
   } catch { failed = true; }
   finally { if (mounted.current) setPoll(previous => ({ failures: failed ? previous.failures + 1 : 0, tick: previous.tick + 1 })); }
  }, Math.min(1500 * 2 ** poll.failures, 15000));
  return () => clearTimeout(timer);
 }, [workspace, running, buildingWeek, generatingOutline, poll]);
 const failedMessageId = workspace?.operation?.status === 'failed' && workspace.retry_request ? workspace.operation.id : null;
 useEffect(() => { if (failedMessageId && !isPipChatOpen()) setHelperOpen(true); }, [failedMessageId]);
 useEffect(() => {
  if (!chatRequested) return;
  helperTakesFocus.current = true;
  helperDismissed.current = false;
  saveChatPreference('open');
  notifyPageSideChatOpened();
  setHelperOpen(true);
 }, [chatRequested]);
 useEffect(() => onPipChatShown(closeHelper), []);
 function closeHelper() {
  helperDismissed.current = true;
  saveChatPreference('closed');
  setHelperOpen(false);
  const url = new URL(window.location.href);
  if (url.searchParams.get('chat') === '1') {
   url.searchParams.delete('chat');
   window.history.replaceState(null, '', url);
  }
 }
 const current = workspace?.planner; const currentReview = current?.active_review;
 const planning = !!workspace && !((current?.outline_active || (current?.active && currentReview)) && !configuring);
 useEffect(() => {
  const wide = window.matchMedia?.('(min-width: 1101px)');
  if (!planning || !wide || chatRequested) return;
  const fit = () => {
   if (helperDismissed.current) return;
   if (wide.matches) { helperTakesFocus.current = false; setHelperOpen(true); }
   else if (!helperTakesFocus.current) setHelperOpen(false);
  };
  fit(); wide.addEventListener?.('change', fit);
  return () => wide.removeEventListener?.('change', fit);
 }, [planning, chatRequested]);
 async function change(path: string, data: Record<string, unknown>, retry = false, method?: 'PATCH') {
  if (busy || running || !latest.current) return false;
  const call = retry && unknownMutation.current ? unknownMutation.current : { path, body: { ...data, expected_version: latest.current.version, mutation_id: crypto.randomUUID() }, method };
  unknownMutation.current = call; setBusy(true); setError(''); sequence.current++;
  try {
   const value = await roadmapApi<Workspace | Pick<Workspace, 'version' | 'operation'>>(call.path, token, call.body, undefined, call.method ? { method: call.method } : undefined);
   if (mounted.current) {
    unknownMutation.current = null; setUnknown(false);
    if ('messages' in value) receive(value); else await load();
    if (call.path === TASK_STATUS_PATH) {
     ownChange.current = true;
     announceInputsChanged();
     ownChange.current = false;
    }
   }
   return true;
  } catch (failure) {
   if (mounted.current && path === '/planner/weeks/generate' && failure instanceof RoadmapError &&
       ['week_token_confirmation_required', 'roadmap_monthly_allowance'].includes(failure.code)) {
    unknownMutation.current = null;
    await load();
    return false;
   }
   if (mounted.current) { setError(explanation(failure)); const uncertain = !(failure instanceof RoadmapError) || failure.status >= 500; setUnknown(uncertain); if (!uncertain) unknownMutation.current = null; }
   return false;
  } finally { if (mounted.current) setBusy(false); }
 }
 function openSettings(change?: StudyTimeChange) {
  setStudyChange(change ? { ...change, dismissed: false } : null);
  if (change) settings.update({ weekly_minutes: weeklyMinutesFromDailyHours(change.dailyMinutes / 60) });
  setConfiguring(true);
 }
 async function saveSettings() {
  await saving.current;
  const planner = latest.current?.planner; const config = draftRef.current || settings.config; if (!config || !planner) return false;
  if (!draftRef.current && planner.config_saved) return true;
  const saved = await change('/planner/config', { config });
  if (saved) settings.clear();
  return saved;
 }
 async function send(request?: MessageRequest, typed = text) {
  if (busy || running) return;
  const message = typed.trim();
  if (!request && !message) return;
  const shown = draftRef.current || settings.config; const empty_fields = shown ? emptyPlanFields(shown, settings.runway) : [];
  if (!request && !await saveSettings()) return;
  const value = request || { expected_version: latest.current!.version, mutation_id: crypto.randomUUID(), message, allow_partial_assessment: partial, empty_fields };
  setBusy(true); setError(''); setPending(value); pendingRef.current = value; if (!request && typed === text) setText(''); sequence.current++;
  try { await roadmapApi('/messages', token, value); const changing = !!(latest.current?.planner.active || latest.current?.planner.outline_active);
   unrecorded.current = { mutationId: value.mutation_id, subject: changing ? 'changes' : 'planning', title: changing ? 'Roadmap changes' : 'Roadmap planning', sent: value.message };
   if (mounted.current) { setPending(null); pendingRef.current = null; await load(); } else recordChat(); }
  catch (failure) { if (mounted.current) { setError(explanation(failure)); if (!request && failure instanceof RoadmapError && failure.status < 500) { setText(current => current || value.message); setPending(null); pendingRef.current = null; } } }
  finally { if (mounted.current) setBusy(false); }
 }
 const [starting, setStarting] = useState(false);
 async function generate() {
  if (!premium && workspace?.planner.outline_generated) { openPremium('roadmap_outline'); return; }
  setStarting(true);
  try { if (await saveSettings()) await change('/planner/outlines/generate', { allow_partial_assessment: partial, auto_accept: true }); } finally { if (mounted.current) setStarting(false); }

 }
 if (!workspace) return <section className="roadmap-adviser"><h1>Roadmap</h1>{error ? <><p role="alert">{error}</p><button className="btn" onClick={() => void load()}>Retry loading</button></> : <PageSkeleton label="Loading your planner…" cards={3}/>}</section>;
 const { context, active: earlier, draft: earlierDraft, planner } = workspace;

 const frozen = busy || running || !!error || unknown || !!pending || !!workspace.operation?.retry_after;
 const plan = planner.active;
 const alignment = planner.goal_alignment;
 const outdated = planner.outdated !== undefined ? planner.outdated : alignment?.status === 'misaligned' ? 'goal' : null;
 const misaligned = outdated === 'goal';
 const review = planner.active_review;
 const showOutline = !!planner.outline_active && !configuring;
 const showRoadmap = !!plan && !!review && !configuring;
 const blocked = !context.ready && context.availability !== 'unavailable' && !showRoadmap && !showOutline;
 const activeView = showRoadmap;
 const signals = planner.signals.filter(signal => !outdated || signal.kind !== 'evidence');
 const updates = signals.length + (context.availability === 'unavailable' ? 1 : 0);
 const goalName = !misaligned && context.goal ? [context.goal.role, context.goal.company].filter(Boolean).join(' · ') : plan?.assessment.role || 'Your goal';
 const actions: RoadmapActions = {
  setDone: (session, done) => change(TASK_STATUS_PATH, { task_id: session.task_id, session_id: session.id, status: done ? 'completed' : 'not_started' }),
  saveSession: (id, changes, allowOverlap) => change('/planner/sessions/save', { session_id: id, changes, allow_overlap: allowOverlap }),
  removeTask: taskId => change('/planner/tasks/remove', { task_id: taskId }),
  addSession: (session, allowOverlap) => change('/planner/sessions/add', { session, allow_overlap: allowOverlap }),
  move: moves => change('/planner/sessions/move', { moves }),
  skip: id => change('/planner/sessions/skip', { session_id: id }),
  replan: (session, reasons, note) => change('/planner/tasks/replan', { task_id: session.task_id, session_id: session.id, reasons, note: note.trim() || null }),
  freeTimes: (minutes, sessionId) => roadmapApi<FreeTimes>('/planner/sessions/free-times', token, { duration_minutes: minutes, ...(sessionId ? { session_id: sessionId } : {}) }).catch(() => null),
  backlogPlan: sessionIds => roadmapApi<BacklogPlan>('/planner/sessions/backlog-plan', token, sessionIds ? { session_ids: sessionIds } : {}).catch(() => null),
  recordOutcome: (milestone, demonstrated, note) => void change('/planner/milestones/outcome', { milestone_id: milestone.id, demonstrated, note: note || null }),
  reachCheckpoint: (milestone, key, reached) => void change('/planner/milestones/checkpoint', { milestone_id: milestone.id, checkpoint_key: key, reached }),
  checkQuestions: async (session, avoid) => {
   const quiz = await roadmapApi<TaskCheckQuestions>('/planner/tasks/check/questions', token, { task_id: session.task_id, avoid });
   if (quiz.allowance && mounted.current) await load();
   return quiz;
  },
  askTask: (session, messages) => roadmapApi<TaskAnswer>('/planner/tasks/ask', token, { task_id: session.task_id, messages }),
  gradeCheck: (session, answers) => roadmapApi<TaskCheckGrade>('/planner/tasks/check/grade', token, { task_id: session.task_id, answers }),
 };

 const failedOutline = workspace.operation?.status === 'failed' ? planner.retry_outline : null;
 const failedWeek = workspace.operation?.status === 'failed' ? planner.retry_week : null;
 const failedFirstWeek = !running && !failedWeek && firstWeekTask?.status === 'failed' ? planner.first_week : null;
 const generationFailed = !!failedOutline || !!failedFirstWeek;
 const planningError = failedOutline || failedWeek || (failedFirstWeek && workspace.operation?.kind === 'week_generate')
  ? workspace.operation?.error : failedFirstWeek?.error;
 const formConfig = settings.draft || settings.config;
 const helper = helperOpen && !blocked && !misaligned && <AdviserChat workspace={workspace} emptyFields={formConfig ? emptyPlanFields(formConfig, settings.runway) : []} text={text} setText={setText} partial={partial} setPartial={setPartial} showPartial={showRoadmap} busy={busy} running={running} frozen={frozen} editing={!!(plan || planner.outline_active)} takeFocus={helperTakesFocus.current} close={closeHelper} send={message => void send(undefined, message)}

  retry={() => void send(workspace.operation?.error?.code === 'inputs_changed' ? { ...workspace.retry_request!, expected_version: workspace.version, mutation_id: crypto.randomUUID() } : workspace.retry_request!)} />;
 const legacy = earlier || earlierDraft;
 const weekFailure = activeView && failedWeek && !failedOutline ? { message: friendlyOperationError(planningError, 'The week could not be planned. Your saved work is unchanged.') } : null;
 const weekGenerationId = running && workspace.operation?.kind === 'week_generate' ? workspace.operation.id : undefined;
 const buyWeek = () => setBuyingWeek(true);
 const weeklyPlanning = (viewWeek?: (weekStart: string) => void, openBuy = buyWeek, viewedWeek: string | null = null) => <WeeklyPlanning message={weekRequest} dismissMessage={() => setWeekRequest(null)} viewedWeek={viewedWeek} buyWeek={openBuy} planner={planner} premium={premium} generationId={weekGenerationId} failure={weekFailure} requestError={error} frozen={frozen || misaligned} change={(path,data,method) => change(path,data,false,method)} viewWeek={viewWeek}/>;
 const recovery = <>
  {error && <div className="roadmap-notice" role="alert"><p>{error}</p><button className="btn ghost" disabled={busy} onClick={() => void load()}>Reload saved work</button>{pending && <button className="btn" disabled={busy || running} onClick={() => void send(pending)}>Recover sent message</button>}{unknown && <button className="btn" disabled={busy || running} onClick={() => void change('', {}, true)}>Recover saved change</button>}</div>}
  {pending && !busy && !error && <div className="roadmap-notice"><p>The sent message is awaiting confirmation.</p><button className="btn" disabled={running} onClick={() => void send(pending)}>Recover sent message</button></div>}
  {unknown && !error && <div className="roadmap-notice"><p>The previous change is awaiting confirmation.</p><button className="btn" disabled={busy || running} onClick={() => void change('', {}, true)}>Recover saved change</button></div>}
 </>;
 const processingOnly = generatingOutline || buildingWeek;
 const notices = <>
  {outdated && !configuring && <section className="evaluate-banner change-banner" aria-label="Roadmap out of date">
   <span className="evaluate-banner-mark" aria-hidden="true">↻</span>
   <p>{outdatedMessage[outdated]}</p>
   <div className="evaluate-banner-actions"><button type="button" className="btn pri" disabled={frozen} onClick={() => setConfiguring(true)}>Regenerate roadmap</button></div>
  </section>}
  {alignment?.status === 'refined' && <section className="roadmap-notice" aria-label="Changed roadmap skills">
   {!!planner.refreshable_sessions && <button type="button" className="btn" disabled={frozen || !!outdated || !context.model_available || context.evaluation?.freshness !== 'current' || !!context.evaluation?.goal_changes?.length} onClick={() => void change('/planner/sessions/refresh-goal-skills', {})}>Update upcoming sessions</button>}
   <p>{alignment.changes.map(change => `${change.name} ${change.change === 'edited' ? 'changed' : change.change}`).join(' · ')}</p>
  </section>}
  {recovery}
  {!activeView&&!misaligned&&planner.active&&<EvidenceProposals token={token} version={workspace.version} onSaved={()=>void load()}/>}
  {!activeView && context.availability === 'unavailable' && <div className="roadmap-notice"><p>We can’t check your latest CV and Career goal right now. Your saved roadmap and conversation are still here; new plans and accepting a preview need this check.</p><button className="btn ghost" onClick={() => void load()}>Retry source check</button></div>}
  {(!activeView || misaligned || alignment?.status === 'refined') && !blocked && evaluation.context?.cv_reviewed === false && <section className="roadmap-warning" aria-label="CV review">
   <p><strong>{evaluation.context.cv?.name || 'Your active CV'}</strong> hasn’t completed review. Complete review for a more accurate analysis.</p>
   <Link className="btn" href="/cv">Complete review</Link>
  </section>}
  {activeView && (misaligned || alignment?.status === 'refined') && !blocked && <EvaluationStatusPanel comparison={evaluation} actions disabled={frozen} />}
  {starting && <p role="status">Pip is saving your settings before starting the plan.</p>}
  {(generationFailed || (!!failedWeek && !weekFailure)) && <div className="roadmap-notice" role="status">
   <p>{friendlyOperationError(planningError, failedOutline ? 'Your roadmap could not be created. Your saved work is unchanged.' : 'Your week could not be planned. Your saved work is unchanged.')}</p>
  </div>}
 </>;
 if (processingOnly) return <section className="roadmap-adviser side-chat">
  <div className="roadmap-workspace"><div className="roadmap-main">
   <header className="roadmap-heading"><div><h1>Roadmap</h1></div></header>
   {recovery}
   <GenerationProgress tasks={workspace.tasks ?? []} reconnecting={poll.failures > 1} context={context} />
  </div></div>
 </section>;
 return <section className="roadmap-adviser side-chat">
  <div className={`roadmap-workspace${helper ? ' helper-open' : ''}`}><div className="roadmap-main">
  {blocked && <Prerequisites issues={context.issues} />}
  {!showRoadmap && !blocked && <header className="roadmap-heading"><div><h1>Roadmap</h1>{plan && <p>Plan settings: change your schedule, then update your roadmap.</p>}</div>
   <div className="roadmap-heading-side">
    {running && !helperOpen && <p className="small">Your request is still being worked on. Changes are paused until it finishes.</p>}
   </div>
  </header>}
  {!activeView && notices}
  <div id="plan-panel">
   {!configuring && !activeView && weeklyPlanning()}
   {activeView ? <RoadmapViews buyWeek={buyWeek} plan={plan!} review={review!} planner={planner} goal={goalName} version={workspace.version} frozen={frozen || misaligned} updates={updates} openSettings={openSettings} actions={actions} weeklyPlanning={weeklyPlanning} notices={notices} premium={premium} skillLevels={context.skill_levels} planWeek={weekStart => void change('/planner/weeks/generate', { week_start: weekStart })} />
   : blocked || showOutline ? null : <>{!!plan && signals.length > 0 && <ul className="plan-updates" aria-label="Changes since this roadmap was prepared">{signals.map(signal => <li key={signal.kind + signal.message}>{signal.message}</li>)}</ul>}<SettingsPanel processing={starting} workspace={workspace} settings={settings} evaluation={evaluation} premium={premium} frozen={frozen} generate={() => void generate()} save={() => void saveSettings()} autosave={autosave} returnToReview={plan || planner.outline_active ? () => { setConfiguring(false); setStudyChange(null); } : null} studyChange={studyChange} dismissStudyChange={() => setStudyChange(current => current && { ...current, dismissed: true })} /></>}

  </div>
  {!showRoadmap && !!legacy && <details className="plan-explanation earlier-plan"><summary>Earlier plan without session times</summary><p className="small">This plan was made before timed roadmaps. It stays here for reference and isn’t part of your current roadmap.</p><ul>{legacy.tasks.filter(task => !task.removed).map(task => <li key={task.id}>{task.title} · {task.status.replaceAll('_', ' ')}</li>)}</ul></details>}
  </div>{helper}</div>
  {!premium && buyingWeek && <BuyWeekDialog initiallyOpen token={token} onDismiss={view => {
   setBuyingWeek(false);
   if (view && view.week_tokens !== (planner.week_allowance?.week_tokens ?? planner.week_tokens)
    && idle.current && !saving.current && !draftRef.current && !running) void load();
  }} />}
  <RoadmapPlannedNotice outline={showOutline ? planner.outline_active : null} blocks={planner.week_blocks ?? []} />
 </section>;
}

function RoadmapPlannedNotice({ outline, blocks }: { outline: Outline | null | undefined; blocks: NonNullable<Planner['week_blocks']> }) {
 const review = outline?.partial_review;
 const outlineNotice = useRunNotice(outline ? `roadmap:${outline.id}` : null, !!(review?.omitted_items.length || review?.uncovered_requirement_names?.length));
 const latest = [...blocks].reverse().find(block => block.left_out?.length);
 const weekNotice = useRunNotice(latest ? `week:${latest.id}:${latest.revision ?? 1}` : null);
 if (!outlineNotice.open && !weekNotice.open) return null;
 return <PipNoticeDialog title="Roadmap planned!" description="Overviews can be found in their respective tabs" onClose={() => {
  outlineNotice.dismiss();
  weekNotice.dismiss();
 }} />;
}

function GenerationProgress({ tasks, reconnecting, context }: { tasks: NonNullable<Workspace['tasks']>; reconnecting: boolean; context: Context }) {
 const box = useRef<HTMLDivElement>(null);
 useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, []);
 if (!tasks.length) return null;
 return <div ref={box}>{(context.goal || context.cv) && <section className="processing-using" aria-labelledby="using-h"><h2 id="using-h">What Pip is using</h2>
  {context.goal && <div className="processing-using-row"><h3>Career goal</h3><span className="processing-chip goal">{context.goal.role}</span>{context.goal.company && <span className="processing-chip">{context.goal.company}</span>}</div>}
  {context.cv?.name && <div className="processing-using-row"><h3>CV</h3><span className="processing-chip">{context.cv.name}</span></div>}
  {!failedTaskCount(tasks) && <p className="small">Your plan is locked during generation.</p>}</section>}<ProcessingCard dark title="Generating your roadmap" tasks={tasks} estimateMinutes={11}
  footer={reconnecting && <p>Reconnecting to check progress…</p>} /></div>;
}

const requirements = [
 { source: 'career', tag: 'Your destination', title: 'Choose your goal', todo: 'Save and extract the role you want, so Pip knows what to plan towards.', done: 'Your Career goal is set.', href: '/career-goal', action: 'Open Career Goal' },
 { source: 'cv', tag: 'Your starting point', title: 'Upload your CV', todo: 'Upload, extract and select a CV so Pip knows the skills you already have.', done: 'Your CV is extracted and selected.', href: '/cv', action: 'Open CV' },
] as const;
const stopWords = ['', 'One stop', 'Two stops'];
const previewTasks = [['Study session', '45 min', true], ['Practice task', '1 h', false], ['Review session', '30 min', false]] as const;
function Prerequisites({ issues }: { issues: { source: string; message: string; href: string }[] }) {
 const open = requirements.filter(item => issues.some(entry => entry.source === item.source));
 const ready = requirements.length - open.length;
 return <div className="roadmap-prerequisites">
  <header className="start-hero">
   <div><h1 className="start-eyebrow">Roadmap</h1><h2 className="start-title">{stopWords[open.length] || `${open.length} stops`} before your <em>road</em> begins.</h2></div>
   <div><p className="start-lede">Pip builds your plan from the role you’re aiming for and the skills on your CV. Add both, and your first week of study is one click away.</p>
    <p className="start-meter"><strong>{ready} / {requirements.length}</strong> ready to plan</p>
    <div className="start-bar" role="progressbar" aria-label="Ready to plan" aria-valuemin={0} aria-valuemax={requirements.length} aria-valuenow={ready}><i style={{ width: `${ready / requirements.length * 100}%` }} /></div></div>
  </header>
  <div className="start-layout">
   <ol className="start-road" aria-label="Steps before your roadmap">{requirements.map((item, index) => { const issue = issues.find(entry => entry.source === item.source);
    return <li key={item.source} className={`start-stop ${issue ? 'is-open' : 'is-done'}`}><span className="start-node" aria-hidden="true">{issue ? `0${index + 1}` : '✓'}</span><div className="start-card"><div><p className="start-tag">{item.tag}</p><h3>{item.title}</h3><p>{issue ? issue.message || item.todo : item.done}</p></div>{issue && <Link className={`btn ${item.source === open[0]?.source ? 'pri' : 'ghost'}`} href={issue.href || item.href}>{item.action} <span className="start-arrow" aria-hidden="true">→</span></Link>}</div></li>; })}
    <li className="start-stop is-locked"><span className="start-node star" aria-hidden="true">★</span><div className="start-card"><div><p className="start-tag">Your roadmap</p><h3>Generate your plan</h3><p>Choose your weekly hours and start date, then Pip schedules your first week.</p></div><div className="start-lock"><span className="btn start-locked-action" aria-hidden="true">Generate roadmap</span><p>Unlocks after 01 and 02</p></div></div></li>
   </ol>
   <aside className="start-preview" aria-label="What you’ll get"><p className="start-tag">What you’ll get</p><h3>A week of study, sized to your schedule.</h3><p>Timed sessions on a daily to-do list, with a ring for each day you finish.</p>
    <div className="start-week" aria-hidden="true">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <span key={index} className={index < 2 ? 'full' : index === 2 ? 'part' : undefined}>{day}</span>)}</div>
    <ul className="start-sample" aria-hidden="true">{previewTasks.map(([title, length, done]) => <li key={title} className={done ? 'is-done' : undefined}><i /><span>{title}</span><small>{length}</small></li>)}</ul>
    <p className="start-sample-note">Illustration · your tasks come from your plan</p></aside>
  </div></div>;
}
