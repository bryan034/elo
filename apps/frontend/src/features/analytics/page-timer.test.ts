import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPageTimer } from './page-timer';

let clock = 0;
const visibility = (state: DocumentVisibilityState) => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
const timer = (send = vi.fn()) => ({ send, page: createPageTimer(send, () => clock) });

afterEach(() => { clock = 0; vi.restoreAllMocks(); });

describe('time on page', () => {
 it('adds up only the visible time of the current path', () => {
  const { send, page } = timer();
  page.start('/dashboard');
  clock = 5000; visibility('hidden'); page.pause();
  clock = 60000; visibility('visible'); page.resume();
  clock = 62000; page.start('/roadmap');
  expect(send).toHaveBeenLastCalledWith('/dashboard', 7);
  clock = 65000; page.stop();
  expect(send).toHaveBeenLastCalledWith('/roadmap', 3);
 });

 it('does not count the same time twice', () => {
  const { send, page } = timer();
  page.start('/cv');
  clock = 4000; page.flush(); page.flush(); page.stop();
  expect(send.mock.calls).toEqual([['/cv', 4]]);
 });

 it('skips visits under a second and caps very long ones', () => {
  const { send, page } = timer();
  page.start('/cv');
  clock = 900; page.start('/roadmap');
  expect(send).not.toHaveBeenCalled();
  clock = 900 + 10 * 3600 * 1000; page.stop();
  expect(send).toHaveBeenCalledWith('/roadmap', 14400);
 });

 it('waits for the page to be visible', () => {
  const { send, page } = timer();
  visibility('hidden'); page.start('/jobs');
  clock = 8000; page.stop();
  expect(send).not.toHaveBeenCalled();
 });
});
