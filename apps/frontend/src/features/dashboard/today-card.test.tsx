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
