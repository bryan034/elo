import { expect, it } from 'vitest';
import { delivered, saved } from '../../../tests/fixtures/jobs';
import { jobMarks, trackedDates } from './job-marks';

const dates = { deadline: '2026-12-22', follow_up_at: '2026-12-29' };

it('distinguishes reminders for the same role and date across employers', () => {
  const one = { ...saved(), ...dates };
  const two = { ...one, id: 'a'.repeat(32), snapshot: { ...one.snapshot, company: 'Example Pte Ltd' } };
  const reminders = trackedDates([one, two]).filter(mark => mark.kind === 'follow-up');
  expect(reminders.map(mark => mark.label)).toEqual(['Follow up on Payments analyst at Sample Bank', 'Follow up on Payments analyst at Example Pte Ltd']);
  expect(reminders.map(mark => mark.applicationId)).toEqual([one.id, two.id]);
});

it('retains the saved deadline and marks active reminders without leaking notes or answers', () => {
  expect(jobMarks({ ...saved(), ...dates, notes: 'Keep this private.' })).toEqual([
    { date: dates.deadline, label: 'Payments analyst deadline', kind: 'deadline' },
    { date: dates.follow_up_at, label: 'Follow up on Payments analyst', kind: 'follow-up' }
  ]);
  expect(jobMarks({ ...delivered('received'), follow_up_at: dates.follow_up_at })).toEqual([
    { date: dates.follow_up_at, label: 'Follow up on Data analyst intern (test)', kind: 'follow-up' }
  ]);
});

it.each(['withdrawn', 'rejected'] as const)('keeps dates but retires follow-ups for %s roles', status => {
  expect(jobMarks({ ...saved(), ...dates, status })).toEqual([
    { date: dates.deadline, label: 'Payments analyst deadline', kind: 'deadline' }
  ]);
});
