import type { PlannerConfig, Runway } from './types';

export type PlanField = 'start_date' | 'target_date' | 'interview_date' | 'weekly_minutes' | 'blocks' | 'learning_focus' | 'blackouts';

const targetIssues = ['missing_target', 'target_before_start', 'target_elapsed', 'runway_too_long'];

export function emptyPlanFields(config: PlannerConfig, runway: Runway | null): PlanField[] {
 const issues = new Set(runway?.issues.map(issue => issue.code));
 const empty: Record<PlanField, boolean> = {
  start_date: issues.has('start_in_past'),
  target_date: runway ? targetIssues.some(code => issues.has(code)) : !config.target_date && !config.duration,
  interview_date: !config.interview_date && !config.interview_date_unsure,
  weekly_minutes: !config.weekly_minutes,
  blocks: !config.blocks.length,
  learning_focus: !config.learning_focus.length && !config.learning_topics?.length && !config.learning_notes.trim(),
  blackouts: !config.blackouts.length,
 };
 return (Object.keys(empty) as PlanField[]).filter(field => empty[field]);
}

export const SESSION_LENGTH_PRESETS = [30, 45, 60, 90, 120];
