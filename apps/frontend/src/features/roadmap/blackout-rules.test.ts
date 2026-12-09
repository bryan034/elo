import { describe, expect, it } from 'vitest';
import { describeBlackout } from './blackout-rules';
import type { BlackoutRule } from './types';

const monthly = (start_date: string, interval = 1): BlackoutRule => ({ frequency: 'monthly', start_date, end_date: null, interval, weekdays: [], start_time: null, end_time: null });

describe('monthly blackout wording', () => {
  it.each([
    ['2030-01-01', 1, '1st of every month'],
    ['2030-01-02', 1, '2nd of every month'],
    ['2030-01-03', 1, '3rd of every month'],
    ['2030-01-09', 2, '9th of every 2 months'],
    ['2030-01-11', 1, '11th of every month'],
    ['2030-01-22', 1, '22nd of every month'],
    ['2030-01-31', 1, '31st of every month or the month’s last day'],
  ])('%s every %i', (date, interval, text) => {
    expect(describeBlackout(monthly(date, interval))).toContain(text);
  });
});
