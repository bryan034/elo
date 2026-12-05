import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { ClosingPlan, PlannedRoadmap, Workspace } from './types';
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

const python: ClosingPlan = { ref: 'job:python', kind: 'job_skill', name: 'Python', canonical_skill_id: null, priority: 1, input_hash: 'plan-hash',
 baseline: { level: 2, summary: 'Scripts only, no tested services.' }, target: { level: 6, summary: 'Builds tested HTTP services.' },
 steps: [
  { id: 's1', title: 'Build an endpoint', done_when: 'An endpoint test passes.', diagnostic: false, level_after: 4, proves_example: 'A tested /health endpoint', tasks: [{ id: 't1', title: 'Write the endpoint', detail: null, est_minutes: 60 }] },
  { id: 's2', title: 'Add validation', done_when: 'Bad input is rejected.', diagnostic: false, level_after: 6, proves_example: null, tasks: [{ id: 't3', title: 'Validate request bodies', detail: null, est_minutes: 45 }] },
 ] };
const systemDesign: ClosingPlan = { ref: 'interview:system-design', kind: 'interview_preparation', name: 'System design round', canonical_skill_id: null, priority: 2, input_hash: 'plan-hash',
 baseline: { level: null, summary: 'No design interviews yet.' }, target: { level: null, summary: 'Explain trade-offs within 45 minutes.' },
 steps: [{ id: 'd1', title: 'Practise one design', done_when: 'You talk through a design end to end.', diagnostic: false, level_after: null, proves_example: null, tasks: [{ id: 'd1t', title: 'Design a URL shortener', detail: null, est_minutes: 60 }] }] };
const task = (id: string, title: string, extra: object) => ({ id, title, instructions: title, completion_outcome: 'Done.', estimated_minutes: 60, milestone_key: 'm1', status: 'not_started' as const, schedule: [], ...extra });

function plan(): PlannedRoadmap {
 const base = roadmap(); const first = base.assignments[0];
 return roadmap({
  gaps: [...base.gaps, { id: 'design', name: 'System design round', requirement_ref: 'interview:system-design', source: 'stated', inference_reason: null, status: 'confirmed_gap', priority: 3, plan_impact: 'material', resolution: null, confirmation_question: null, rationale: 'Part of the interview.' }],
  milestones: [{ ...base.milestones[0], gap_ids: ['python', 'design'] }],
  closing_plans: [python, systemDesign], roadmap_assessment_id: 'roadmap-assessment-1',
  assignments: [first, { ...first, id: 'a2', key: 'a2', date: '2030-01-11', start_time: '18:00', task: 'Read the validation guide.' }],
  editable_tasks: [
   task('a1', 'Write one tested Python endpoint.', { plan_ref: 'job:python', step_id: 's1', brief_item_id: 'b1' }),
   task('done-1', 'Set up the project.', { plan_ref: 'job:python', step_id: 's1', status: 'completed' }),
   task('a2', 'Read the validation guide.', { label: 'Validation reading' }),
  ],
 });
}
function state(): Workspace {
 const value = plan();
 const result = workspace({ planner: planner({ active: value, active_review: review(value), weeks: [{ week_start: '2030-01-07', objective: 'Build a first endpoint', expected_outcome: 'A passing test', estimated_minutes: 120, milestone_key: 'm1', gap_ids: ['python'], status: 'planned',
  items: [{ id: 'b1', title: 'Write the endpoint', plan_ref: 'job:python', step_id: 's1', task_ids: ['t1'], minutes: 60, done_when: 'It responds.' }] },
  { week_start: '2030-01-14', objective: 'Validate every request', expected_outcome: 'Bad input is rejected with clear errors', estimated_minutes: 200, milestone_key: 'm1', gap_ids: ['python'], status: 'projected', planner_notes: 'Keep it light after week 1.',
   items: [{ id: 'b2', title: 'Add validation', plan_ref: 'job:python', step_id: 's2', task_ids: ['t3'], minutes: 45, done_when: 'Bad input is rejected.' }, { id: 'b3', title: 'Practise one design', plan_ref: 'interview:system-design', step_id: 'd1', task_ids: ['d1t'], minutes: 60, done_when: 'You talk it through.' }] }] }) });
 result.context.skill_levels = [{ name: 'Python', canonical_skill_id: null, level: 3 }];
 return result;
}
const open = async (address: string) => { window.history.replaceState({}, '', address); api.mockImplementation(async () => state()); render(<RoadmapPlanner />); await screen.findByRole('navigation', { name: 'Roadmap views' }); };
beforeEach(() => { api.mockReset(); window.localStorage.clear(); });

