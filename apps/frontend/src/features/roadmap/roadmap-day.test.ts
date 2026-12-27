import { expect, it } from 'vitest';
import { blackoutOn, blockedOutDay, earliestTaskStart, isOverdue, nextFree, spacedSpanText, timeRange } from './roadmap-day';
import { config } from '../../../tests/fixtures/roadmap-workspace';
import type { BlackoutRule } from './types';

const rule = (overrides: Partial<BlackoutRule>): BlackoutRule => ({ frequency: 'once', start_date: '2030-01-09', end_date: null, interval: 1, weekdays: [], start_time: null, end_time: null, ...overrides });

it('offers the next free time in saved study blocks without legacy flags', () => {
 const day = '2030-01-07';
 const settings = config({ blocks: [{ day: 0, start_time: '09:00', duration_minutes: 120 }], blackouts: [] });
 expect(nextFree(settings, day, [], 30)).toBe('09:00');
 settings.blackouts = [rule({ start_date: day, start_time: '09:00', end_time: '09:15' })];
 const booked = { start_time: '09:15', duration_minutes: 30 } as Parameters<typeof nextFree>[2][number];
 expect(nextFree(settings, day, [booked], 30)).toBe('09:45');
});

it('repeats blackouts the way the roadmap service does', () => {
 expect(blackoutOn(rule({}), '2030-01-09')).toBe(true);
 expect(blackoutOn(rule({}), '2030-01-10')).toBe(false);
 const everyThirdDay = rule({ frequency: 'daily', interval: 3, end_date: '2030-01-15' });
 expect(['2030-01-08', '2030-01-09', '2030-01-11', '2030-01-12', '2030-01-15', '2030-01-18'].map(day => blackoutOn(everyThirdDay, day))).toEqual([false, true, false, true, true, false]);
 const fortnightly = rule({ frequency: 'weekly', interval: 2, weekdays: [0, 4] });
 expect(['2030-01-11', '2030-01-14', '2030-01-18', '2030-01-21', '2030-01-25'].map(day => blackoutOn(fortnightly, day))).toEqual([true, false, false, true, true]);
 const monthEnd = rule({ frequency: 'monthly', start_date: '2030-01-31' });
 expect(['2030-02-28', '2030-03-30', '2030-03-31', '2030-04-30'].map(day => blackoutOn(monthEnd, day))).toEqual([true, false, true, true]);
});

it('treats only whole-day blackouts as blocked-out days', () => {
 expect(blockedOutDay(config(), '2030-01-12')).toBe(true);
 expect(blockedOutDay(config({ blackouts: [rule({ start_date: '2030-01-12', start_time: '18:00', end_time: '20:00' })] }), '2030-01-12')).toBe(false);
});

it('puts spaces around the dash in a spaced time range', () => {
 expect(spacedSpanText(17 * 60, 18 * 60 + 15)).toBe('17:00 – 18:15');
});

it('marks the end of a task that runs past midnight as the next day', () => {
 expect(timeRange({ start_time: '23:30', duration_minutes: 60 })).toBe('23:30–0:30+1');
 expect(timeRange({ start_time: '23:00', duration_minutes: 60 })).toBe('23:00–24:00');
 expect(timeRange({ start_time: '10:15', duration_minutes: 60 })).toBe('10:15–11:15');
});

it('marks a task overdue once its day or its end time has passed', () => {
 const task = (date: string, start_time: string | null) => ({ date, start_time, duration_minutes: 30 }) as Parameters<typeof isOverdue>[0];
 expect(isOverdue(task('2030-01-08', '23:00'), '2030-01-09', 600)).toBe(true);
 expect(isOverdue(task('2030-01-09', '09:00'), '2030-01-09', 570)).toBe(true);
 expect(isOverdue(task('2030-01-09', '09:00'), '2030-01-09', 569)).toBe(false);
 expect(isOverdue(task('2030-01-09', null), '2030-01-09', 1000)).toBe(false);
 expect(isOverdue(task('2030-01-10', '09:00'), '2030-01-09', 1000)).toBe(false);
});

it('lets a task start at any time on a day that has passed', () => {
 expect(earliestTaskStart('2030-01-08', '2030-01-09', 600)).toBe(0);
 expect(earliestTaskStart('2030-01-09', '2030-01-09', 600)).toBe(600);
});
