import { addDays, weekDates, weekStart } from './roadmap-calendar';
import type { BlackoutRule, PlanMilestone, PlannedRoadmap, Planner, PlannerConfig, Session, TaskCategory } from './types';

export const toMinutes = (clock: string) => { const [hour, minute] = clock.split(':').map(Number); return hour * 60 + minute; };
export const toClock = (minutes: number) => { const value = Math.min(Math.max(minutes, 0), 1439); return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; };
export const shortLength = (minutes: number) => { const hours = Math.floor(minutes / 60), rest = Math.round(minutes % 60); return hours && rest ? `${hours}h ${rest}m` : hours ? `${hours}h` : `${rest}m`; };
export const clockText = (clock: string) => clock.replace(/^0(?=\d:)/, '');
export const spanText = (start: number, end: number) => `${clockText(toClock(start))}–${end >= 1440 ? '24:00' : clockText(toClock(end))}`;
export const spacedSpanText = (start: number, end: number) => spanText(start, end).replace('–', ' – ');
export const timeRange = (session: Pick<Session, 'start_time' | 'duration_minutes'>) => session.start_time ? spanText(toMinutes(session.start_time), toMinutes(session.start_time) + session.duration_minutes) : 'Anytime';
export const isDone = (session: Session) => session.status === 'completed';
export const weekdayIndex = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
const sum = (items: Session[]) => items.reduce((total, item) => total + item.duration_minutes, 0);
export const minutesOf = sum;

export function planSessions(planner: Planner, plan: PlannedRoadmap, preview: boolean, today: string, lockedWeek?: WeekLock): Session[] {
 const rows = preview ? planner.candidate_sessions : planner.active_sessions;
 if (rows) return rows;
 return plan.assignments.filter(item => !lockedWeek || lockedWeek(item.date) === null).map(item => {
  const milestone = plan.milestones.find(entry => entry.key === item.milestone_key);
  const fallback = item.gap_id ? [item.gap_id] : milestone?.gap_ids || [];
  const ids = item.gap_ids?.length ? item.gap_ids : item.skill_gap_ids ?? (fallback.length === 1 ? fallback : []);
  const notes = plan.editable_tasks?.find(task => task.id === item.task_id)?.notes ?? null;
  return { id: item.id, task_id: item.task_id || item.id, title: item.title || item.task, instructions: item.task, completion_criterion: item.completion_criterion, date: item.date, start_time: item.start_time, duration_minutes: item.duration_minutes,
   status: item.status, completed_at: item.completed_at, missed: item.status !== 'completed' && item.date < today, origin: 'generated' as const, kind: item.kind, milestone_key: item.milestone_key,
   skills: plan.gaps.filter(gap => ids.includes(gap.id)).map(gap => ({ name: gap.name, gap_id: gap.id })), notes,
   category: null, outcome: null, steps: null, check_questions: [], prerequisites: [], repeat_of: null, feel: null };
 });
}

export const CATEGORY_LABELS: Record<TaskCategory, string> = { practice: 'Practice', learn: 'Learn', review: 'Review', project: 'Project', interview_prep: 'Interview prep' };
export const listOrder = (a: Session, b: Session) => Number(isDone(a)) - Number(isDone(b)) || (a.start_time ?? '99:99').localeCompare(b.start_time ?? '99:99') || a.title.localeCompare(b.title);
export const earliestTaskStart = (date: string, today: string, nowMinute: number | null) => date === today ? nowMinute ?? 0 : 0;
export const isOverdue = (session: Session, today: string, nowMinute: number | null) => session.date < today || (session.date === today && session.start_time !== null && nowMinute !== null && toMinutes(session.start_time) + session.duration_minutes <= nowMinute);
export const onDay = (sessions: Session[], day: string) => sessions.filter(item => item.date === day);

