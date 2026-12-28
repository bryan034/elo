import { browserRequest } from './browser-request';
import { promptUpgrade, type MonthlyAllowance } from './premium';
import type { FreeDay, FreeTimes, Session, WeekAllowance, Workspace } from '@/features/roadmap/types';
import { isAccessEnd, isWeekTokenBalance } from './week-access';
const base = '/api/v1';
const TASK_CHECK_PATH = '/planner/tasks/check/';
const TASK_ASK_PATH = '/planner/tasks/ask';
export type TaskCheckQuestions = { task_id: string; questions: string[]; allowance: MonthlyAllowance | null };
export type TaskAskTurn = { role: 'user' | 'pip'; content: string };
export type TaskAnswer = { task_id: string; reply: string };
export type TaskCheckVerdict = 'correct' | 'partial' | 'incorrect';
export type TaskCheckReview = { question: string; answer: string; verdict: TaskCheckVerdict; score: number; right: string | null; missing: string | null; explanation: string };
export type TaskCheckGrade = { task_id: string; score: number; understanding: 'strong' | 'partial' | 'needs_review'; summary: string; reviews: TaskCheckReview[] };
export type CurateTasksRequest = { expected_version: number; mutation_id: string; request: string; dates: string[] };
export type CurateTasksResponse = Workspace & {
 message: string;
 curated: Pick<Session, 'task_id' | 'title' | 'date' | 'start_time' | 'duration_minutes'>[];
};

export function curateTasks(token: string, body: CurateTasksRequest, signal?: AbortSignal) {
 return roadmapApi<CurateTasksResponse>('/planner/tasks/curate', token, body, signal);
}

function isWeekAllowance(value: unknown): value is WeekAllowance | null {
 return value === null || (!!value && typeof value === 'object'
  && 'week_tokens' in value && isWeekTokenBalance(value.week_tokens)
  && 'premium_acc_access' in value && isAccessEnd(value.premium_acc_access)
  && 'next_token_at' in value && typeof value.next_token_at === 'string'
  && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value.next_token_at) && Number.isFinite(Date.parse(value.next_token_at))
  && 'needs_token' in value && typeof value.needs_token === 'boolean');
}

export function freeStudyTimes(token: string, minutes: number, sessionId?: string, split = false) {
 return roadmapApi<FreeTimes>('/planner/sessions/free-times', token, { duration_minutes: minutes, ...(split ? { split } : {}), ...(sessionId ? { session_id: sessionId } : {}) }).catch(() => null);
}

export class RoadmapError extends Error { constructor(message: string, public status: number, public code: string) { super(message); } }
export async function roadmapApi<T>(path: string, token: string, body?: unknown, signal?: AbortSignal, init?: RequestInit): Promise<T> {
 const workspaceRead=body===undefined && path.split('?')[0]==='/workspace';
 const controller=workspaceRead ? new AbortController() : null;
 let timedOut=false;
 const abort=()=>controller?.abort();
 if(signal?.aborted) abort();
 signal?.addEventListener('abort',abort,{once:true});
 const timer=controller ? setTimeout(()=>{timedOut=true;controller.abort();},20000) : null;
 try {
 const response = await fetch(`${base}/roadmaps${path}`, browserRequest({ method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal: controller?.signal || signal,
  headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...init }, token));
 const value = await response.json().catch(() => ({}));
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  const error = new RoadmapError(typeof value.detail === 'string' ? value.detail : 'We couldn’t load your roadmap. Try again — your saved work is safe.', response.status, value.code || 'request_failed');
  if (path !== '/planner/weeks/generate' || error.code !== 'roadmap_monthly_allowance') promptUpgrade(error, path === '/planner/outlines/generate' ? 'roadmap_outline' : 'roadmap');
  throw error;
 }
 if (path === '/planner/sessions/free-times') {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(value?.today) || !Array.isArray(value.days) || !value.days.every((day: FreeDay) =>
   date.test(day?.date) && typeof day.rest_day === 'boolean' && ['study', 'after_block', 'rest_day', 'none'].includes(day.kind)
   && Array.isArray(day.starts) && day.starts.every(time => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time))
  )) throw new RoadmapError('Free times could not be read.', 502, 'invalid_response');
 }
 if (path === TASK_ASK_PATH) {
  if (typeof value?.task_id !== 'string' || typeof value.reply !== 'string' || !value.reply.trim()) throw new RoadmapError('Pip’s reply could not be read. Try again.', 502, 'invalid_response');
  return value as T;
 }
 if (path !== '/planner/runway' && path !== '/learning' && path !== '/planner/evidence-proposals' && !path.startsWith(TASK_CHECK_PATH) && (!Number.isInteger(value.version) || (!['/messages','/progress','/planner/generate','/planner/outlines/generate','/planner/weeks/generate','/planner/tasks/replan','/planner/months/generate','/planner/roll-forward','/dashboard-source','/planner/sessions/free-times','/planner/sessions/backlog-plan'].includes(path) && (!Array.isArray(value.messages) || typeof value.context?.ready !== 'boolean')))) throw new RoadmapError('The saved workspace could not be confirmed. Reload to recover it.', 502, 'invalid_response');
 const allowance = path === '/learning' ? value?.week_allowance : value?.planner?.week_allowance;
 if (allowance !== undefined && !isWeekAllowance(allowance)) throw new RoadmapError('Roadmap week access could not be read. Try again.', 502, 'invalid_response');
 return value as T;
 } catch(error) {
  if(timedOut) throw new RoadmapError('We couldn’t load your roadmap. Try again — your saved work is safe.',504,'workspace_timeout');
  throw error;
 } finally {
  if(timer!==null) clearTimeout(timer);
  signal?.removeEventListener('abort',abort);
 }
}
