import { describe, expect, it } from 'vitest';
import { sessionTime } from './phone-today';
import { daysBetween, duration, homeSessions, monthTicks, nextCheckpoint, orderedCheckpoints, timeline, todayPlan, weekDays, weekPace, weekStart, type HomeSession } from './home-data';
import type { Planner, PlanMilestone } from '@/features/roadmap/types';

const session = (id: string, date: string, done = false, extra: Partial<HomeSession> = {}): HomeSession => ({ id, taskId: `t-${id}`, title: `Task ${id}`, instructions: '', criterion: '', date, startTime: '19:00', minutes: 30, done, missed: false, completedAt: done ? `${date}T20:00:00Z` : null, milestoneKey: 'm1', skills: [], ...extra });
const milestone = (key: string, start: string, end: string, checkpoints: { title: string; date: string; reached?: boolean }[] = []) => ({ id: `id-${key}`, key, title: `Milestone ${key}`, estimated_minutes: 3000, projected_start: start, projected_end: end, checkpoints: checkpoints.map((item, index) => ({ key: `c${index}`, title: item.title, date: item.date, reached_at: item.reached ? `${item.date}T10:00:00Z` : null })) }) as unknown as PlanMilestone;

describe('dates', () => {
 // Value: protects=phone agenda clock preferences and flexible sessions; fails_when=noon and midnight swap or unscheduled tasks show a time;
 // why_new=mobile layout tests check order and navigation only; seam=none; no_claim=rendered layout
 it('distinguishes midnight, noon and flexible sessions in the selected clock format', () => {
  expect(sessionTime('00:05', '12h')).toBe('12:05 am');
  expect(sessionTime('12:05', '12h')).toBe('12:05 pm');
  expect(sessionTime('13:05', '24h')).toBe('13:05');
  expect(sessionTime(null, '24h')).toBe('Anytime');
 });
 it('finds the Monday of a week and the days between dates', () => {
  expect(weekStart('2026-11-15')).toBe('2026-11-09');
  expect(weekStart('2026-11-09')).toBe('2026-11-09');
  expect(daysBetween('2026-11-15', '2027-10-14')).toBe(333);
 });
 it('spreads month labels from today to the target', () => {
  expect(monthTicks('2026-11-15', '2027-10-14')).toEqual(['Nov', 'Feb', 'May', 'Jul', 'Oct']);
 });
});

describe('today and this week', () => {
 it('keeps the phone agenda in time order as tasks finish, with flexible tasks last', () => {
  const today = '2030-01-09';
  const sessions = [session('anytime', today, false, { startTime: null }), session('evening', today),
   session('morning', today, true, { startTime: '09:00' }), session('tomorrow', '2030-01-10')];
  const day = todayPlan(sessions, today, 'time');
  expect(day.items.map(item => item.id)).toEqual(['morning', 'evening', 'anytime']);
  expect(day.done).toBe(1);
  expect(day.next?.id).toBe('tomorrow');
 });

 it('lists today’s sessions in time order with done ones last, and the next session after today', () => {
  const all = [session('late', '2026-11-11', false, { startTime: '20:00' }), session('early', '2026-11-11', true, { startTime: '08:00', minutes: 45 }), session('old', '2026-11-10', false, { missed: true }), session('tomorrow', '2026-11-12')];
  const day = todayPlan(all, '2026-11-11');
  expect(day.items.map(item => item.id)).toEqual(['late', 'early']);
  expect(day).toMatchObject({ done: 1, minutes: 75, doneMinutes: 45 });
  expect(day.next?.id).toBe('tomorrow');
  expect(todayPlan([], '2026-11-11')).toMatchObject({ items: [], done: 0, next: null });
 });
 it('marks each day of the current week as none, planned, missed or done', () => {
  const days = weekDays([session('a', '2026-11-09', true), session('b', '2026-11-10', false, { missed: true }), session('c', '2026-11-11'), session('d', '2026-11-11', true)], '2026-11-15');
  expect(days.map(day => day.letter).join('')).toBe('MTWTFSS');
  expect(days.map(day => day.state)).toEqual(['done', 'missed', 'planned', 'none', 'none', 'none', 'none']);
  expect(days[6]).toMatchObject({ date: '2026-11-15', today: true });
 });
 it('counts the week’s sessions and is on target when nothing is missed', () => {
  const pace = weekPace([session('a', '2026-11-09', true), session('b', '2026-11-11'), session('c', '2026-11-13'), session('n', '2026-11-17')], '2026-11-11');
  expect(pace).toMatchObject({ total: 3, done: 1, minutes: 90, doneMinutes: 30, status: 'on', backlog: { count: 0, minutes: 0, since: null } });
  expect(pace.next?.id).toBe('n');
 });
 it('is behind by every missed session, including earlier weeks, and ahead when a later session is already done', () => {
  const behind = weekPace([session('old', '2026-11-03', false, { missed: true }), session('b', '2026-11-10', false, { missed: true, minutes: 60 }), session('c', '2026-11-13', true)], '2026-11-11');
  expect(behind).toMatchObject({ status: 'behind', backlog: { count: 2, minutes: 90, since: '2026-11-03' } });
  expect(weekPace([session('c', '2026-11-13', true)], '2026-11-11').status).toBe('ahead');
 });
 it('writes durations in minutes, then hours and minutes', () => {
  expect([duration(30), duration(60), duration(90)]).toEqual(['30 min', '1h', '1h 30m']);
 });
});

