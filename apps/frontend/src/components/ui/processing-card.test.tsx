import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { currentTask, failedTaskCount, ProcessingCard, type ProgressTask } from './processing-card';

const research: ProgressTask = { id: 'research', label: 'Research the role', status: 'running', subtasks: [
 { id: 'a', label: 'Interview expectations', status: 'done' },
 { id: 'b', label: 'Career progression', status: 'running' },
 { id: 'c', label: 'Company culture', status: 'pending' },
] };
const tasks: ProgressTask[] = [
 { id: 'read', label: 'Read the job description', status: 'done' },
 { id: 'skills', label: 'Work out the skills needed', status: 'done', detail: '14 skills found' },
 research,
 { id: 'summary', label: 'Prepare your summary', status: 'pending' },
];

describe('ProcessingCard tasks', () => {
 it('lists every task with its state, detail and subtask count', () => {
  render(<ProcessingCard title="Skills needed" tasks={tasks} footer={null} />);
  const list = screen.getByRole('list', { name: 'Skills needed tasks' });
  expect(within(list).getByText('Read the job description').closest('li')).toHaveClass('is-done');
  expect(within(list).getByText('14 skills found')).toBeInTheDocument();
  expect(within(list).getByText('Research the role').closest('li')).toHaveAttribute('aria-current', 'step');
  expect(within(list).getByText('1 of 3')).toBeInTheDocument();
  expect(within(list).getByText('Company culture').closest('li')).toHaveClass('is-pending');
  expect(screen.getByRole('status')).toHaveTextContent('Step 3 of 4: Research the role');
  expect(screen.getByRole('region', { name: 'Skills needed' })).toHaveAttribute('aria-busy', 'true');
 });

 it('marks failures and stops reporting busy', () => {
  const failed: ProgressTask[] = [tasks[0], { ...research, status: 'failed', subtasks: research.subtasks!.map(s => s.id === 'b' ? { ...s, status: 'failed' } : s) }];
  render(<ProcessingCard title="Skills needed" tasks={failed} footer={null} />);
  expect(screen.getByText('Career progression').closest('li')).toHaveClass('is-failed');
  expect(screen.getByRole('status')).toHaveTextContent('A task failed.');
  expect(screen.getByRole('region', { name: 'Skills needed' })).toHaveAttribute('aria-busy', 'false');
  expect(failedTaskCount(failed)).toBe(1);
 });

 it('finds the current step', () => {
  expect(currentTask(tasks)).toMatchObject({ step: 3, total: 4, task: { id: 'research' } });
  expect(currentTask(tasks.map(task => ({ ...task, status: 'done' as const })))).toBeNull();
 });
});
