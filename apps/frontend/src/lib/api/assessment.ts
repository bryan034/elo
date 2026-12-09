import { browserRequest } from './browser-request';
import type { ClosingStep as RoadmapClosingStep, Evaluation as RoadmapEvaluation, EvaluatedSkill, Requirement as RoadmapRequirement } from '@/features/roadmap/types';
import type { GoalSubSkill } from './career';
import type { ProgressTask } from '@/components/ui/processing-card';
const base = '/api/v1';
const statuses = ['supported', 'partial', 'uncertain', 'confirmed_shortfall'] as const;
export type SkillMatch = typeof statuses[number] | 'covered';
export type SubSkillOutcome = Pick<GoalSubSkill, 'item_id' | 'name' | 'canonical_skill_id' | 'importance'> & {
 ref: string;
 weight: number;
 required_score: number | null;
 demonstrated_score: number | null;
 gap_priority: number;
 profile_skills: { name: string; canonical_skill_id: string | null; competence_score: number | null }[];
};
export type Requirement = RoadmapRequirement & { importance_points?: number; sub_skills?: SubSkillOutcome[] };
export type ClosingStep = RoadmapClosingStep & { sub_skill?: string | null };
export type Evaluation = Omit<RoadmapEvaluation, 'job_skill_gaps'> & { job_skill_gaps: Requirement[] };

type Outcome = { ref?: unknown; match_status?: unknown };
type Group = { operator?: unknown; match_status?: unknown; requirement_refs?: unknown };

export async function currentSkillMatches(token: string, signal: AbortSignal): Promise<Record<string, SkillMatch> | null> {
 try {
  const response = await fetch(`${base}/assessments/current`, browserRequest({ cache: 'no-store', signal }, token));
  if (!response.ok) return null;
  const value = await response.json();
  if (value?.stale !== false || !Array.isArray(value.result?.job_skill_gaps)) return null;
  const covered = new Set<unknown>((Array.isArray(value.result.groups) ? value.result.groups as Group[] : [])
   .filter(group => group.operator === 'any' && group.match_status === 'supported' && Array.isArray(group.requirement_refs))
   .flatMap(group => group.requirement_refs as unknown[]));
  const matches: Record<string, SkillMatch> = {};
  const changed = new Set<unknown>(Array.isArray(value.evaluation?.goal_changes) ? value.evaluation.goal_changes.map((item: GoalRequirementChange) => item.ref) : []);
 for (const outcome of value.result.job_skill_gaps as Outcome[]) {
  if (changed.has(outcome.ref)) continue;
   if (typeof outcome.ref !== 'string' || !outcome.ref.startsWith('job:') || !statuses.includes(outcome.match_status as typeof statuses[number])) continue;
   matches[outcome.ref.slice(4)] = outcome.match_status !== 'supported' && covered.has(outcome.ref) ? 'covered' : outcome.match_status as SkillMatch;
  }
  return matches;
 } catch { return null; }
}

export async function assessmentApi<T>(path: string, token: string, body?: unknown, signal?: AbortSignal): Promise<T> {
 const response = await fetch(`${base}/assessments${path}`, browserRequest({method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
 headers: {'Content-Type': 'application/json'}, ...(body === undefined ? {} : {body: JSON.stringify(body)})}, token));
 const value = await response.json();
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', {detail: token}));
  throw Object.assign(new Error(typeof value?.detail === 'string' ? value.detail : 'Your comparison could not be completed. Reload and try again.'), {code: value?.code, status: response.status});
 }
 return value as T;
}
export function skillOutcomes(result: Evaluation): Record<string, Evaluation['job_skill_gaps'][number]> {
 return Object.fromEntries(result.job_skill_gaps.map(item => [item.ref.slice(4), item]));
}
export function skillMatches(result: Evaluation): Record<string, SkillMatch> {
 const covered = new Set((result.groups ?? []).filter(group => group.operator === 'any' && group.match_status === 'supported').flatMap(group => group.requirement_refs));
 return Object.fromEntries(result.job_skill_gaps.map(item => [item.ref.slice(4), item.match_status !== 'supported' && covered.has(item.ref) ? 'covered' : item.match_status]));
}

