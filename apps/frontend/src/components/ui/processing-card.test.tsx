import { fireEvent, render, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentRunSpans, currentTask, serverSpans, failedTaskCount, formatElapsed, nextSpans, ProcessingCard, type ProgressTask } from './processing-card';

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
  expect(within(list).queryByText('Company culture')).not.toBeInTheDocument();
  fireEvent.click(within(list).getByRole('button', { name: /1 of 3/ }));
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

 it('folds every section by default and lets the user toggle each', () => {
  const finished: ProgressTask = { ...research, status: 'done', subtasks: research.subtasks!.map(s => ({ ...s, status: 'done' as const })) };
  render(<ProcessingCard title="Skills needed" tasks={[finished, { ...research, id: 'live' }]} footer={null} />);
  const toggles = screen.getAllByRole('button', { name: /of 3/ });
  expect(toggles[0]).toHaveAttribute('aria-expanded', 'false');
  expect(toggles[1]).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Company culture')).not.toBeInTheDocument();
  fireEvent.click(toggles[1]);
  expect(toggles[1]).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getAllByText('Company culture')).toHaveLength(1);
  fireEvent.click(toggles[0]);
  expect(screen.getAllByText('Company culture')).toHaveLength(2);
  fireEvent.click(toggles[1]);
  expect(toggles[1]).toHaveAttribute('aria-expanded', 'false');
 });

 it('keeps a section with a failed subtask open', () => {
  const failed: ProgressTask = { ...research, status: 'done', subtasks: [{ id: 'x', label: 'Broken step', status: 'failed' }] };
  render(<ProcessingCard title="Skills needed" tasks={[failed]} footer={null} />);
  expect(screen.getByRole('button', { name: /of 1/ })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Broken step')).toBeInTheDocument();
 });
});

