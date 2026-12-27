import { describe, expect, it } from 'vitest';
import { checkCustomSkill, isAboutComplete } from './expert-fields';
import type { ExpertForm } from './use-expert-application';

const catalogue = [{ id: 'language.sql', name: 'SQL' }];
const complete: ExpertForm = {
 bio: 'I can help.', qualification: '', name: 'Sam', role: 'Analyst', field: 'Data', organisation: 'Studio', years_experience: '3',
 linkedin_url: 'https://www.linkedin.com/in/sam', skill_ids: ['language.sql'], custom_skills: [], work_email: '', mobile: '',
};

describe('checkCustomSkill', () => {
 it('collapses spacing and accepts one or two words', () => {
  expect(checkCustomSkill('  Prompt   design ', catalogue, [])).toEqual({ value: 'Prompt design' });
  expect(checkCustomSkill('RAG', catalogue, [])).toEqual({ value: 'RAG' });
 });

 it.each(['', '   ', 'Prompt design engineering', '<b>', 'x'.repeat(25)])('rejects %j', text => {
  expect(checkCustomSkill(text, catalogue, []).error).toBeTruthy();
 });

 it('rejects repeats of a custom skill or a listed skill, ignoring case', () => {
  expect(checkCustomSkill('rag', catalogue, ['RAG']).error).toBeTruthy();
  expect(checkCustomSkill('sql', catalogue, []).error).toBeTruthy();
 });
});

describe('isAboutComplete', () => {
 it('needs every field except qualifications, and at least one skill', () => {
  expect(isAboutComplete(complete)).toBe(true);
  expect(isAboutComplete({ ...complete, skill_ids: [], custom_skills: ['RAG'] })).toBe(true);
  expect(isAboutComplete({ ...complete, skill_ids: [] })).toBe(false);
  expect(isAboutComplete({ ...complete, bio: ' ' })).toBe(false);
  expect(isAboutComplete({ ...complete, linkedin_url: 'https://example.com/in/sam' })).toBe(false);
  expect(isAboutComplete({ ...complete, years_experience: '' })).toBe(false);
 });
});
