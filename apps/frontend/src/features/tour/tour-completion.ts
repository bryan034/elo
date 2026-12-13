import { assessmentApi, type CurrentEvaluation } from '@/lib/api/assessment';
import { loadGoal, loadRoadmap, loadSkills } from '@/lib/api/workspace-summary';
import type { TourStepId } from './tour-steps';

type Check = (token: string, signal: AbortSignal) => Promise<boolean>;

export const completedChecks: [TourStepId, Check][] = [
 ['goal', async (token, signal) => !!(await loadGoal(token, signal)).goal],
 ['skills', async (token, signal) => (await loadSkills(token, signal)).total > 0],
 ['evaluation', async (token, signal) => {
  const { result, stale, updating } = await assessmentApi<CurrentEvaluation>('/current', token, undefined, signal);
  return !!result && (!stale || !!updating);
 }],
 ['roadmap', async (token, signal) => !!(await loadRoadmap(token, signal)).planner?.active],
];