describe('ProcessingCard timers', () => {
 beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(new Date('2026-12-08T04:00:00Z')); });
 afterEach(() => { vi.useRealTimers(); localStorage.clear(); });
 const step = (status: ProgressTask['status'], other: ProgressTask['status'] = 'pending'): ProgressTask[] => [
  { id: 'one', label: 'First step', status }, { id: 'two', label: 'Second step', status: other }];

 it('counts up beside the title and the running task, then freezes each finished task', () => {
  const { rerender } = render(<ProcessingCard title="Timers" tasks={step('running')} estimateMinutes={7} />);
  expect(screen.getByText('Estimated time about 7 min')).toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(65_000); });
  const first = screen.getByText('First step').closest('li')!;
  expect(within(first).getByText('1m 5s')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Timers/ })).toHaveTextContent('1m 5s');
  rerender(<ProcessingCard title="Timers" tasks={step('done', 'running')} estimateMinutes={7} />);
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(within(first).getByText('1m 5s')).toBeInTheDocument();
  expect(within(screen.getByText('Second step').closest('li')!).getByText('0m 10s')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Timers/ })).toHaveTextContent('1m 15s');
  rerender(<ProcessingCard title="Timers" tasks={step('done', 'done')} estimateMinutes={7} />);
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByRole('heading', { name: /Timers/ })).toHaveTextContent('1m 15s');
  expect(screen.queryByText(/Estimated time/)).toBeNull();
 });

 it('shows the backend times from the first paint, including time spent away from the screen', () => {
  const tasks: ProgressTask[] = [
   { id: 'one', label: 'First step', status: 'done', started_at: '2026-12-08T03:57:00Z', finished_at: '2026-12-08T03:58:30Z' },
   { id: 'two', label: 'Second step', status: 'running', started_at: '2026-12-08T03:58:30Z' }];
  render(<ProcessingCard title="Timers" tasks={tasks} />);
  expect(within(screen.getByText('First step').closest('li')!).getByText('1m 30s')).toBeInTheDocument();
  expect(within(screen.getByText('Second step').closest('li')!).getByText('1m 30s')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Timers/ })).toHaveTextContent('3m 0s');
  act(() => { vi.advanceTimersByTime(5_000); });
  expect(screen.getByRole('heading', { name: /Timers/ })).toHaveTextContent('3m 5s');
 });

 it('reads backend spans and ignores tasks without them', () => {
  expect(serverSpans([
   { id: 'a', label: 'A', status: 'done', started_at: '2026-12-08T04:00:00Z', finished_at: '2026-12-08T04:01:00Z' },
   { id: 'b', label: 'B', status: 'running', started_at: '2026-12-08T04:01:00Z' },
   { id: 'c', label: 'C', status: 'pending' }])).toEqual({
   a: { start: Date.parse('2026-12-08T04:00:00Z'), end: Date.parse('2026-12-08T04:01:00Z') },
   b: { start: Date.parse('2026-12-08T04:01:00Z') }});
 });

 it('keeps start times across a reload and restarts a task that runs again', () => {
  const seen = new Set<string>();
  const started = nextSpans({}, step('running'), seen, 1_000);
  expect(nextSpans(started, step('running'), seen, 5_000)).toEqual({ one: { start: 1_000 } });
  const finished = nextSpans(started, step('done'), seen, 9_000);
  expect(finished.one).toEqual({ start: 1_000, end: 9_000 });
  expect(nextSpans(finished, step('running'), seen, 20_000).one).toEqual({ start: 20_000 });
  expect(nextSpans(finished, step('done', 'done'), seen, 12_000).two).toEqual({ start: 9_000, end: 12_000 });
  expect(formatElapsed(125_400)).toBe('2m 5s');
 });

 it('clears stored times once every task is done, so the next run starts from zero', () => {
  const { rerender, unmount } = render(<ProcessingCard title="Timers" tasks={step('running')} />);
  act(() => { vi.advanceTimersByTime(40_000); });
  rerender(<ProcessingCard title="Timers" tasks={step('done', 'done')} />);
  expect(localStorage.getItem('elo:processing-times:Timers')).toBeNull();
  unmount();
  act(() => { vi.advanceTimersByTime(3_600_000); });
  render(<ProcessingCard title="Timers" tasks={step('running')} />);
  expect(within(screen.getByRole('heading', { name: /Timers/ })).getByText('0m 0s')).toBeInTheDocument();
 });

 it('drops times left over from an earlier run', () => {
  const old = { one: { start: 1_000, end: 5_000 }, two: { start: 5_000, end: 9_000 } };
  expect(currentRunSpans(old, step('done', 'running'), {})).toEqual({});
  expect(currentRunSpans({ one: { start: 1_000 } }, step('running'), { one: { start: 50_000 } })).toEqual({});
  expect(currentRunSpans({ one: { start: 60_000, end: 70_000 } }, step('done', 'running'), { two: { start: 50_000 } })).toEqual({ one: { start: 60_000, end: 70_000 } });
 });

 it('does not show a stale total from a run that finished while away', () => {
  localStorage.setItem('elo:processing-times:Timers', JSON.stringify({ one: { start: Date.now() - 3_600_000, end: Date.now() - 3_500_000 }, two: { start: Date.now() - 3_500_000, end: Date.now() - 3_400_000 } }));
  render(<ProcessingCard title="Timers" tasks={step('done', 'running')} />);
  expect(within(screen.getByRole('heading', { name: /Timers/ })).getByText('0m 0s')).toBeInTheDocument();
 });
});

describe('ProcessingCard retry', () => {
 const failedTasks: ProgressTask[] = [
  { id: 'read', label: 'Read the job description', status: 'done' },
  { id: 'skills', label: 'Work out the skills needed', status: 'failed' },
  { id: 'summary', label: 'Prepare your summary', status: 'pending' },
 ];

 it('puts a Retry button on the failed step only and calls onRetry', () => {
  const onRetry = vi.fn();
  render(<ProcessingCard title="Skills needed" tasks={failedTasks} retry={{ onRetry }} />);
  expect(screen.getAllByRole('button', { name: /^Retry/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Retry: Work out the skills needed' }));
  expect(onRetry).toHaveBeenCalledOnce();
 });

 it('shows no Retry button when nothing failed or no retry is given', () => {
  const { rerender } = render(<ProcessingCard title="Skills needed" tasks={tasks} retry={{ onRetry: vi.fn() }} />);
  expect(screen.queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument();
  rerender(<ProcessingCard title="Skills needed" tasks={failedTasks} />);
  expect(screen.queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument();
 });

 it('honours a custom label and disabled state', () => {
  render(<ProcessingCard title="Skills needed" tasks={failedTasks} retry={{ onRetry: vi.fn(), disabled: true, label: 'Retry research' }} />);
  expect(screen.getByRole('button', { name: 'Retry research: Work out the skills needed' })).toBeDisabled();
 });
});
