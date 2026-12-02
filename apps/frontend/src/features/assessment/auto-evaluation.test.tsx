import { render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AutoEvaluation, resetAutomaticEvaluations } from './auto-evaluation';
import { assessmentApi } from '@/lib/api/assessment';

const path = vi.hoisted(() => ({ current: '/jobs' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.current }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'synthetic' }) }));
vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn()}));
const api = vi.mocked(assessmentApi);

const before = {cv_id: 'cv-old', goal_id: 'goal-1', goal_version: 2};
const result = {input_hash: 'old-hash', inputs: before, job_skill_gaps: [], groups: [], priorities: []};
const context = {ready: true, model_available: true, cv_reviewed: true, research_pending: false, input_hash: 'new-hash',
 goal: {role: 'Synthetic Analyst', target_type: 'specific_job'}, cv: {name: 'Synthetic CV v2'}, inputs: {...before, cv_id: 'cv-new'}};
function serve({ctx = {}, value = {}} = {}) {
 api.mockImplementation(async path => path === '/context' ? {...context, ...ctx} : path === '/operation' ? {retry_request: null}
  : {version: 4, stale: true, result, operation: null, ready: true, issues: [], ...value});
}
beforeEach(() => { vi.resetAllMocks(); resetAutomaticEvaluations(); path.current = '/jobs'; serve(); });

const started = () => api.mock.calls.filter(call => call[0] === '');
const contextRead = () => waitFor(() => expect(api).toHaveBeenCalledWith('/context', 'synthetic', undefined, expect.anything()));

it.each(['/cv', '/career-goal'])('updates the evaluation on its own on %s after the CV or goal changed', async current => {
 path.current = current;
 const {container} = render(<AutoEvaluation/>);
 await waitFor(() => expect(started()).toHaveLength(1));
 expect(started()[0][2]).toMatchObject({expected_version: 4, allow_partial: true});
 expect(container).toBeEmptyDOMElement();
});

it('runs the first evaluation on its own once skills and goal are ready', async () => {
 path.current = '/career-goal';
 serve({value: {stale: false, result: null}});
 render(<AutoEvaluation/>);
 await waitFor(() => expect(started()).toHaveLength(1));
});

it('shows nothing and starts nothing while an evaluation runs', async () => {
 path.current = '/career-goal';
 serve({value: {operation: {id: 'op', status: 'running'}}});
 const {container} = render(<AutoEvaluation/>);
 await contextRead();
 expect(container).toBeEmptyDOMElement();
 expect(started()).toHaveLength(0);
});

it('waits for the CV review to rate new skills before comparing them with the goal', async () => {
 path.current = '/cv';
 serve({ctx: {cv_reviewed: false}});
 render(<AutoEvaluation/>);
 await contextRead();
 expect(started()).toHaveLength(0);
});

it('waits for goal research before updating', async () => {
 path.current = '/career-goal';
 serve({ctx: {research_pending: true}});
 render(<AutoEvaluation/>);
 await contextRead();
 expect(started()).toHaveLength(0);
});

it('does not retry a failed automatic update on its own', async () => {
 path.current = '/cv';
 const {container} = render(<AutoEvaluation/>);
 await waitFor(() => expect(started()).toHaveLength(1));
 serve({value: {operation: {id: 'op', status: 'failed', error: {detail: 'Provider unavailable.', code: 'model_provider'}}}});
 window.dispatchEvent(new Event('elo:comparison-refresh'));
 await waitFor(() => expect(api.mock.calls.filter(call => call[0] === '/context').length).toBeGreaterThan(1));
 expect(started()).toHaveLength(1);
 expect(container).toBeEmptyDOMElement();
});

it.each(['/jobs', '/roadmap', '/dashboard'])('never starts an evaluation or shows anything on %s', async current => {
 path.current = current;
 const {container} = render(<AutoEvaluation/>);
 await contextRead();
 expect(container).toBeEmptyDOMElement();
 expect(started()).toHaveLength(0);
});