describe('checkpoints and the timeline', () => {
 it('finds the next checkpoint not yet reached with its milestone’s progress', () => {
  const plan = [milestone('m1', '2026-11-24', '2026-11-29', [{ title: 'Done one', date: '2026-11-25', reached: true }, { title: 'Flow recorded', date: '2026-11-26' }])];
  const found = nextCheckpoint(plan, [session('a', '2026-11-24', true), session('b', '2026-11-25')], '2026-11-15');
  expect(found).toMatchObject({ number: 2, title: 'Flow recorded', days: 11, total: 2, done: 1 });
  expect(nextCheckpoint([milestone('m1', '2026-11-24', '2026-11-29')], [], '2026-11-15')).toBeNull();
 });
 it('picks the earliest unreached checkpoint that is not already past, numbered across the whole plan', () => {
  const plan = [
   milestone('m2', '2026-12-01', '2026-12-20', [{ title: 'Late', date: '2026-12-18' }]),
   milestone('m1', '2026-11-01', '2026-11-30', [{ title: 'Missed', date: '2026-11-10' }, { title: 'Soon', date: '2026-12-05' }]),
  ];
  expect(orderedCheckpoints(plan).map(row => [row.number, row.checkpoint.title])).toEqual([[1, 'Missed'], [2, 'Soon'], [3, 'Late']]);
  expect(nextCheckpoint(plan, [], '2026-11-20')).toMatchObject({ number: 2, title: 'Soon' });
  expect(nextCheckpoint(plan, [], '2026-12-05')).toMatchObject({ number: 2, days: 0 });
  expect(nextCheckpoint(plan, [], '2026-12-19')).toBeNull();
 });
 it('lays milestones out by length with the buffer before the target date and names the current one', () => {
  const rows = [milestone('m1', '2026-11-24', '2026-11-29'), milestone('m2', '2026-11-30', '2027-05-30')];
  const result = timeline(rows, [session('a', '2026-11-24', true)], '2026-11-15', '2027-06-17');
  expect(result.rows.map(row => row.days)).toEqual([6, 182]);
  expect(result.buffer).toBe(18);
  expect(result.current).toBe('id-m1');
  expect(result.rows[0]).toMatchObject({ started: false, startsIn: 9, done: 1, total: 1 });
 });
 it('reads sessions from the task view, or from assignments when the service sent none', () => {
  const plan = { gaps: [{ id: 'g1', name: 'SQL' }], milestones: [], assignments: [{ id: 'x', task: 'Write joins', title: null, completion_criterion: 'It runs', date: '2026-11-24', start_time: '19:00', duration_minutes: 30, status: 'completed', completed_at: '2026-11-24T20:00:00Z', milestone_key: 'm1', gap_id: 'g1' }] };
  const fromAssignments = homeSessions({ active: plan } as unknown as Planner);
  expect(fromAssignments[0]).toMatchObject({ title: 'Write joins', done: true, missed: false, skills: ['SQL'] });
  const missedPlan = { ...plan, assignments: [{ ...plan.assignments[0], status: 'scheduled', completed_at: null }] };
  expect(homeSessions({ active: missedPlan, active_review: { missed_assignment_ids: ['x'] } } as unknown as Planner)[0].missed).toBe(true);
  const fromTasks = homeSessions({ active: plan, active_sessions: [{ id: 's', task_id: 't', title: 'Join practice', instructions: 'Do it', completion_criterion: 'Done', date: '2026-11-24', start_time: null, duration_minutes: 20, status: 'scheduled', missed: true, milestone_key: 'm1', skills: [{ name: 'SQL' }] }] } as unknown as Planner);
  expect(fromTasks[0]).toMatchObject({ id: 's', taskId: 't', done: false, missed: true, startTime: null, skills: ['SQL'] });
  expect(homeSessions(null)).toEqual([]);
 });
});