/** A level the person set for a skill elo could not rate. Shown as self-rated; it never changes a model score. */
export type SkillRating = { key: string; name: string; canonical_skill_id: string | null; score: number; updated_at: string };
export type SkillRatings = { version: number; ratings: SkillRating[] };
export const skillRatings = (token: string, signal?: AbortSignal) => assessmentApi<SkillRatings>('/skill-ratings', token, undefined, signal);
/** Sets (1–10) or clears (null) one self-rating against the expected workspace version. */
export const rateSkill = (token: string, body: { expected_version: number; name: string; canonical_skill_id: string | null; score: number | null }) =>
 assessmentApi<SkillRatings>('/skill-ratings', token, body);
/** Re-judges one skill after the person added evidence for it; only that skill's evidence reaches the model. */
export type ReevaluatedSkill = { version: number; skill: Pick<EvaluatedSkill, 'name' | 'canonical_skill_id' | 'competence_score' | 'required_score' | 'relevance' | 'explanation' | 'assessed_score' | 'practice_points' | 'next_step'> };
export const reevaluateSkill = (token: string, body: { name: string; canonical_skill_id: string | null }, signal?: AbortSignal) =>
 assessmentApi<ReevaluatedSkill>('/skills/reevaluate', token, body, signal);
type ChatSkill = { name: string; canonical_skill_id: string | null };
/** Re-judges every sub-skill of one goal skill together after the person explained the whole skill; the goal skill's level rolls up from them. */
export type ReevaluatedSkillGroup = { version: number; level_before: number | null; level_after: number | null; required_score: number | null; sub_skills: ReevaluatedSkill['skill'][] };
export const reevaluateSkillGroup = (token: string, body: ChatSkill & { sub_skills: ChatSkill[] }, signal?: AbortSignal) =>
 assessmentApi<ReevaluatedSkillGroup>('/skills/reevaluate-group', token, body, signal);
/** A saved turn of one skill's Skills Helper conversation; `level` marks elo re-judging the skill. */
export type SkillChatEntry = { role: 'person' | 'elo'; text: string; evidence: string | null; level: { before: number | null; after: number | null } | null; created_at: string };
/** The saved conversation about one skill, oldest turn first. */
export const skillChatHistory = (token: string, skill: ChatSkill, signal?: AbortSignal) =>
 assessmentApi<{ turns: SkillChatEntry[] }>(`/skills/chat?${new URLSearchParams(skill.canonical_skill_id ? { name: skill.name, canonical_skill_id: skill.canonical_skill_id } : { name: skill.name })}`, token, undefined, signal);
/** elo's reply; `evidence` is what the person described or explained, to save and re-evaluate, or null. The service saves both turns. */
export type SkillChatReply = { reply: string; evidence: string | null };
export const skillChat = (token: string, body: ChatSkill & { message: string }, signal?: AbortSignal) =>
 assessmentApi<SkillChatReply>('/skills/chat', token, body, signal);
export const ratingKey = (skill: { canonicalId?: string | null; name: string }) => skill.canonicalId || skill.name.trim().toLowerCase();

export type NextStep = { level: number; message: string };
export type SkillLevel = { name: string; canonical_skill_id: string | null; level: number | null; assessed_level?: number | null; practice_points?: number; next_step?: NextStep | null; target?: number | null };

/** Derived by Assessment from the saved result and live source revisions. */
export type GoalRequirementChange = { ref: string; name: string; change: 'added' | 'edited' | 'removed' };
export const refreshGoalRequirements = (token: string, version: number, signal?: AbortSignal) =>
 assessmentApi<{ version: number; result_id: string; refreshed: GoalRequirementChange[] }>('/requirements/refresh', token, { expected_version: version }, signal);

export type EvaluationOperation = {
 id: string; status: 'pending' | 'running' | 'succeeded' | 'failed';
 error?: { code?: string; detail?: string } | null; retry_after?: number | null; tasks: ProgressTask[];
};
export type CurrentEvaluation = {
 evaluation?: EvaluationStatus; version: number; operation: EvaluationOperation | null; result: Evaluation | null; tasks: ProgressTask[];
 stale: boolean; updating?: boolean; skill_refreshing?: boolean; blocked_by?: 'sources_unavailable' | 'inputs_missing' | 'cv_review_required' | 'research_pending' | 'model_unavailable' | 'model_quota' | 'retry_required' | null; ready: boolean; issues: { message: string; href: string; source?: string }[];
};

export type EvaluationStatus = {
 goal_changes?: GoalRequirementChange[];
 freshness: 'missing' | 'current' | 'outdated' | 'unavailable';
 processing: 'idle' | 'evaluating' | 'failed';
 completeness: 'complete' | 'partial' | null;
 evaluated_at: string | null;
 reasons: string[];
};
