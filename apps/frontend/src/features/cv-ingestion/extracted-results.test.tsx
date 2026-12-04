import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExtractedResults } from './extracted-results';
import { savedCv } from '../../../tests/fixtures/cv';
import type { CvDetail } from './types';

function reviewedCv(): CvDetail {
 const base = savedCv('cv-results');
 const project = base.items[0];
 const skill = (id: string, name: string, itemIds: string[]) => ({ ...base.skills[0], skill_id: id, name, item_ids: itemIds });
 return {
  ...base, display_name: 'Synthetic Resume',
  skill_groups: { Python: 'Technical coding', Excel: 'Business and finance', 'Agentic AI': 'AI and ML' },
  skill_subgroups: { Python: 'Languages' },
  items: [
   { ...project, skill_ids: ['python', 'excel'], start_date: '2026-06', end_date: '2026-08' },
   { ...project, id: 'work-1', kind: 'experience', title: 'Analyst at Synthetic Co', description: 'Built models.', skill_ids: ['excel'], start_date: '2025', ongoing: true },
   { ...project, id: 'skipped-1', kind: 'project', title: 'Side project', description: 'Built an app.', skill_ids: ['react'] },
   { ...base.items[1], id: 'removed-skill', title: 'Tableau', removed: true },
  ],
  skills: [skill('python', 'Python', [project.id]), skill('excel', 'Excel', [project.id, 'work-1']), skill('agentic', 'Agentic AI', ['work-1']), skill('react', 'React', ['skipped-1'])],
  clarifications: [{ id: 'q1', item_id: 'skipped-1', status: 'skipped' } as CvDetail['clarifications'][number], { id: 'q2', item_id: project.id, status: 'answered' } as CvDetail['clarifications'][number]],
  review_summary: { answered_questions: 1, experiences: 3, skills_added: 1, skills_corrected: 1, skills_removed: 1, added_skill_ids: ['agentic'], skill_notes: { python: 'Level corrected: scripts, not production code.' } },
 };
}

