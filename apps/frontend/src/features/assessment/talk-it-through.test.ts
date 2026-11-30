import { describe, expect, it } from 'vitest';
import { ratingReason } from './talk-it-through';
import { formatLevel, levelText, skillLevelOf } from './levels';

const count = (value: string) => value.trim().split(/\s+/).length;
describe('ratingReason', () => {
 it('says when there is nothing to rate from', () => {
  expect(ratingReason({ name: 'SQL', level: null, sources: [] })).toBe('I couldn’t find enough in your CV to rate this.');
 });
 it('names up to two sources and stays under 20 words', () => {
  expect(ratingReason({ name: 'SQL', level: 4, sources: ['Reporting API', 'Cafe sales'] })).toBe('Rated 4 out of 10 based on Reporting API and Cafe sales.');
  expect(ratingReason({ name: 'SQL', level: 4.25, sources: ['Reporting API'] })).toBe('Rated 4.25 out of 10 based on Reporting API.');
  const long = ratingReason({ name: 'SQL', level: 4, sources: ['one two three four five six seven eight nine ten eleven twelve thirteen fourteen', 'x'] });
  expect(count(long)).toBeLessThan(20);
 });
 it('falls back to the CV and review answers', () => {
  expect(ratingReason({ name: 'SQL', level: 4 })).toBe('Rated 4 out of 10 based on your CV and review answers.');
 });
});

it('keeps the goal target beside an unrated level', () => {
 expect(levelText(null, 8)).toBe('Not rated / 8');
 expect(levelText(undefined, null)).toBe('Not rated');
 expect(levelText(4, 8)).toBe('4 / 8');
 expect(levelText(5.85, 8)).toBe('5.85 / 8');
});

it.each([[5, '5'], [5.5, '5.5'], [5.85, '5.85'], [5.10, '5.1'], [6.999, '7'], [0.1 + 0.2, '0.3'], [10, '10']])('writes the level %s as %s', (level, text) => {
 expect(formatLevel(level)).toBe(text);
});

it('finds a live level by identity before name', () => {
 const levels = [{ name: 'Python', canonical_skill_id: 'python-2', level: 2 }, { name: 'Python 3', canonical_skill_id: 'python', level: 5.5 }];
 expect(skillLevelOf(levels, { name: 'Python', canonicalId: 'python' })?.level).toBe(5.5);
 expect(skillLevelOf(levels, { name: ' python ' })?.level).toBe(2);
 expect(skillLevelOf(levels, { name: 'SQL' })).toBeUndefined();
 expect(skillLevelOf(null, { name: 'Python' })).toBeUndefined();
});
