import type { Planner, PlanMilestone } from '@/features/roadmap/types';
import { weekLock } from '@/features/roadmap/roadmap-day';

export type HomeSession = {
 id: string; taskId: string | null; title: string; instructions: string; criterion: string; date: string; startTime: string | null;
 minutes: number; done: boolean; missed: boolean; completedAt: string | null; milestoneKey: string | null; skills: string[];
};

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
export const addDays = (date: string, days: number) => { const d = noon(date); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const daysBetween = (from: string, to: string) => Math.round((noon(to).getTime() - noon(from).getTime()) / 86400000);
export const weekStart = (date: string) => addDays(date, -((noon(date).getUTCDay() + 6) % 7));
export const planWeek = (start: string, today: string, weeks: number | null | undefined) => weeks ? Math.min(weeks, Math.max(1, Math.floor(daysBetween(weekStart(start), weekStart(today)) / 7) + 1)) : null;
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const shortDate = (date: string) => noon(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const longDay = (date: string) => noon(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const monthName = (date: string) => noon(date).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
export const hours = (minutes: number) => `${Math.round(minutes / 60)}h`;
export const duration = (minutes: number) => minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;

export function homeSessions(planner: Planner | null, premium = false): HomeSession[] {
 if (!planner?.active) return [];
 const lockedWeek = weekLock(planner.overview, premium);
 if (planner.active_sessions) return planner.active_sessions.map(item => ({ id: item.id, taskId: item.task_id, title: item.title, instructions: item.instructions, criterion: item.completion_criterion, date: item.date, startTime: item.start_time, minutes: item.duration_minutes, done: item.status === 'completed', missed: item.missed && item.status !== 'completed', completedAt: item.completed_at ?? null, milestoneKey: item.milestone_key, skills: item.skills.map(skill => skill.name) }));
 const gapNames = new Map(planner.active.gaps.map(gap => [gap.id, gap.name]));
 const missed = new Set(planner.active_review?.missed_assignment_ids ?? []);
 return planner.active.assignments.filter(item => lockedWeek(item.date) === null).map(item => ({ id: item.id, taskId: item.task_id ?? null, title: item.title || item.task, instructions: item.task, criterion: item.completion_criterion, date: item.date, startTime: item.start_time, minutes: item.duration_minutes, done: item.status === 'completed', missed: missed.has(item.id) && item.status !== 'completed', completedAt: item.completed_at, milestoneKey: item.milestone_key, skills: (item.gap_ids ?? (item.gap_id ? [item.gap_id] : [])).map(id => gapNames.get(id)).filter((name): name is string => Boolean(name)) }));
}
const order = (a: HomeSession, b: HomeSession) => (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? ''));

export function todayPlan(sessions: HomeSession[], today: string, sort: 'unfinished' | 'time' = 'unfinished') {
 const items = sessions.filter(item => item.date === today).sort((a, b) => sort === 'time'
  ? (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99')
  : Number(a.done) - Number(b.done) || order(a, b));
 const next = sessions.filter(item => !item.done && item.date > today).sort(order)[0] ?? null;
 return { items, done: items.filter(item => item.done).length, minutes: items.reduce((sum, item) => sum + item.minutes, 0), doneMinutes: items.filter(item => item.done).reduce((sum, item) => sum + item.minutes, 0), next };
}

export type WeekDay = { date: string; letter: string; state: 'none' | 'planned' | 'done' | 'missed'; today: boolean };
export function weekDays(sessions: HomeSession[], today: string): WeekDay[] {
 const start = weekStart(today);
 return Array.from({ length: 7 }, (_, index) => {
  const date = addDays(start, index), day = sessions.filter(item => item.date === date);
  return { date, letter: 'MTWTFSS'[index], today: date === today, state: !day.length ? 'none' : day.every(item => item.done) ? 'done' : day.some(item => item.missed) ? 'missed' : 'planned' };
 });
}

export function weekPace(sessions: HomeSession[], today: string) {
 const start = weekStart(today), end = addDays(start, 6);
 const week = sessions.filter(item => item.date >= start && item.date <= end);
 const backlog = sessions.filter(item => item.missed).sort(order);
 const ahead = week.some(item => item.done && item.date > today);
 return {
  total: week.length, done: week.filter(item => item.done).length,
  minutes: week.reduce((sum, item) => sum + item.minutes, 0), doneMinutes: week.filter(item => item.done).reduce((sum, item) => sum + item.minutes, 0),
  backlog: { count: backlog.length, minutes: backlog.reduce((sum, item) => sum + item.minutes, 0), since: backlog[0]?.date ?? null },
  status: backlog.length ? 'behind' as const : ahead ? 'ahead' as const : 'on' as const,
  next: sessions.filter(item => !item.done && item.date > end).sort(order)[0] ?? null,
 };
}

export function orderedCheckpoints(milestones: PlanMilestone[]) {
 return milestones.flatMap(milestone => (milestone.checkpoints ?? []).map(checkpoint => ({ milestone, checkpoint })))
  .sort((a, b) => a.checkpoint.date.localeCompare(b.checkpoint.date))
  .map((row, index) => ({ ...row, number: index + 1, reached: Boolean(row.checkpoint.reached_at) }));
}

export function nextCheckpoint(milestones: PlanMilestone[], sessions: HomeSession[], today: string) {
 const found = orderedCheckpoints(milestones).find(row => !row.reached && row.checkpoint.date >= today);
 if (!found) return null;
 const members = sessions.filter(item => item.milestoneKey === found.milestone.key);
 return { number: found.number, title: found.checkpoint.title, date: found.checkpoint.date, days: daysBetween(today, found.checkpoint.date), milestone: found.milestone, total: members.length, done: members.filter(item => item.done).length };
}

export type TimelineMilestone = { id: string; title: string; start: string; end: string; days: number; minutes: number; checkpoints: NonNullable<PlanMilestone['checkpoints']>; done: number; total: number; started: boolean; startsIn: number };
export function timeline(milestones: PlanMilestone[], sessions: HomeSession[], today: string, target: string | null) {
 const rows: TimelineMilestone[] = [...milestones].sort((a, b) => a.projected_start.localeCompare(b.projected_start)).map(item => {
  const members = sessions.filter(session => session.milestoneKey === item.key);
  return { id: item.id, title: item.title, start: item.projected_start, end: item.projected_end, days: Math.max(1, daysBetween(item.projected_start, item.projected_end) + 1), minutes: item.estimated_minutes,
   checkpoints: [...(item.checkpoints ?? [])].sort((a, b) => a.date.localeCompare(b.date)), done: members.filter(session => session.done).length, total: members.length, started: item.projected_start <= today, startsIn: daysBetween(today, item.projected_start) };
 });
 const lastEnd = rows.length ? rows[rows.length - 1].end : null;
 const buffer = lastEnd && target && target > lastEnd ? daysBetween(lastEnd, target) : 0;
 const current = rows.find(row => row.start <= today && today <= row.end) ?? rows.find(row => row.start > today) ?? rows[rows.length - 1] ?? null;
 return { rows, buffer, current: current?.id ?? null };
}

export function monthTicks(from: string, to: string, count = 5) {
 const span = daysBetween(from, to);
 return Array.from({ length: count }, (_, index) => monthName(addDays(from, Math.round(span * index / (count - 1)))));
}