it('shows each milestone gap’s closing plan with levels, both summaries, ordered steps and the current step', async () => {
 await open('/roadmap?view=milestones');
 const card = screen.getByRole('region', { name: 'How to close Python' });
 expect(card).toHaveTextContent('Job skill');
 expect(card).toHaveTextContent('Baseline 2 → target 6 · now 3');
 expect(within(card).getByRole('progressbar', { name: 'Python: 0 of 2 steps done' })).toBeVisible();
 expect(card).toHaveTextContent('Where you startScripts only, no tested services.');
 expect(card).toHaveTextContent('What the role expectsBuilds tested HTTP services.');
 const steps = within(card).getAllByRole('listitem').filter(item => item.classList.contains('rv-plan-step'));
 expect(steps.map(step => step.querySelector('strong')?.textContent)).toEqual(['Step 1: Build an endpoint', 'Step 2: Add validation']);
 expect(steps[0]).toHaveAttribute('aria-current', 'step');
 expect(steps[0]).toHaveTextContent('Done when: An endpoint test passes.');
 expect(steps[0]).toHaveTextContent('→ L4');
 expect(steps[0]).toHaveTextContent('Proves: A tested /health endpoint');
 const firstTasks = within(steps[0]).getByRole('list', { name: 'Tasks for step 1' });
 expect(firstTasks).toHaveTextContent('Write one tested Python endpoint., not done');
 expect(firstTasks).toHaveTextContent('Set up the project., done');
 expect(within(steps[1]).getByRole('list', { name: 'Tasks for step 2' })).toHaveTextContent('Validate request bodies45m · not scheduled yet');
 expect(steps[1]).not.toHaveAttribute('aria-current');
 const interview = screen.getByRole('region', { name: 'How to close System design round' });
 expect(interview).toHaveTextContent('Interview prep');
 expect(interview).toHaveTextContent('Baseline unrated → target unrated');
 expect(interview).not.toHaveTextContent('now');
 expect(interview).toHaveTextContent('What the round expectsExplain trade-offs within 45 minutes.');
});

it('no longer asks gap confirmation questions', async () => {
 await open('/roadmap?view=milestones');
 expect(screen.queryByText('Questions from Pip')).toBeNull();
 expect(screen.queryByText('Have you run a service in Docker?')).toBeNull();
 expect(api.mock.calls.some(call => call[0] === '/planner/confirmations')).toBe(false);
});

it('groups a planned week’s tasks by brief item, falling back to the task label', async () => {
 await open('/roadmap?view=week&date=2030-01-09');
 const weekPlan = screen.getByRole('region', { name: 'This week’s plan' });
 expect(within(weekPlan).getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual(['Write the endpoint', 'Validation reading']);
 expect(within(weekPlan).getByRole('group', { name: 'Write the endpoint' })).toHaveTextContent('Write one tested Python endpoint.');
 expect(within(weekPlan).getByRole('group', { name: 'Validation reading' })).toHaveTextContent('Read the validation guide.');
 expect(screen.queryByText('Detailed tasks are written when you plan this week.')).toBeNull();
});

it('shows where an opened task comes from, and nothing for a task outside the closing plans', async () => {
 await open('/roadmap?view=week&date=2030-01-09');
 fireEvent.click(screen.getByRole('button', { name: /^Write one tested Python endpoint\., 19:00/ }));
 const details = screen.getByRole('region', { name: 'Write one tested Python endpoint.' });
 expect(details).toHaveTextContent('FromPython · Step 1 of 2, Build an endpointBaseline 2 → target 6');
 fireEvent.click(screen.getByRole('button', { name: /^Read the validation guide\., 18:00/ }));
 expect(screen.getByRole('region', { name: 'Read the validation guide.' })).not.toHaveTextContent('From');
});

it('shows where a task comes from in its dialog on Today', async () => {
 await open('/roadmap?view=day&date=2030-01-09');
 fireEvent.click(screen.getByRole('button', { name: 'Write one tested Python endpoint.' }));
 expect(screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' })).toHaveTextContent('Python · Step 1 of 2, Build an endpoint · Baseline 2 → target 6');
});

it('shows the brief for a week whose tasks are not written yet', async () => {
 await open('/roadmap?view=week&date=2030-01-15');
 const brief = screen.getByRole('region', { name: 'This week’s brief' });
 expect(brief).toHaveTextContent('Validate every request');
 expect(brief).toHaveTextContent('Expected outcomeBad input is rejected with clear errors');
 expect(within(brief).getByRole('list', { name: 'What this week covers' }).textContent).toBe('Add validation45mPractise one design1h');
 expect(brief).toHaveTextContent('Total: 1h 45m');
 expect(brief).toHaveTextContent('Detailed tasks are written when you plan this week.');
 expect(within(brief).queryByRole('button')).toBeNull();
 expect(screen.queryByRole('region', { name: 'This week’s plan' })).toBeNull();
});
