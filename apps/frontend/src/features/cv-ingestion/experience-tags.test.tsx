import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ExperienceList } from './skills-profile-sections';

it('lists goal-relevant skills first', () => {
  render(<ExperienceList id="exp" title="Experience" rows={[{ id: 'a', kind: 'project', when: null, title: 'Elo', description: '', tags: ['LangGraph', 'Docker', 'pytest', 'Vitest'] }]} tagClass={tag => (['Docker', 'pytest'].includes(tag) ? 'is-goal' : undefined)} />);
  const tags = within(screen.getByLabelText('Skills used')).getAllByRole('listitem').map(item => item.textContent);
  expect(tags).toEqual(['Docker', 'pytest', 'LangGraph', 'Vitest']);
});
