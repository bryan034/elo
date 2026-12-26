import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useComparison } from './comparison';

const evaluation = {
  input_hash: 'latest',
  groups: [{ operator: 'any', match_status: 'supported', requirement_refs: ['job:sql', 'job:nosql'] }],
  job_skill_gaps: [
    { ref: 'job:sql', match_status: 'supported' },
    { ref: 'job:nosql', match_status: 'uncertain' },
    { ref: 'job:aws', match_status: 'confirmed_shortfall' },
  ],
};

function loadComparison(changes: object, status = 200) {
  const current = { version: 2, stale: false, result: evaluation, ...changes };
  const context = { ready: true, model_available: true, input_hash: 'latest' };
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.endsWith('/context') ? Response.json(context) : Response.json(current, { status })));
  return renderHook(() => useComparison('token', undefined, { liveOnly: true })).result;
}

afterEach(() => vi.unstubAllGlobals());

it('reads current skill matches and covers satisfied alternatives without starting a comparison', async () => {
  const result = loadComparison({});
  await waitFor(() => expect(result.current.phase).toBe('current'));
  expect(result.current.matches).toEqual({ sql: 'supported', nosql: 'covered', aws: 'confirmed_shortfall' });
  const reads = vi.mocked(fetch).mock.calls.map(([url, init]) => [url, init?.method]);
  expect(reads.sort()).toEqual([['/api/v1/assessments/context', 'GET'], ['/api/v1/assessments/current', 'GET']]);
});

it.each([
  ['a stale result', { stale: true }, 'ready'],
  ['a different input hash', { result: { ...evaluation, input_hash: 'previous' } }, 'ready'],
  ['no result', { result: null }, 'ready'],
  ['a refresh with the same inputs', { updating: true }, 'updating'],
] as const)('withholds current matches for %s', async (_, changes, phase) => {
  const result = loadComparison(changes);
  await waitFor(() => expect(result.current.phase).toBe(phase));
  expect(result.current.matches).toBeNull();
});

it('reports a failed comparison read separately from a missing result', async () => {
  const result = loadComparison({ detail: 'Unavailable', result: null }, 503);
  await waitFor(() => expect(result.current.phase).toBe('error'));
  expect(result.current.matches).toBeNull();
});