/** The 1-based number of the locked overview week holding a date, or null when the date is open. */
export type WeekLock = (date: string) => number | null;
export function weekLock(overview: Planner['overview'], premium: boolean): WeekLock {
 const weeks = premium ? [] : overview?.weeks ?? [];
 return date => { const index = weeks.findIndex(week => week.locked && week.start_date <= date && date <= week.end_date); return index < 0 ? null : index + 1; };
}

export const lockLabel = (firstWeek: number, lastWeek = firstWeek) => firstWeek === lastWeek ? `Week ${firstWeek} requires Premium` : `Weeks ${firstWeek}–${lastWeek} require Premium`;
export const milestoneLockLabel = (first: number, last = first) => first === last ? `Milestone ${first} requires Premium` : `Milestones ${first}–${last} require Premium`;
/** Groups neighbouring non-null week numbers into runs of column indexes. */
export function weekRuns(weekNumbers: (number | null)[]) {
 const runs: { from: number; to: number; firstWeek: number; lastWeek: number }[] = [];
 weekNumbers.forEach((week, index) => {
  if (week === null) return;
  const run = runs[runs.length - 1];
  if (run?.to === index - 1) { run.to = index; run.lastWeek = week; } else runs.push({ from: index, to: index, firstWeek: week, lastWeek: week });
 });
 return runs;
}

/** Splits a month grid into row groups, giving each unbroken span of locked dates one lock below the rows it covers. */
export function monthLockGroups<Row extends { dates: string[] }>(rows: Row[], lockedWeek: WeekLock) {
 const runs = weekRuns(rows.flatMap(row => row.dates.map(lockedWeek)));
 const groups: { rows: Row[]; lock: { label: string; gridColumn: string } | null }[] = [];
 for (let index = 0; index < rows.length;) {
  const run = runs.find(item => Math.floor(item.from / 7) === index);
  const last = run ? Math.floor(run.to / 7) : index;
  groups.push({ rows: rows.slice(index, last + 1), lock: run ? { label: lockLabel(run.firstWeek, run.lastWeek), gridColumn: last === index ? `${run.from % 7 + 1} / ${run.to % 7 + 2}` : '1 / -1' } : null });
  index = last + 1;
 }
 return groups;
}

export function studyBlocks(config: PlannerConfig, day: string) {
 const spans = config.blocks.filter(block => block.day === weekdayIndex(day) && (block.kind === 'preferred' || config.use_backup)).map(block => [toMinutes(block.start_time), toMinutes(block.start_time) + block.duration_minutes]).sort((a, b) => a[0] - b[0]);
 const merged: number[][] = [];
 for (const [start, end] of spans) { const last = merged[merged.length - 1]; if (last && start <= last[1]) last[1] = Math.max(last[1], end); else merged.push([start, end]); }
 return merged;
}

const dayNumber = (day: string) => Number(day.slice(8));
const monthLength = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
export function blackoutOn(rule: BlackoutRule, day: string) {
 if (day < rule.start_date || (rule.end_date && day > rule.end_date)) return false;
 const interval = Math.max(rule.interval, 1);
 if (rule.frequency === 'once') return day === rule.start_date;
 if (rule.frequency === 'daily') return daysBetween(rule.start_date, day) % interval === 0;
 if (rule.frequency === 'weekly') return rule.weekdays.includes(weekdayIndex(day)) && daysBetween(weekStart(rule.start_date), weekStart(day)) / 7 % interval === 0;
 const months = (Number(day.slice(0, 4)) - Number(rule.start_date.slice(0, 4))) * 12 + Number(day.slice(5, 7)) - Number(rule.start_date.slice(5, 7));
 return months % interval === 0 && dayNumber(day) === Math.min(dayNumber(rule.start_date), monthLength(day));
}
export const blockedOutDay = (config: PlannerConfig, day: string) => (config.blackouts ?? []).some(rule => !rule.start_time && !rule.end_time && blackoutOn(rule, day));

