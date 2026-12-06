import { expect, it } from 'vitest';
import type { ReviewSkill } from '@/lib/api/career';
import { goalSubSkills } from './goal-breakdown';

it('preserves goal weights and unrated levels before Evaluation', () => {
 const skill: ReviewSkill = {
  name: 'SQL', category: 'Technical', priority: 'required', origin: 'employer',
  sub_skills: [
   { item_id: 'joins', name: 'Joins', canonical_skill_id: null, importance: 'essential', weight: .75 },
   { item_id: 'indexes', name: 'Indexes', canonical_skill_id: null, importance: 'supporting', weight: .25 },
  ],
 };

 expect(goalSubSkills(skill).map(({ id, level, weight }) => ({ id, level, weight }))).toEqual([
  { id: 'joins', level: null, weight: .75 },
  { id: 'indexes', level: null, weight: .25 },
 ]);
});