describe('ExtractedResults', () => {
 it('summarises what Pip read and what the review changed', () => {
  render(<ExtractedResults cv={reviewedCv()} onBack={vi.fn()} />);
  expect(screen.getByRole('heading', { name: 'Extracted results' })).toBeInTheDocument();
  expect(screen.getByText(/Synthetic Resume/)).toBeInTheDocument();
  expect(screen.getByText(/Your review added 1 and removed 1/)).toBeInTheDocument();
  expect(screen.getByText(/You answered 1 question and skipped 1/)).toBeInTheDocument();
  expect(screen.queryByText(/·/)).toBeNull();
 });

 it('marks skills added, removed and from skipped topics, and explains the selected one', () => {
  render(<ExtractedResults cv={reviewedCv()} onBack={vi.fn()} />);
  const skills = screen.getByRole('region', { name: 'Your skills' });
  expect(within(skills).getByRole('button', { name: /^Agentic AI, .*added in review/ })).toHaveClass('is-add');
  expect(within(skills).getByRole('button', { name: 'Tableau, removed in review' })).toHaveClass('is-rem');
  expect(within(skills).getByRole('button', { name: /^React,/ })).toHaveClass('is-skip');
  expect(screen.queryByRole('group', { name: 'Sort skills by' })).toBeNull();
  let detail = screen.getByRole('complementary');
  expect(within(detail).getByRole('heading', { name: 'Python' })).toBeInTheDocument();
  expect(within(detail).getByText('Level corrected: scripts, not production code.')).toBeInTheDocument();
  expect(within(detail).getByText('Team dashboard').closest('li')).toHaveTextContent(/^Team dashboard2026$/);
  fireEvent.click(within(skills).getByRole('button', { name: 'Tableau, removed in review' }));
  detail = screen.getByRole('complementary');
  expect(within(detail).getByRole('heading', { name: 'Tableau' })).toBeInTheDocument();
  expect(within(detail).getByText('Removed after your answers.')).toBeInTheDocument();
 });

 it('shows the selected skill’s level, why it was given and what the next level expects', () => {
  const cv = reviewedCv();
  cv.skills[0] = { ...cv.skills[0], skill_level: { level: 5.5, status: 'rated', rationale: 'You explained how generators work.', source: 'review', evidence: [], next_step: { level: 6, message: 'Explain the trade-offs between approaches.' } } };
  render(<ExtractedResults cv={cv} onBack={vi.fn()} />);
  const detail = screen.getByRole('complementary', { name: 'Python' });
  expect(within(detail).getByText('5.5 / 10').closest('p')).toHaveTextContent('5.5 / 10 from your CV and review. You explained how generators work.');
  expect(within(detail).getByText('To reach 6:').closest('p')).toHaveTextContent('To reach 6: Explain the trade-offs between approaches.');
  expect(screen.getByRole('button', { name: /^Python, level 5\.5 out of 10/ })).toHaveTextContent('Python5.5');
  fireEvent.click(screen.getByRole('button', { name: /^Excel,/ }));
  expect(screen.queryByText('To reach 6:')).not.toBeInTheDocument();
 });

 it('shows the practice points and the next step for the new level alongside the CV rationale', () => {
  const cv = reviewedCv();
  cv.skills[0] = { ...cv.skills[0], canonical_skill_id: 'python', skill_level: { level: 5.9, status: 'rated', rationale: 'You explained how generators work.', source: 'review', evidence: [], next_step: { level: 6, message: 'Explain generators and iterators.' } } };
  render(<ExtractedResults cv={cv} skillLevels={[{ name: 'Python 3', canonical_skill_id: 'python', level: 6.15, assessed_level: 5.9, practice_points: 0.25, next_step: { level: 7, message: 'Explain how descriptors and decorators work.' } }]} onBack={vi.fn()} />);
  const detail = within(screen.getByRole('complementary', { name: 'Python' }));
  expect(detail.getByText('6.15 / 10')).toBeVisible();
  expect(detail.getByText('+0.25 from completed roadmap tasks')).toBeVisible();
  expect(detail.getByText('To reach 7:').closest('p')).toHaveTextContent('Explain how descriptors and decorators work.');
  expect(detail.getByText(/You explained how generators work/)).toBeVisible();
  expect(detail.queryByText('To reach 6:')).not.toBeInTheDocument();
 });

 it('lists experiences one line each, starting on work, with an honest review status', () => {
  const cv = reviewedCv();
  cv.items[1] = { ...cv.items[1], description: 'Built models. Then wrote a long report about them for the board.' };
  cv.items.push({ ...cv.items[0], id: 'project-2', title: 'Unreviewed project', skill_ids: [] });
  render(<ExtractedResults cv={cv} onBack={vi.fn()} />);
  const section = screen.getByRole('region', { name: 'Experiences found in your CV' });
  expect(within(section).getByRole('button', { name: /Work and internships/ })).toHaveAttribute('aria-pressed', 'true');
  expect(within(section).getByText('2025 – present')).toBeInTheDocument();
  expect(within(section).getByText('Built models.')).toBeInTheDocument();
  expect(within(section).queryByText('Side project')).toBeNull();
  expect(within(section).getByText('Not reviewed')).toBeInTheDocument();
  fireEvent.click(within(section).getByRole('button', { name: /Projects/ }));
  const row = (name: string) => within(section).getByRole('heading', { name }).closest('li')!;
  expect(within(row('Team dashboard')).getByText('Reviewed')).toBeInTheDocument();
  expect(within(row('Side project')).getByText('Skipped review')).toBeInTheDocument();
  expect(within(row('Unreviewed project')).getByText('Not reviewed')).toBeInTheDocument();
  expect(within(row('Team dashboard')).getByRole('list', { name: 'Skills used' })).toHaveTextContent('PythonExcel');
 });

 it('returns to the Skills Profile and offers no editing', () => {
  const back = vi.fn();
  render(<ExtractedResults cv={reviewedCv()} onBack={back} />);
  fireEvent.click(screen.getByRole('button', { name: 'Skills Profile' }));
  expect(back).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Edit|Save/ })).toBeNull();
 });
});