export function nextFree(config: PlannerConfig, day: string, others: Session[], minutes: number, from = 0) {
 const busy = [
  ...others.flatMap(item => item.start_time ? [[toMinutes(item.start_time), toMinutes(item.start_time) + item.duration_minutes]] : []),
  ...(config.blackouts ?? []).filter(rule => blackoutOn(rule, day)).map(rule => [rule.start_time ? toMinutes(rule.start_time) : 0, rule.end_time ? toMinutes(rule.end_time) : 1440]),
 ];
 const free = (start: number) => start + minutes <= 1440 && !busy.some(([low, high]) => start < high && start + minutes > low);
 const blocks = studyBlocks(config, day);
 for (const [low, high] of blocks) for (let start = Math.max(Math.ceil(low / 15) * 15, Math.ceil(from / 15) * 15); start + minutes <= high; start += 15) if (free(start)) return toClock(start);
 const after = blocks.length ? blocks[blocks.length - 1][1] : 19 * 60;
 for (let start = Math.max(Math.ceil(after / 15) * 15, Math.ceil(from / 15) * 15); start + minutes <= 1440; start += 15) if (free(start)) return toClock(start);
 return null;
}
export const clashWith = (others: Session[], start: string | null, minutes: number) => start ? others.find(item => item.start_time && toMinutes(item.start_time) < toMinutes(start) + minutes && toMinutes(item.start_time) + item.duration_minutes > toMinutes(start)) : undefined;

/** The unfinished timed task running at `nowMinute` today, if any. */
export function currentSession(sessions: Session[], today: string, nowMinute: number | null) {
 if (nowMinute === null) return null;
 return onDay(sessions, today).filter(item => !isDone(item) && item.start_time).sort(listOrder).find(item => toMinutes(item.start_time!) <= nowMinute && nowMinute < toMinutes(item.start_time!) + item.duration_minutes) ?? null;
}
/** Back-to-back or overlapping timed tasks merged into the day's study blocks, as [start, end] minutes. */
export function taskBlocks(sessions: Session[]) {
 const spans = sessions.filter(item => item.start_time).map(item => [toMinutes(item.start_time!), toMinutes(item.start_time!) + item.duration_minutes]).sort((a, b) => a[0] - b[0]);
 const merged: number[][] = [];
 for (const [start, end] of spans) { const last = merged[merged.length - 1]; if (last && start <= last[1]) last[1] = Math.max(last[1], end); else merged.push([start, end]); }
 return merged;
}

export function weekSummary(sessions: Session[], day: string, today: string, goal: number, startDay = 0) {
 const dates = weekDates(day, startDay), items = sessions.filter(item => dates.includes(item.date));
 const done = items.filter(isDone), due = items.filter(item => item.date <= today);
 const doneMinutes = sum(done), planned = sum(items);
 const scheduled = Math.min(Math.max(planned, doneMinutes), goal || planned);
 return { dates, items, done: done.length, total: items.length, due: due.length, behind: Math.max(due.length - due.filter(isDone).length, 0), doneMinutes, planned, goal,
  scheduledLeft: Math.max(scheduled - doneMinutes, 0), gap: Math.max(goal - Math.max(planned, doneMinutes), 0), toGo: Math.max(goal - doneMinutes, 0) };
}

