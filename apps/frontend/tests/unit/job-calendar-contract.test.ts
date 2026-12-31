import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { trackedDates } from '@/features/calendar/job-marks';
import type { Application } from '@/lib/api/jobs';
import { delivered, saved } from '../fixtures/jobs';

const followUps = {
  saved: true, applied: true, interviewing: true, offer: true, withdrawn: false, rejected: false,
} satisfies Record<Application['status'], boolean>;
const labels = {
  listing: 'Analyst', link: 'Analyst', test: 'Analyst (test)',
} satisfies Record<NonNullable<Application['source']>, string>;
const statuses = Object.keys(followUps) as Array<keyof typeof followUps>;
const sources = Object.keys(labels) as Array<keyof typeof labels>;

test.each([
  ['jobs.yaml', 'Application'],
  ['jobs.development.yaml', 'PilotApplication'],
])('covers every Calendar status and source in %s', (file, schema) => {
  const spec = JSON.parse(readFileSync(`../../contracts/api/${file}`, 'utf8'));
  const fields = spec.components.schemas[schema].properties;
  expect(new Set(fields.status.enum)).toEqual(new Set(statuses));
  const expected = schema === 'Application' ? sources.filter(source => source !== 'test') : sources;
  expect(new Set(fields.source.enum)).toEqual(new Set(expected));
});

const day = '2026-12-29';

function application(id: number, status: Application['status'], source: keyof typeof labels) {
  const item = source === 'test' ? delivered(status === 'saved' ? 'uncertain' : 'received') : saved();
  return {
    ...item, id: String(id).padStart(32, '0'), status, source, deadline: day, follow_up_at: day,
    snapshot: { ...item.snapshot, title: 'Analyst', company: `Employer ${id}` },
  } satisfies Application;
}

test('a deadline on a real listing survives every status change', () => {
  const items = statuses.map((status, i) => application(i, status, 'listing'));
  const deadlines = trackedDates(items).filter(mark => mark.kind === 'deadline');
  expect(deadlines.map(mark => mark.applicationId)).toEqual(items.map(item => item.id));
});

test.each(statuses)('keeps deadlines and separates same-day test and live reminders when %s', status => {
  const items = [application(1, status, 'test'), application(2, 'saved', 'link')];
  const [trial, live] = items;
  const expected = [{ applicationId: trial.id, date: day, label: 'Analyst (test) deadline', kind: 'deadline' }];
  if (followUps[status]) {
    expected.push({ applicationId: trial.id, date: day, label: 'Follow up on Analyst (test)', kind: 'follow-up' });
  }
  expect(trackedDates(items)).toEqual([
    ...expected,
    { applicationId: live.id, date: day, label: 'Analyst deadline', kind: 'deadline' },
    { applicationId: live.id, date: day, label: 'Follow up on Analyst', kind: 'follow-up' },
  ]);
});

test('disambiguates a large same-day batch without dropping or reordering reminders', () => {
  const items = Array.from({ length: 500 }, (_, i) =>
    application(i, statuses[i % statuses.length], sources[Math.floor(i / statuses.length) % sources.length]));
  const expected = items.flatMap(({ id, status, source }, i) => {
    const role = labels[source];
    const deadline = { applicationId: id, date: day, label: `${role} deadline at Employer ${i}`, kind: 'deadline' };
    const followUp = { applicationId: id, date: day, label: `Follow up on ${role} at Employer ${i}`, kind: 'follow-up' };
    return followUps[status] ? [deadline, followUp] : [deadline];
  });
  expect(trackedDates(items)).toEqual(expected);
});
