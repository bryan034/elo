import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { goalEvaluationPending, skillsEvaluationPending, useComparison } from './comparison';
import { assessmentApi } from '@/lib/api/assessment';
vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn()}));
const api = vi.mocked(assessmentApi);
const current = {version: 7, stale: false, result: null, operation: null, ready: true, issues: []};
function View({token = 'synthetic', revision}: {token?: string; revision?: string}) {
 const c = useComparison(token, revision);
 return <section>
  <p data-testid="phase">{c.phase}</p>
  <p data-testid="levels">{JSON.stringify(c.context?.skill_levels ?? null)}</p>
  {c.error && <p role="alert">{c.error}</p>}
  {c.current?.stale && c.current.result && <p>Your goal or skills changed.</p>}
  {c.result && <p>Result for {c.result.role}</p>}
  <p data-testid="matches">{JSON.stringify(c.matches)}</p>
  <button disabled={!c.context?.ready || c.busy} onClick={() => void c.compare()}>Compare with my skills</button>
 </section>;
}
beforeEach(() => {vi.resetAllMocks(); api.mockImplementation(async path => path === '/context' ? {ready:true,model_available:true,research_coverage:'unavailable',goal:{role:'Synthetic role'}} : current);});
it('reads without generating and submits one versioned command', async () => {
 render(<View/>);
 const button = await screen.findByRole('button', {name:'Compare with my skills'});
 await waitFor(() => expect(button).toBeEnabled());
 expect(screen.getByTestId('phase')).toHaveTextContent('ready');
 expect(api.mock.calls.every(call => call[2] === undefined)).toBe(true);
 fireEvent.click(button);
 await waitFor(() => expect(api.mock.calls.some(call => call[0] === '')).toBe(true));
 expect(api.mock.calls.find(call => call[0] === '')?.[2]).toMatchObject({expected_version:7,allow_partial:true,mutation_id:expect.any(String)});
});
it('retries an ambiguous submission with the same mutation identity', async () => {
 api.mockImplementation(async (path) => {if (path === '') throw new Error('Connection interrupted.'); return path === '/context' ? {ready:true,model_available:true} : current;});
 render(<View/>);
 const button = await screen.findByRole('button',{name:'Compare with my skills'});
 await waitFor(() => expect(button).toBeEnabled());
 fireEvent.click(button);
 await screen.findByText('Connection interrupted.');
 fireEvent.click(screen.getByRole('button',{name:'Compare with my skills'}));
 await waitFor(() => expect(api.mock.calls.filter(call => call[0] === '')).toHaveLength(2));
 const calls = api.mock.calls.filter(call => call[0] === '');expect(calls[0][2]).toEqual(calls[1][2]);
});
it('hides stale evidence rather than displaying an old match', async () => {
 api.mockImplementation(async path => path === '/context' ? {ready:true,model_available:true} : {...current,stale:true,result:{job_skill_gaps:[{name:'Old Python',ref:'job:old',match_status:'supported'}]}});
 render(<View/>);await screen.findByText(/Your goal or skills changed/);
 expect(screen.getByTestId('matches')).toHaveTextContent('null');
});
it('ignores a late result from the previous account', async () => {
 let resolve!: (value: unknown) => void;
 api.mockImplementation(async (path, token) => token === 'old' ? new Promise(r => {resolve=r;}) : path === '/context' ? {ready:false,model_available:true} : current);
 const view=render(<View token="old"/>);view.rerender(<View token="new"/>);
 await act(async()=>resolve({...current,result:{role:'Private old goal'}}));
 expect(screen.queryByText(/Private old goal/)).not.toBeInTheDocument();
});
it('marks satisfied OR alternatives as covered rather than as gaps', async () => {
 api.mockImplementation(async path => path === '/context' ? {ready:true,model_available:true,input_hash:'h'} : {...current,result:{role:'Role',input_hash:'h',research_coverage:'available',priorities:[],groups:[{operator:'any',match_status:'supported',requirement_refs:['job:python','job:sql']}],job_skill_gaps:[{ref:'job:python',name:'Python',match_status:'supported'},{ref:'job:sql',name:'SQL',match_status:'confirmed_shortfall'}]}});
 render(<View/>);
 await screen.findByText('Result for Role');
 expect(JSON.parse(screen.getByTestId('matches').textContent!)).toEqual({python:'supported',sql:'covered'});
});

const saved = {role:'Saved role',input_hash:'h1',planning_hash:'p1',groups:[],priorities:[],job_skill_gaps:[{ref:'job:sql',name:'SQL',match_status:'supported',components:[]}]};
const levels = [{name:'SQL',canonical_skill_id:null,level:7}];
function serve(context: object, value: object = {}) {
 api.mockImplementation(async path => path === '/context' ? {ready:true,model_available:true,cv_reviewed:true,research_pending:false,input_hash:'h1',planning_hash:'p1',skill_levels:levels,evaluation:{freshness:'current',processing:'idle',reasons:[]},...context}
  : path === '/operation' ? {retry_request:null} : {...current,result:saved,...value});
}
const phase = () => screen.getByTestId('phase');
const reads = () => api.mock.calls.filter(call => call[0] === '/current').length;

