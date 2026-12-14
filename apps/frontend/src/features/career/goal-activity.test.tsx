import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useGoalActivity } from './goal-activity';
import { PENDING_EXTRACTION, rememberExtraction, forgetExtraction } from './pending-extraction';

const server = vi.hoisted(() => ({ phase: 'ready', discovery: 'none', extraction: 'running', paths: [] as string[] }));
vi.mock('@/lib/api/career', async original => ({
 ...await original<typeof import('@/lib/api/career')>(),
 careerApi: async (path: string) => {
  if (path === '/workspace/progress') return { phase: server.phase };
  if (path === '/discoveries/current') return { session: server.discovery === 'none' ? null : { status: server.discovery, selected_direction: 'Data' } };
  server.paths.push(path);
  return { operation_id: 'a'.repeat(32), status: server.extraction };
 },
}));

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const use = (pathname: string) => renderHook(({ path }) => useGoalActivity('owner', 'token', path), { initialProps: { path: pathname } });

beforeEach(() => { forgetExtraction(); vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); Object.assign(server, { phase: 'ready', discovery: 'none', extraction: 'running', paths: [] as string[] }); });
afterEach(() => vi.useRealTimers());

it('spins while research runs, turns green when it finishes elsewhere and clears on visiting', async () => {
 server.phase = 'researching';
 const view = use('/cv'); await tick();
 expect(view.result.current).toBe('working');
 server.phase = 'ready'; await tick(5000);
 expect(view.result.current).toBe('done');
 view.rerender({ path: '/roadmap' }); await tick();
 expect(view.result.current).toBe('done');
 view.rerender({ path: '/career-goal' }); await tick();
 expect(view.result.current).toBeNull();
 view.rerender({ path: '/cv' }); await tick();
 expect(view.result.current).toBeNull();
});

it('shows no green dot when the work finishes on the page or fails', async () => {
 server.discovery = 'researching';
 const view = use('/career-goal/discovery'); await tick();
 expect(view.result.current).toBe('working');
 server.discovery = 'review'; await tick(5000);
 expect(view.result.current).toBeNull();
 server.phase = 'researching'; view.rerender({ path: '/cv' }); await tick();
 expect(view.result.current).toBe('working');
 server.phase = 'research_failed'; await tick(5000);
 expect(view.result.current).toBeNull();
});

it('follows an extraction the user walked away from', async () => {
 rememberExtraction('owner', 'key', { body: '{"text":"private"}', draft: { text: 'private' }, method: 'text' });
 expect(sessionStorage.getItem(PENDING_EXTRACTION)).toBeNull();
 const view = use('/cv'); await tick();
 expect(view.result.current).toBe('working');
 expect(JSON.parse(sessionStorage.getItem(PENDING_EXTRACTION)!)).toEqual({ owner: 'owner', at: Date.now(), operationId: 'a'.repeat(32) });
 server.extraction = 'succeeded'; await tick(5000);
 expect(view.result.current).toBe('done');
 expect(sessionStorage.getItem(PENDING_EXTRACTION)).toBeNull();
 expect(server.paths).toEqual(['/workspace/jd', '/workspace/operations/' + 'a'.repeat(32)]);
});

it.each([
 { owner: 'different', operationId: 'a'.repeat(32) },
 { owner: 'owner', operationId: 'malformed' },
 { owner: 'owner', operationId: 'b'.repeat(32), at: 0 },
 { owner: 'owner', body: '{"text":"private"}', key: 'key' },
])('discards invalid or stale extraction state without replaying it', async value => {
 sessionStorage.setItem(PENDING_EXTRACTION, JSON.stringify({ at: Date.now(), ...value }));
 use('/cv'); await tick();
 expect(server.paths).toEqual([]);
 expect(sessionStorage.getItem(PENDING_EXTRACTION)).toBeNull();
});
