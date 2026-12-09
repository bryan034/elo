import { expect, it } from 'vitest';
import { rolledLevel } from './levels';

it('rolls a skill level up from its sub-skills by weight, counting unrated sub-skills as zero', () => {
 expect(rolledLevel([{ level: 8, weight: .5 }, { level: 4, weight: .375 }, { level: null, weight: .125 }])).toBe(5.5);
});

it('weights sub-skills equally when the goal gives no weights, and has no level when none is rated', () => {
 expect(rolledLevel([{ level: 6, weight: null }, { level: 3, weight: null }, { level: null, weight: null }])).toBe(3);
 expect(rolledLevel([{ level: null, weight: .5 }, { level: null, weight: .5 }])).toBeNull();
});