it('reports loading until the first read completes, then a current result', async () => {
 let release!: () => void;
 serve({});
 const served = api.getMockImplementation()!;
 api.mockImplementation((path, ...args) => path === '/current' ? new Promise(resolve => {release = () => resolve(served(path, ...args));}) : served(path, ...args));
 render(<View/>);
 expect(phase()).toHaveTextContent('loading');
 expect(screen.getByTestId('matches')).toHaveTextContent('null');
 await act(async () => release());
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 expect(screen.getByText('Result for Saved role')).toBeInTheDocument();
 expect(screen.getByTestId('levels')).toHaveTextContent('"level":7');
});
it('reads the saved result and the inputs at the same time', async () => {
 serve({});
 const served = api.getMockImplementation()!;
 api.mockImplementation((path, ...args) => path === '/current' ? new Promise(() => {}) : served(path, ...args));
 render(<View/>);
 await waitFor(() => expect(api.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining(['/current', '/context'])));
});
it('keeps the first read when the page revision first becomes known, and re-reads on later changes', async () => {
 serve({});
 const view = render(<View/>);
 view.rerender(<View revision="cv:1"/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 expect(reads()).toBe(1);
 view.rerender(<View revision="cv:2"/>);
 await waitFor(() => expect(reads()).toBe(2));
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
});
it('accepts a result saved under the legacy input hash', async () => {
 serve({input_hash:'h2',legacy_input_hash:'h1'});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
});
it('waits for a manual update after a goal refinement, even when the planning hash still matches', async () => {
 serve({input_hash:'h2'});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('ready'));
 expect(screen.queryByText(/Result for/)).not.toBeInTheDocument();
 expect(screen.getByTestId('matches')).toHaveTextContent('null');
 expect(screen.getByTestId('levels')).toHaveTextContent('null');
 expect(api.mock.calls.every(call => call[2] === undefined)).toBe(true);
});
it('reports blocked during Career Goal research without showing an Evaluation in progress', async () => {
 serve({research_pending:true}, {result:null,blocked_by:'research_pending'});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('blocked'));
 expect(api.mock.calls.every(call => call[2] === undefined)).toBe(true);
});
it('reports updating while an evaluation operation runs, without the saved result', async () => {
 serve({}, {operation:{id:'op',status:'running'}, updating:true});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('updating'));
 expect(screen.queryByText(/Result for/)).not.toBeInTheDocument();
});
it('reports updating when the server flags an update in progress', async () => {
 serve({}, {updating:true});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('updating'));
});
it('reports blocked, not the old result, while the CV review is unfinished', async () => {
 serve({input_hash:'h2',cv_reviewed:false,evaluation:{freshness:'outdated',processing:'idle',reasons:['cv_changed']}}, {stale:true});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('blocked'));
 expect(screen.queryByText(/Result for/)).not.toBeInTheDocument();
 expect(screen.getByTestId('levels')).toHaveTextContent('"level":7');
});
it('reports a failed evaluation as blocked and resubmits its saved command', async () => {
 const operation = {id:'op',status:'failed',error:{code:'model_unavailable',detail:'Down'}};
 const command = {expected_version:2,mutation_id:'op',allow_partial:true};
 serve({input_hash:'h2'}, {operation,blocked_by:'retry_required'});
 const served = api.getMockImplementation()!;
 api.mockImplementation((path, ...args) => path === '/operation' ? Promise.resolve({operation,retry_request:command}) : served(path, ...args));
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('blocked'));
 fireEvent.click(screen.getByRole('button', {name:'Compare with my skills'}));
 await waitFor(() => expect(api).toHaveBeenCalledWith('', 'synthetic', command, expect.any(AbortSignal)));
});
it('reports blocked when the server will not start a run for these inputs', async () => {
 serve({input_hash:'h2'}, {blocked_by:'retry_required'});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('blocked'));
 expect(screen.queryByText(/Result for/)).not.toBeInTheDocument();
});
it('reports empty when no evaluation exists and the inputs are not ready', async () => {
 serve({ready:false,input_hash:undefined}, {result:null});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('empty'));
});
it('hides the loaded result while a changed revision re-reads, then shows the fresh one', async () => {
 serve({});
 const view = render(<View revision="a"/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 view.rerender(<View revision="b"/>);
 expect(phase()).toHaveTextContent('loading');
 expect(screen.queryByText('Result for Saved role')).toBeNull();
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 expect(screen.getByText('Result for Saved role')).toBeInTheDocument();
});

it('keeps the loaded result when the first revision arrives after the initial read', async () => {
 serve({});
 const view = render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 view.rerender(<View revision="a"/>);
 expect(phase()).toHaveTextContent('current');
});

it('scopes the evaluating screen to the page whose inputs drive the update', () => {
 const scoped = (reasons: string[], extra: object = {}, result: object | null = saved) => ({phase: 'updating' as const, awaitingRevision: false, saved: {result: null, skill_levels: null}, current: {...current, tasks: [], result, evaluation: {freshness: 'outdated' as const, processing: 'evaluating' as const, completeness: null, evaluated_at: null, reasons}, ...extra}} as unknown as Parameters<typeof goalEvaluationPending>[0]);
 expect([goalEvaluationPending(scoped(['goal_changed'])), skillsEvaluationPending(scoped(['goal_changed']))]).toEqual([true, false]);
 expect([goalEvaluationPending(scoped(['research_changed'])), skillsEvaluationPending(scoped(['research_changed']))]).toEqual([true, false]);
 expect([goalEvaluationPending(scoped(['cv_changed'])), skillsEvaluationPending(scoped(['evidence_changed']))]).toEqual([false, true]);
 for (const reason of ['date_changed', 'registry_changed', 'evaluation_update_required']) expect([goalEvaluationPending(scoped([reason])), skillsEvaluationPending(scoped([reason]))]).toEqual([false, false]);
 expect([goalEvaluationPending(scoped([], {}, null)), skillsEvaluationPending(scoped([], {}, null))]).toEqual([true, true]);
 expect([goalEvaluationPending(scoped(['goal_changed', 'cv_changed'], {skill_refreshing: true})), skillsEvaluationPending(scoped(['cv_changed'], {skill_refreshing: true}))]).toEqual([false, false]);
 expect(goalEvaluationPending({...scoped([]), phase: 'loading'})).toBe(false);
});

const snapshotContext = {ready:true,model_available:true,cv_reviewed:true,research_pending:false,input_hash:'h1',planning_hash:'p1',skill_levels:levels,goal:{role:'Saved role'},evaluation:{freshness:'current',processing:'idle',reasons:[]}};
function withSnapshot(saved: object, hold: (path: string) => boolean) {
 const pending: Array<() => void> = [];
 serve({});
 const served = api.getMockImplementation()!;
 api.mockImplementation((path, ...args) => path === '/snapshot' ? Promise.resolve(saved)
  : hold(path) ? new Promise(resolve => {pending.push(() => resolve(served(path, ...args)));}) : served(path, ...args));
 return () => act(async () => {pending.splice(0).forEach(release => release());});
}

it('shows the saved snapshot while the full reads are still pending, without polling from it', async () => {
 withSnapshot({current:{...current,result:saved,updating:false,tasks:[]},context:snapshotContext,saved_at:'2026-12-01T00:00:00Z'}, path => path === '/current' || path === '/context');
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 expect(screen.getByText('Result for Saved role')).toBeInTheDocument();
 expect(screen.getByTestId('levels')).toHaveTextContent('"level":7');
 expect(reads()).toBe(1);
});
it('replaces the snapshot with the full reads when they land', async () => {
 const release = withSnapshot({current:{...current,result:{...saved,role:'Old role'},stale:false,tasks:[]},context:snapshotContext,saved_at:'2026-12-01T00:00:00Z'}, path => path === '/current');
 render(<View/>);
 await screen.findByText('Result for Old role');
 await release();
 await screen.findByText('Result for Saved role');
 expect(screen.queryByText('Result for Old role')).not.toBeInTheDocument();
});
it('ignores a snapshot that arrives after the full reads', async () => {
 let deliver!: () => void;
 serve({});
 const served = api.getMockImplementation()!;
 api.mockImplementation((path, ...args) => path === '/snapshot'
  ? new Promise(resolve => {deliver = () => resolve({current:{...current,result:{...saved,role:'Late role'},tasks:[]},context:snapshotContext,saved_at:'2026-12-01T00:00:00Z'});})
  : served(path, ...args));
 render(<View/>);
 await screen.findByText('Result for Saved role');
 await act(async () => deliver());
 expect(screen.queryByText('Result for Late role')).not.toBeInTheDocument();
 expect(screen.getByText('Result for Saved role')).toBeInTheDocument();
});
it('stays loading when no snapshot was saved yet', async () => {
 withSnapshot({current:null,context:null,saved_at:null}, path => path === '/current');
 render(<View/>);
 await waitFor(() => expect(api.mock.calls.map(call => call[0])).toContain('/snapshot'));
 await act(async () => {});
 expect(phase()).toHaveTextContent('loading');
});
it('does not read the snapshot again after the full reads for the same account', async () => {
 serve({});
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('current'));
 act(() => {window.dispatchEvent(new Event('focus'));});
 await waitFor(() => expect(reads()).toBe(2));
 expect(api.mock.calls.filter(call => call[0] === '/snapshot')).toHaveLength(1);
});
it('never schedules a re-read from an updating snapshot alone', async () => {
 withSnapshot({current:{...current,result:null,updating:true,operation:{id:'op',status:'running',tasks:[]},tasks:[]},context:snapshotContext,saved_at:'2026-12-01T00:00:00Z'}, path => path === '/current');
 render(<View/>);
 await waitFor(() => expect(phase()).toHaveTextContent('updating'));
 await act(() => new Promise(resolve => setTimeout(resolve, 2300)));
 expect(reads()).toBe(1);
});
