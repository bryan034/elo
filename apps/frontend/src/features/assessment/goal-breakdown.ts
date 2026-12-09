import type { LearningItem, ReviewSkill } from '@/lib/api/career';
import type { Requirement, SubSkillOutcome } from '@/lib/api/assessment';
import { namesSkill } from './levels';

export type ProfileSkillRef = { name: string; canonicalId?: string | null; level?: number | null };

const goalSkillKey = (skill: ReviewSkill) => skill.item_id ?? skill.canonical_skill_id ?? skill.name;
export const goalRatingKey = (skill: ReviewSkill) => `skill:${goalSkillKey(skill)}`;
export const subSkillRatingKey = (skill: ReviewSkill, childId: string) => `sub:${goalSkillKey(skill)}:${childId}`;

export function skillParts(skill: ReviewSkill, goalSkills: ReviewSkill[]): LearningItem[] {
 return (skill.learning_items ?? []).filter((item, index, list) => !namesSkill(goalSkills, { name: item.name })
  && list.findIndex(other => namesSkill([other], { name: item.name })) === index);
}

export function linkedProfileSkills(skill: ReviewSkill, outcome: Requirement | undefined, profile: ProfileSkillRef[]): ProfileSkillRef[] {
 const linked = outcome?.profile_skills ?? [], parts = skill.learning_items ?? [];
 return profile.filter(item => namesSkill([skill], item) || namesSkill(linked, item) || namesSkill(parts, { name: item.name }));
}

type DisplaySubSkill = {
 id: string;
 name: string;
 canonicalId: string | null;
 importance: SubSkillOutcome['importance'];
 level: number | null;
 target: number | null;
 weight: number | null;
 evidence: SubSkillOutcome['profile_skills'];
 explanation?: string;
};

export function goalSubSkills(skill: ReviewSkill, outcome?: Requirement): DisplaySubSkill[] {
 if (outcome?.sub_skills?.length) {
  return outcome.sub_skills.map(item => ({
   id: item.item_id, name: item.name, canonicalId: item.canonical_skill_id, importance: item.importance,
   level: item.demonstrated_score, target: item.required_score, weight: item.weight, evidence: item.profile_skills,
   explanation: skill.sub_skills?.find(goal => goal.item_id === item.item_id)?.competence_target?.explanation,
  }));
 }
 return (skill.sub_skills ?? []).map(item => ({
  id: item.item_id, name: item.name, canonicalId: item.canonical_skill_id, importance: item.importance,
  level: null, target: item.competence_target?.level ?? null, weight: item.weight ?? null, evidence: [],
  explanation: item.competence_target?.explanation,
 }));
}
