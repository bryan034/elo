import { expect, test } from 'vitest';
import { busyByDay, busyLabel } from './busy-times';

test('busy times land on the day they fall in for the given time zone', () => {
 const days = busyByDay([{ start: '2026-12-14T10:00:00+08:00', end: '2026-12-14T11:30:00+08:00' }], 'Asia/Singapore');
 expect(days.get('2026-12-14')).toEqual([{ start: 600, end: 690 }]);
 expect(busyByDay([{ start: '2026-12-14T23:00:00Z', end: '2026-12-14T23:30:00Z' }], 'Asia/Singapore').get('2026-12-15')).toEqual([{ start: 420, end: 450 }]);
});

test('an event across midnight is split and a multi-day event fills the days between', () => {
 const night = busyByDay([{ start: '2026-12-14T23:00:00+08:00', end: '2026-12-15T01:00:00+08:00' }], 'Asia/Singapore');
 expect(night.get('2026-12-14')).toEqual([{ start: 1380, end: 1440 }]);
 expect(night.get('2026-12-15')).toEqual([{ start: 0, end: 60 }]);
 const trip = busyByDay([{ start: '2026-12-14T00:00:00+08:00', end: '2026-12-17T00:00:00+08:00' }], 'Asia/Singapore');
 expect([...trip.keys()]).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
 expect(trip.get('2026-12-15')).toEqual([{ start: 0, end: 1440 }]);
});

test('overlapping and empty intervals merge or drop out', () => {
 const days = busyByDay([
  { start: '2026-12-14T09:00:00+08:00', end: '2026-12-14T10:00:00+08:00' },
  { start: '2026-12-14T09:30:00+08:00', end: '2026-12-14T11:00:00+08:00' },
  { start: '2026-12-14T12:00:00+08:00', end: '2026-12-14T12:00:00+08:00' },
 ], 'Asia/Singapore');
 expect(days.get('2026-12-14')).toEqual([{ start: 540, end: 660 }]);
});

test('labels say only that the time is busy', () => {
 expect(busyLabel({ start: 600, end: 690 })).toBe('Busy 10:00–11:30');
 expect(busyLabel({ start: 0, end: 1440 })).toBe('Busy all day');
});
