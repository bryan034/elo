import type { SkillLevel } from '@/lib/api/assessment';

export type LevelStatus = 'ready' | 'getting' | 'build' | 'unrated';
export const LEVEL_LABELS: Record<LevelStatus, string> = { ready: 'Ready', getting: 'Getting there', build: 'To build', unrated: 'Not rated' };
export const LEVEL_COLORS: Record<LevelStatus, string> = { ready: 'var(--mint)', getting: 'var(--ws-amber-bar)', build: 'var(--ws-build)', unrated: 'transparent' };

export function levelStatus(level: number | null | undefined, target: number | null | undefined): LevelStatus {
 if (level == null) return 'unrated';
 const need = target ?? 10;
 return level >= need ? 'ready' : level >= need * 0.7 ? 'getting' : 'build';
}

export const formatLevel = (value: number) => String(Math.round(value * 100) / 100);
export const levelText = (level: number | null | undefined, target: number | null | undefined) => level == null ? (target == null ? 'Not rated' : `Not rated / ${formatLevel(target)}`) : `${formatLevel(level)} / ${formatLevel(target ?? 10)}`;

export function ratingExplanation(text: string) {
 return text.replace(/^elo (?=(?:estimates|set) level )/, 'Pip ')
  .replace(/(?<=\. )elo (?=set level )/, 'Pip ')
  .replace(', so elo kept that level.', ', so Pip kept that level.');
}

const fold = (value: string) => value.trim().toLowerCase();
export function namesSkill(skills: { name: string; canonical_skill_id?: string | null }[], skill: { name: string; canonicalId?: string | null }) {
 return skills.some(item => (skill.canonicalId && item.canonical_skill_id === skill.canonicalId) || fold(item.name) === fold(skill.name));
}
export const skillLevelOf = (levels: SkillLevel[] | null | undefined, skill: { name: string; canonicalId?: string | null }) =>
 levels?.find(item => skill.canonicalId && item.canonical_skill_id === skill.canonicalId) ?? levels?.find(item => fold(item.name) === fold(skill.name));

export function rolledLevel(subSkills: { level: number | null; weight?: number | null }[]) {
 if (!subSkills.some(item => item.level != null)) return null;
 const equal = subSkills.some(item => item.weight == null || item.weight <= 0);
 const weight = (item: { weight?: number | null }) => equal ? 1 : item.weight!;
 const total = subSkills.reduce((sum, item) => sum + weight(item), 0);
 return Math.round(subSkills.reduce((sum, item) => sum + weight(item) * (item.level ?? 0), 0) / total * 100) / 100;
}
