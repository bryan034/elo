import type { Application } from '@/lib/api/jobs';
import type { DatedMark } from './calendar-preview';

export function jobMarks(item: Application): DatedMark[] {
  const role = item.source === 'test' ? `${item.snapshot.title} (test)` : item.snapshot.title;
  const marks: DatedMark[] = [];
  if (item.deadline) marks.push({ date: item.deadline, label: `${role} deadline`, kind: 'deadline' });
  if (item.follow_up_at && !['rejected', 'withdrawn'].includes(item.status)) {
    marks.push({ date: item.follow_up_at, label: `Follow up on ${role}`, kind: 'follow-up' });
  }
  return marks;
}

export function trackedDates(items: Application[]): DatedMark[] {
  const counts = new Map<string, number>();
  const dates = items.flatMap(item => jobMarks(item).map(mark => {
    const key = mark.date + ':' + mark.label;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { key, mark, item };
  }));
  return dates.map(({ key, mark, item }) => ({
    ...mark, applicationId: item.id,
    label: counts.get(key) === 1 ? mark.label : mark.label + ' at ' + item.snapshot.company,
  }));
}
