import type { SkillLevel } from '@/lib/api/assessment';
import { formatLevel } from '@/features/assessment/levels';
import { NextStepNote } from '@/features/assessment/next-step';
import type { SkillLevelInfo } from './types';

export function SkillLevelNote({ level, live }: { level?: SkillLevelInfo | null; live?: SkillLevel }) {
 if (level?.level == null) return null;
 const practised = live?.level != null && (live.practice_points ?? 0) > 0 ? live : null;
 return <div className="cv-level">
  {practised?.level != null && <p><b>{formatLevel(practised.level)} / 10</b> with roadmap practice</p>}
  <p><b>{formatLevel(level.level)} / 10</b>{level.status === 'assumed' ? ' estimated' : ''} from your CV and review. {level.rationale}</p>
  <NextStepNote step={practised ? practised.next_step : level.next_step} points={practised?.practice_points}/>
 </div>;
}
