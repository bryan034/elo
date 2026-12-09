import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorText, friendlyCode, friendlyError, friendlyOperationError, isAbortError } from './errors';
import { PREMIUM_REQUIRED } from '@/lib/api/premium';

afterEach(() => vi.restoreAllMocks());

describe('isAbortError', () => {
 it('recognises aborted requests in every form browsers report them', () => {
  expect(isAbortError(new DOMException('Aborted', 'AbortError'))).toBe(true);
  expect(isAbortError(new Error('signal is aborted without reason'))).toBe(true);
  expect(isAbortError(new Error('The operation was aborted.'))).toBe(true);
  expect(isAbortError(new Error('Could not load saved CVs.'))).toBe(false);
 });
});

describe('friendlyError', () => {
 it('shows nothing for aborted requests', () => {
  expect(friendlyError(new Error('signal is aborted without reason'), 'Could not load.')).toBeNull();
 });
 it('replaces technical model validation messages without copying diagnostics to the console', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(friendlyError(new Error('Use the source-scoped personal skill claim, not its whole team/project item.'), 'Could not finish.', 'assessment_output')).toBe('We couldn’t compare your skills this time. Try again.');
  expect(friendlyError(new Error('Chat interpretation is unavailable. Your message is saved; retry.'), 'We couldn’t process your answer.')).toBe('We couldn’t process your answer.');
  expect(warn).not.toHaveBeenCalled();
 });
 it('turns network failures into one actionable line', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(friendlyError(new TypeError('Failed to fetch'), 'Could not load.')).toBe('We couldn’t reach elo. Check your connection and try again.');
 });
 it('keeps messages that are already written for people', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(friendlyError(new Error('Choose a smaller file.'), 'Could not upload.')).toBe('Choose a smaller file.');
 });
});

describe('friendlyOperationError', () => {
 it('maps failed operations by code and falls back otherwise', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(friendlyOperationError({ detail: 'Use the source-scoped personal skill claim.', code: 'assessment_output' }, 'Your plan could not be prepared.')).toBe('We couldn’t compare your skills this time. Try again.');
  expect(friendlyOperationError({ detail: 'Your inputs changed before the next comparison step.', code: 'inputs_changed' }, 'x')).toBe('Your inputs changed before the next comparison step.');
  expect(friendlyOperationError(null, 'Your plan could not be prepared.')).toBe('Your plan could not be prepared.');
 });
});

const withStatus = (message: string, status: number, code?: string) => Object.assign(new Error(message), { status, code });
const FALLBACK = 'Fallback copy.';

describe('friendlyError by status and code', () => {
  it('stays silent for aborts and premium prompts', () => {
    expect(friendlyError(new DOMException('x', 'AbortError'), FALLBACK)).toBeNull();
    expect(friendlyError(Object.assign(new Error('x'), { code: PREMIUM_REQUIRED, status: 402 }), FALLBACK)).toBeNull();
    expect(errorText(new DOMException('x', 'AbortError'), FALLBACK)).toBe('');
  });

  it('maps known codes before status or message', () => {
    expect(friendlyError(withStatus('raw', 503, 'storage'), FALLBACK)).toContain('Nothing was lost');
    expect(friendlyError(new Error('raw'), FALLBACK, 'model_quota')).toBe('Pip is busy right now. Try again in a minute.');
    expect(friendlyError(withStatus('raw', 409, 'model_context'), FALLBACK)).toBe('That’s a bit long for Pip. Shorten it and try again.');
    expect(friendlyCode('version_conflict')).toBe(friendlyCode('stale_version'));
    expect(friendlyCode('career_monthly_allowance')).toBeTruthy();
    expect(friendlyCode('nope')).toBeNull();
    expect(friendlyCode(null)).toBeNull();
  });

  it('explains network failures', () => {
    expect(friendlyError(new TypeError('Failed to fetch'), FALLBACK)).toBe('We couldn’t reach elo. Check your connection and try again.');
  });

  it.each([400, 413, 422])('passes %i guidance through', status => {
    expect(friendlyError(withStatus('Paste a longer description.', status), FALLBACK)).toBe('Paste a longer description.');
  });

  it('uses the fallback for technical detail', () => {
    expect(friendlyError(withStatus('Schema validation failed', 422), FALLBACK)).toBe(FALLBACK);
    expect(friendlyError(new Error('Unexpected token < in JSON'), FALLBACK)).toBe(FALLBACK);
  });

  it('handles 401, 404 and 409', () => {
    expect(friendlyError(withStatus('Invalid session', 401), FALLBACK)).toBe('You’ve been signed out. Sign in again to continue.');
    expect(friendlyError(withStatus('Goal not found', 404), FALLBACK)).toBe('We couldn’t find this. It may have been removed — refresh and try again.');
    expect(friendlyError(withStatus('Version mismatch', 409), FALLBACK)).toBe('This was updated somewhere else. Refresh to see the latest, then try again.');
  });

  it('passes 429 detail through', () => {
    expect(friendlyError(withStatus('You’ve used this month’s allowance.', 429), FALLBACK)).toBe('You’ve used this month’s allowance.');
  });

  it('prefers the caller fallback on 5xx, else a generic message', () => {
    expect(friendlyError(withStatus('boom', 502), FALLBACK)).toBe(FALLBACK);
    expect(friendlyError(withStatus('boom', 500), '')).toBe('Part of elo isn’t responding right now. Try again in a moment.');
  });

  it('keeps the older behaviour without a status', () => {
    expect(friendlyError(new Error('Pick a date in the future.'), FALLBACK)).toBe('Pick a date in the future.');
    expect(friendlyError(new Error(''), FALLBACK)).toBe(FALLBACK);
    expect(friendlyError(null, FALLBACK)).toBe(FALLBACK);
    expect(friendlyError('plain text', FALLBACK)).toBe('plain text');
  });

  it('maps operation errors by code and detail', () => {
    expect(friendlyOperationError(null, FALLBACK)).toBe(FALLBACK);
    expect(friendlyOperationError({ detail: 'x', code: 'upstream' }, FALLBACK)).toBe('Part of elo isn’t responding right now. Try again in a moment.');
    expect(friendlyOperationError({ detail: 'Try a shorter title.' }, FALLBACK)).toBe('Try a shorter title.');
  });
});

it('maps model configuration and limit codes to plain copy',()=>{
 expect(friendlyCode('not_configured')).toBe('This isn’t available right now. Please try again later.');
 expect(friendlyCode('provider_auth')).toBe('This isn’t available right now. Please try again later.');
 expect(friendlyCode('rate_limited')).toBe('Pip is busy right now. Try again in a minute.');
 expect(friendlyCode('input_limit')).toBe('That’s a bit long for Pip. Shorten it and try again.');
});
