import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Workspace } from '@/features/roadmap/types';
import type { HomeSession } from './home-data';
import { TodayCard } from './home';

const { roadmapApi } = vi.hoisted(() => ({ roadmapApi: vi.fn() }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'synthetic' }) }));
vi.mock('@/features/assessment/comparison', () => ({ announceInputsChanged: vi.fn() }));

it('keeps completion, undo and retries scoped to the selected study session', async () => {
  const date = '2030-01-09';
  const workspace = { version: 3, planner: { active: {}, runway: { resolved: { today: date } } } } as Workspace;
  const reload = vi.fn();
  const props = { section: { status: 'ready' as const, data: workspace }, retry: vi.fn(), workspace, reload, show: vi.fn() };
  const sessions: HomeSession[] = ['first', 'second'].map(id => ({
    id, title: id, date, minutes: 30, taskId: 'split', done: false, skills: [], instructions: '', criterion: '',
    startTime: null, missed: false, completedAt: null, milestoneKey: null,
  }));
  roadmapApi.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({});
  const card = render(<TodayCard {...props} sessions={sessions}/>);
  const click = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
  click('first');
  await screen.findByRole('alert');
  click('second');
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  card.rerender(<TodayCard {...props} sessions={[sessions[0], { ...sessions[1], done: true }]}/>);
  click('second');
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  const commands = roadmapApi.mock.calls.map(([, , body]) => body);
  expect(commands.map(body => [body.task_id, body.session_id, body.status])).toEqual([
    ['split', 'first', 'completed'], ['split', 'second', 'completed'], ['split', 'second', 'not_started'],
  ]);
  expect(new Set(commands.map(body => body.mutation_id)).size).toBe(3);
});

it('checks tasks immediately and saves queued changes against the latest roadmap version', async () => {
  const date = '2030-01-09';
  const workspace = { version: 3, planner: { active: {}, runway: { resolved: { today: date } } } } as Workspace;
  const sessions: HomeSession[] = ['first', 'second'].map(id => ({
    id, taskId: id, title: id, date, done: false, minutes: 15, skills: [],
    instructions: '', criterion: '', startTime: null, missed: false, completedAt: null, milestoneKey: null,
  }));
  let release!: (value: Workspace) => void;
  roadmapApi.mockClear().mockReturnValueOnce(new Promise(resolve => { release = resolve; })).mockResolvedValueOnce({ ...workspace, version: 5 });
  const reload = vi.fn();
  render(<TodayCard section={{ status: 'ready', data: workspace }} workspace={workspace} sessions={sessions} show={vi.fn()} reload={reload} retry={vi.fn()}/>);
  const [first, second] = screen.getAllByRole('checkbox');
  expect(screen.getByRole('link', { name: /first/ })).toHaveAttribute('href', '/roadmap?view=day&date=2030-01-09&task=first');
  fireEvent.click(first);
  expect(first).toBeChecked();
  expect(first).toBeDisabled();
  expect(second).toBeEnabled();
  fireEvent.click(second);
  expect(second).toBeChecked();
  await waitFor(() => expect(roadmapApi).toHaveBeenCalledTimes(1));
  release({ ...workspace, version: 4 });
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  expect(roadmapApi.mock.calls.map(([, , body]) => body.expected_version)).toEqual([3, 4]);
});