export const orderedMilestones = (plan: PlannedRoadmap) => [...plan.milestones].sort((a, b) => a.projected_end.localeCompare(b.projected_end) || a.projected_start.localeCompare(b.projected_start));
export function currentMilestone(plan: PlannedRoadmap) {
 const list = orderedMilestones(plan); const index = list.findIndex(item => !item.outcome.demonstrated);
 return { list, index: index < 0 ? list.length - 1 : index, current: list.length ? list[index < 0 ? list.length - 1 : index] : null, allReached: list.length > 0 && index < 0 };
}
export function nextCheckpoint(plan: PlannedRoadmap) {
 const open = orderedMilestones(plan).flatMap(milestone => (milestone.checkpoints || []).filter(item => !item.reached_at).map(checkpoint => ({ milestone, checkpoint })));
 return open.sort((a, b) => a.checkpoint.date.localeCompare(b.checkpoint.date))[0] || null;
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
export const inDays = (today: string, day: string) => { const count = daysBetween(today, day); return count === 0 ? 'Today' : count === 1 ? 'Tomorrow' : count > 1 ? `In ${count} days` : count === -1 ? '1 day ago' : `${-count} days ago`; };
export function milestoneProgress(milestone: PlanMilestone, sessions: Session[], today: string) {
 const members = sessions.filter(item => item.milestone_key === milestone.key), done = members.filter(isDone);
 const doneMinutes = sum(done);
 return { total: members.length, done: done.length, expected: members.filter(item => item.date <= today).length, doneMinutes, totalMinutes: doneMinutes + milestone.estimated_minutes,
  percent: milestone.outcome.demonstrated ? 100 : doneMinutes + milestone.estimated_minutes ? Math.round(doneMinutes / (doneMinutes + milestone.estimated_minutes) * 100) : 0 };
}

export function skillCounts(sessions: Session[]) {
 const rows = new Map<string, { name: string; done: number; total: number; minutes: number }>();
 for (const item of sessions) for (const skill of item.skills) {
  const row = rows.get(skill.name) || { name: skill.name, done: 0, total: 0, minutes: 0 };
  row.total += 1; if (isDone(item)) { row.done += 1; row.minutes += item.duration_minutes / item.skills.length; }
  rows.set(skill.name, row);
 }
 return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export type Bar = { key: string; label: string; done: number; planned: number; when: 'past' | 'now' | 'ahead' };
export function progressBars(sessions: Session[], today: string, measure: 'tasks' | 'hours', group: 'day' | 'week', planStart: string, planEnd: string): Bar[] {
 const value = (items: Session[]) => measure === 'tasks' ? items.length : sum(items);
 if (group === 'day') {
  let done = 0, planned = 0;
  return weekDates(today).map(day => {
   const items = onDay(sessions, day);
   if (measure === 'tasks') { done += items.filter(isDone).length; planned += items.length; return { key: day, label: day, done, planned, when: day < today ? 'past' as const : day === today ? 'now' as const : 'ahead' as const }; }
   return { key: day, label: day, done: value(items.filter(isDone)), planned: value(items), when: day < today ? 'past' as const : day === today ? 'now' as const : 'ahead' as const };
  });
 }
 const bars: Bar[] = []; const current = weekStart(today);
 const first = weekStart(planStart < today ? planStart : today); const last = weekStart(planEnd > today ? planEnd : today);
 const from = [first, addDays(current, -14)].sort()[1], to = [last, addDays(from, 28)].sort()[0];
 for (let monday = from; monday <= to; monday = addDays(monday, 7)) {
  const items = sessions.filter(item => item.date >= monday && item.date <= addDays(monday, 6));
  bars.push({ key: monday, label: monday, done: value(items.filter(isDone)), planned: value(items), when: monday < current ? 'past' : monday === current ? 'now' : 'ahead' });
 }
 return bars;
}

export function studyStreak(sessions: Session[], today: string) {
 const first = sessions.map(item => item.date).sort()[0];
 if (!first) return 0;
 let streak = 0;
 for (let day = today; day >= first; day = addDays(day, -1)) {
  const items = onDay(sessions, day);
  if (!items.length) continue;
  if (items.some(isDone)) streak += 1; else if (day !== today) break;
 }
 return streak;
}
export function recentPace(sessions: Session[], today: string, planStart: string) {
 const current = weekStart(today); const weeks: number[] = [];
 for (let monday = addDays(current, -7); monday >= weekStart(planStart) && weeks.length < 3; monday = addDays(monday, -7)) weeks.push(sum(sessions.filter(item => isDone(item) && item.date >= monday && item.date <= addDays(monday, 6))));
 if (!weeks.length) return { minutes: sum(sessions.filter(item => isDone(item) && item.date >= current && item.date <= today)), weeks: 0 };
 return { minutes: Math.round(weeks.reduce((a, b) => a + b, 0) / weeks.length), weeks: weeks.length };
}
