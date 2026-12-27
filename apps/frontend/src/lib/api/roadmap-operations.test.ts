import { afterEach, expect, it, vi } from 'vitest';
import { curateTasks, roadmapApi } from './roadmap';
afterEach(() => vi.unstubAllGlobals());
it.each(['/planner/outlines/generate', '/planner/weeks/generate', '/planner/tasks/replan'])('accepts the operation response from %s', async path => {
 const operation = {version: 7, operation: {id: 'synthetic-operation', status: 'pending', stage: 'writing'}};
 vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(operation), {status: 202})));
 await expect(roadmapApi(path, 'synthetic', {mutation_id: 'synthetic-mutation'})).resolves.toEqual(operation);
});
it.each(['/planner/weeks/generate', '/planner/tasks/replan'])('rejects an operation response without a valid version from %s', async path => {
 vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({operation: null}), {status: 202})));
 await expect(roadmapApi(path, 'synthetic', {})).rejects.toMatchObject({code: 'invalid_response'});
});

const allowance = { week_tokens: 1, premium_acc_access: '2030-02-01', next_token_at: '2030-01-31T16:00:00Z', needs_token: false };
const workspace = { version: 7, messages: [], context: { ready: true }, planner: { week_allowance: allowance } };

it('posts a curated task request and accepts the workspace and curated tasks', async () => {
 const body = { expected_version: 6, mutation_id: '71974b00-9a43-4d72-826b-70b708581a18', request: 'Practise Python', dates: ['2030-01-21'] };
 const reply = { ...workspace, message: 'Added one task.', curated: [{ task_id: 't1', title: 'Practise Python', date: '2030-01-21', start_time: null, duration_minutes: 30 }] };
 const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply));
 vi.stubGlobal('fetch', fetch);
 await expect(curateTasks('synthetic', body)).resolves.toEqual(reply);
 expect(fetch.mock.calls[0][0]).toBe('/api/v1/roadmaps/planner/tasks/curate');
 expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify(body) });
});

it.each([
 ['/learning', { week_allowance: { ...allowance, next_token_at: '2030-02-01' } }],
 ['/workspace?view=planner', { ...workspace, planner: { week_allowance: { ...allowance, needs_token: 'false' } } }],
])('rejects malformed week access from %s', async (path, reply) => {
 vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply)));
 await expect(roadmapApi(path, 'synthetic')).rejects.toMatchObject({ code: 'invalid_response' });
});
