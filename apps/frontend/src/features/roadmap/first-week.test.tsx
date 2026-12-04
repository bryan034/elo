import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { FirstWeek, Operation, PlannedRoadmap, Workspace } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const session = vi.hoisted(() => ({ account: { id: 'owner-one' }, token: 'synthetic-token' }));
const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
vi.mock('@/features/profile/planning-preferences', async original => ({ ...await original<typeof import('@/features/profile/planning-preferences')>(), deviceTimeZone: () => 'Asia/Singapore' }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(),
 assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true } : {
  version: 0, stale: false, result: null, operation: null, ready: true, issues: [],
  evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] },
 }) }));

const generating = { timeout: 6000 };
const firstWeek = (status: FirstWeek['status']): FirstWeek => ({ week_start: '2030-01-07', status, attempts: status === 'failed' ? 2 : 1, outline_id: 'outline-1' });
const brief = { week_start: '2030-01-07', objective: 'Build a first Python endpoint', expected_outcome: 'One endpoint with a passing test', estimated_minutes: 150, milestone_key: 'm1', gap_ids: ['python'], status: 'open' as const,
 items: [{ id: 'b1', title: 'Write the endpoint', plan_ref: 'job:python', step_id: 's1', task_ids: ['t1'], minutes: 90, done_when: 'It responds.' }, { id: 'b2', title: 'Test the endpoint', plan_ref: 'job:python', step_id: 's1', task_ids: ['t2'], minutes: 60, done_when: 'A test passes.' }] };
const unplanned = () => roadmap({ assignments: [] });
const active = (plan: PlannedRoadmap, week: FirstWeek | null, operation: Operation | null = null, version = 1) =>
 workspace({ version, operation, planner: planner({ active: plan, active_review: review(plan), first_week: week, weeks: [brief] }) });

beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); window.localStorage.clear(); });

it('keeps generating across both operations and opens week 1 only when the week agent has planned it', async () => {
 let phase = 0;
 const outlineRunning = workspace({ version: 0, operation: { id: 'outline', status: 'running', stage: 'writing' } });
 const outlineDone = active(unplanned(), firstWeek('queued'), { id: 'outline', status: 'succeeded', stage: 'complete' }, 1);
 const weekDone = active(roadmap(), firstWeek('planned'), { id: 'week', status: 'succeeded', stage: 'complete' }, 3);
 api.mockImplementation(async (path: string) => {
  if (path.startsWith('/workspace')) return [outlineRunning, outlineDone, outlineDone, weekDone][phase];
  if (path === '/progress') {
   phase += 1;
   if (phase === 1) return { version: 1, operation: outlineDone.operation };
   if (phase === 2) return { version: 2, operation: { id: 'week', status: 'running', stage: 'scheduling' } };
   return { version: 3, operation: weekDone.operation };
  }
  return outlineRunning;
 });
 render(<RoadmapPlanner />);
 expect(await screen.findByRole('progressbar', { name: 'Planning each week at a high level' })).toBeVisible();
 await waitFor(() => expect(screen.getByText('Building your first week’s tasks', { selector: 'li' })).toHaveAttribute('aria-current', 'step'), generating);
 expect(screen.getByRole('progressbar', { name: 'Waiting to start week 1' })).toBeVisible();
 expect(screen.queryByRole('navigation', { name: 'Roadmap views' })).toBeNull();
 expect(await screen.findByRole('progressbar', { name: 'Scheduling week 1' }, generating)).toBeVisible();
 expect(screen.queryByRole('navigation', { name: 'Roadmap views' })).toBeNull();
 expect(await screen.findByRole('navigation', { name: 'Roadmap views' }, generating)).toBeVisible();
 expect(screen.queryByRole('region', { name: 'Generating your roadmap' })).toBeNull();
 expect(screen.getAllByText('Write one tested Python endpoint.').length).toBeGreaterThan(0);
 expect(screen.queryByRole('alertdialog')).toBeNull();
}, 20000);

it('keeps polling with a back-off when one progress request fails', async () => {
 let reads = 0;
 const running = workspace({ version: 0, operation: { id: 'outline', status: 'running', stage: 'checking' } });
 const done = active(roadmap(), firstWeek('planned'), { id: 'week', status: 'succeeded', stage: 'complete' }, 2);
 api.mockImplementation(async (path: string) => {
  if (path.startsWith('/workspace')) return reads > 1 ? done : running;
  if (path === '/progress') { reads += 1; if (reads === 1) throw new Error('Connection lost.'); return { version: 2, operation: done.operation }; }
  return running;
 });
 render(<RoadmapPlanner />);
 expect(await screen.findByRole('progressbar', { name: 'Checking your evaluation' })).toBeVisible();
 await waitFor(() => expect(reads).toBe(1), generating);
 expect(screen.queryByRole('alert')).toBeNull();
 expect(await screen.findByRole('navigation', { name: 'Roadmap views' }, { timeout: 8000 })).toBeVisible();
 expect(reads).toBe(2);
}, 20000);

it('opens the roadmap with a dismissible notice and a Plan week 1 brief when the first week failed', async () => {
 const plan = unplanned();
 api.mockImplementation(async () => active(plan, firstWeek('failed')));
 const view = render(<RoadmapPlanner />);
 const dialog = await screen.findByRole('alertdialog', { name: 'Week 1 wasn’t planned' });
 expect(dialog).toHaveTextContent('Week 1 failed to generate. Try again later.');
 expect(screen.queryByRole('region', { name: 'Generating your roadmap' })).toBeNull();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
 expect(screen.queryByRole('alertdialog')).toBeNull();
 const weekBrief = screen.getByRole('region', { name: 'This week’s brief' });
 expect(weekBrief).toHaveTextContent('Build a first Python endpoint');
 expect(weekBrief).toHaveTextContent('One endpoint with a passing test');
 expect(within(weekBrief).getByRole('list', { name: 'What this week covers' })).toHaveTextContent('Write the endpoint1h 30m');
 expect(weekBrief).toHaveTextContent('Total: 2h 30m');
 expect(weekBrief).toHaveTextContent('Detailed tasks are written when you plan this week.');
 fireEvent.click(within(weekBrief).getByRole('button', { name: 'Plan week 1' }));
 await waitFor(() => expect(api.mock.calls.find(call => call[0] === '/planner/weeks/generate')?.[2]).toMatchObject({ week_start: '2030-01-07' }));
 view.unmount();
 render(<RoadmapPlanner />);
 await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('does not show the roadmap generation steps while a later week is being planned', async () => {
 const planningLaterWeek = active(roadmap(), firstWeek('planned'), { id: 'week-3', status: 'running', stage: 'writing', kind: 'week_generate' }, 4);
 api.mockImplementation(async (path: string) => path === '/progress' ? { version: 4, operation: planningLaterWeek.operation } : planningLaterWeek);
 render(<RoadmapPlanner />);
 expect(await screen.findByRole('navigation', { name: 'Roadmap views' })).toBeVisible();
 expect(screen.queryByRole('region', { name: 'Generating your roadmap' })).toBeNull();
});
