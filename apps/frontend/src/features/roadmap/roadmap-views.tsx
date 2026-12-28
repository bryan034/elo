"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { busyByDay } from '../calendar/busy-times';
import { useBusyTimes } from '../calendar/use-busy-times';
import { AddTaskButton, MonthView, TodayView, WeekView, planBounds, weekRange } from './calendar-views';
import { useNowMinute, useTaskEditor, type RoadmapActions, type ViewContext, type ViewName } from './day-list';
import { Backlog, ReschedulePanel, backlogItems } from './backlog';
import { Overview, markOverviewShown, overviewShown } from './overview';
import { WeekOverview, markWeekOverviewShown, weekOverviewShown } from './week-overview';
import { MilestonesView, ProgressView } from './progress-views';
import { LockedWeek, detailLocked, planningState } from './weekly-planning';
import { addDays, addMonths, longWeekday, shortDate, monthTitle, monthKey, fullDate, weekStart } from './roadmap-calendar';
import { currentMilestone, daysBetween, lockLabel, planSessions, weekLock } from './roadmap-day';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import type { SkillOption } from './task-form';
import { FirstWeekFailed, weekBrief } from './week-brief';
import { TaskModal } from './task-modal';
import type { SkillLevel } from '@/lib/api/assessment';
import type { Session, PlanReview, PlannedRoadmap, Planner, StudyTimeChange } from './types';
import '@/styles/roadmap-views.css';
import './schedule.css';

const scheduleTabs = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']] as const;
const overviewTabs = [['overview', 'Full plan'], ['week-overview', 'Week overview'], ['milestones', 'Milestones']] as const;
const isSchedule = (view: ViewName) => scheduleTabs.some(([name]) => name === view);
const views: ViewName[] = ['day', 'week', 'month', 'week-overview', 'milestones', 'progress', 'backlog', 'overview'];
const isDay = (value: string | null): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));

export function skillCatalog(plan: PlannedRoadmap, planner: Planner): SkillOption[] {
 const seen = new Set<string>(); const options: SkillOption[] = [];
 const add = (name: string | null | undefined, group: string) => { const key = name?.trim().toLowerCase(); if (key && !seen.has(key)) { seen.add(key); options.push({ name: name!.trim(), group }); } };
 [...plan.gaps].sort((a, b) => a.priority - b.priority).forEach(gap => add(gap.name, 'In this plan'));
 plan.assessment.skill_profile?.skills.forEach(skill => add(skill.name, 'Skills Profile'));
 planner.inputs.skills.forEach(skill => add(skill.name, 'Skills Profile'));
 return options;
}
const hasExplicitView = () => typeof window !== 'undefined' && views.includes(new URLSearchParams(window.location.search).get('view') as ViewName);
function readAddress(today: string, fallback?: { view: ViewName; date: string }): { view: ViewName; date: string } {
 if (typeof window === 'undefined') return fallback ?? { view: 'day', date: today };
 const params = new URLSearchParams(window.location.search); const view = params.get('view'); const date = params.get('date');
 if (!views.includes(view as ViewName) && fallback) return fallback;
 return { view: views.includes(view as ViewName) ? view as ViewName : 'day', date: isDay(date) ? date : today };
}

export function RoadmapViews({ token, refresh, plan, review, planner, goal, version, frozen, paused = null, addFrozen, updates, openSettings, actions, weeklyPlanning, buyWeek, notices, premium = false, skillLevels, planWeek }: {
 token: string; refresh: () => void; plan: PlannedRoadmap; review: PlanReview; planner: Planner; goal: string; version: number; frozen: boolean; paused?: string | null; addFrozen?: boolean; updates: number; openSettings: (change?: StudyTimeChange) => void; actions: RoadmapActions; weeklyPlanning?: (viewWeek: (weekStart: string) => void, buyWeek: () => void, viewedWeek: string | null, request: number) => ReactNode; buyWeek: () => void; notices?: ReactNode; premium?: boolean; skillLevels?: SkillLevel[] | null; planWeek?: (weekStart: string) => void;
}) {
 const today = review.remaining.resolved.today;
 const firstWeek = planner.first_week;
 const failedWeek = firstWeek?.status === 'failed' && firstWeek.week_start ? firstWeek.week_start : null;
 const upcomingWeek = firstWeek?.status === 'planned' && firstWeek.week_start && firstWeek.week_start > today ? firstWeek.week_start : null;
 const [firstLanding] = useState(() => !failedWeek && firstWeek?.status === 'planned' && !!planner.overview && !hasExplicitView() && !overviewShown(plan.id));
 const blockId = planner.week_summary?.block_id ?? null;
 const [landedBlock] = useState(blockId);
 const [weekLanding] = useState(() => !firstLanding && !failedWeek && !!blockId && !hasExplicitView() && !weekOverviewShown(blockId));
 const [place, setPlace] = useState(() => readAddress(today, firstLanding ? { view: 'overview', date: today } : weekLanding ? { view: 'week-overview', date: today } : failedWeek || upcomingWeek ? { view: 'week', date: (failedWeek || upcomingWeek)! } : undefined));
 useEffect(() => { if (firstLanding) markOverviewShown(plan.id); }, [firstLanding, plan.id]);
 useEffect(() => {
  if (!blockId) return;
  if (blockId === landedBlock) { if (firstLanding || weekLanding) markWeekOverviewShown(blockId); return; }
  if (weekOverviewShown(blockId)) return;
  markWeekOverviewShown(blockId);
  setPlace(current => ({ view: 'week-overview', date: current.date }));
 }, [blockId, landedBlock, firstLanding, weekLanding]);
 const nowMinute = useNowMinute(plan.config.time_zone);
 const { busy, failed } = useBusyTimes(token, refresh);
 const busyDays = useMemo(() => busyByDay(busy, plan.config.time_zone), [busy, plan.config.time_zone]);
 const [lastSchedule, setLastSchedule] = useState<ViewName>('day');
 const scroll = useRef<{ week: string; top: number; left: number } | null>(null);
 useEffect(() => { if (isSchedule(place.view)) setLastSchedule(place.view); }, [place.view]);
 const lockedWeek = useMemo(() => weekLock(planner.overview, premium), [planner.overview, premium]);
 const sessions = useMemo(() => planSessions(planner, plan, false, today, lockedWeek), [planner, plan, today, lockedWeek]);
 const backlogCount = useMemo(() => backlogItems(sessions).length, [sessions]);
 const catalog = useMemo(() => skillCatalog(plan, planner), [plan, planner]);
 const go = (view: ViewName, date?: string) => {
  const next = { view, date: date ?? (view === 'day' ? today : place.date) };
  setPlace(next);
  const params = new URLSearchParams(window.location.search); params.set('view', next.view);
  params.set('date', next.date);
  window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
 };
 const [planRequest, setPlanRequest] = useState(0);
 const viewedWeek = place.view === 'week' ? weekStart(place.date, plan.config.week_start_day) : null;
 const planning = planningState(planner, viewedWeek, frozen, paused);
 const weekAction = planning.week ? { title: planning.title, blocked: planning.blocked, reason: planning.reason, request: () => setPlanRequest(count => count + 1) } : null;
 const [movingId, setMovingId] = useState<string | null>(null);
 const moving = sessions.find(item => item.id === movingId && item.status !== 'completed');
 const [receipt, setReceipt] = useState<{ message: string; before: Session; version: number } | null>(null);
 const moveDialog = useRef<HTMLDialogElement>(null);
 useEffect(() => { if (moving) moveDialog.current?.showModal(); }, [moving?.id]);
 const onMoved = (before: Session, message: string) => setReceipt({ message, before, version: version + 1 });
 const context: ViewContext = { onMoved, reschedule: session => setMovingId(session.id), busyDays, plan, review, sessions, today, nowMinute, version, catalog, frozen, addFrozen: addFrozen ?? frozen, paused, lockedWeek, actions, go, weekAction };
 const editor = useTaskEditor(context);
 const balance = planner.week_allowance?.week_tokens ?? planner.week_tokens;
 const openBuy = () => editor.leaveNew(() => editor.leave(buyWeek));
 useEffect(() => {
  const url = new URL(window.location.href); const id = url.searchParams.get('task');
  if (!id) return;
  url.searchParams.delete('task'); window.history.replaceState(window.history.state, '', url);
  const linked = sessions.find(item => item.id === id);
  if (!linked) return;
  document.querySelector('.rv-tabs')?.scrollIntoView?.();
  editor.open(id);
 }, []);
 const leave = (view: ViewName, date?: string) => editor.leave(() => { editor.cancelNew(); go(view, date); });
 useEffect(() => { const back = () => setPlace(readAddress(today)); window.addEventListener('popstate', back); return () => window.removeEventListener('popstate', back); }, [today]);
 const target = plan.config.target_date; const left = target ? daysBetween(today, target) : null;
 const { list, index } = currentMilestone(plan);
 const unplannableWeek = viewedWeek && !planner.week_blocks?.some(block => block.week_start === viewedWeek) && detailLocked(planner, premium, viewedWeek) ? planner.outline_active?.weeks?.find(week => week.week_start === viewedWeek)?.week_start : undefined;
 const summaryLock = planner.week_summary ? lockedWeek(planner.week_summary.week_start) : null;
 const schedule = isSchedule(place.view);
 const overview = overviewTabs.some(([name]) => name === place.view);
 const { view, date } = place;
 const { first, last } = planBounds(context);
 const month = view === 'month';
 const step = view === 'week' ? 7 : 1;
 const shift = (delta: number) => month ? addMonths(date, delta) : addDays(date, delta * step);
 const back = month ? monthKey(shift(-1)) >= monthKey(first) : (viewedWeek ?? date) > first;
 const ahead = month ? monthKey(shift(1)) <= monthKey(last) : (viewedWeek ? addDays(viewedWeek, 6) : date) < last;
 const title = month ? monthTitle(date) : viewedWeek ? weekRange(date, plan.config.week_start_day) : `${longWeekday(date)}, ${shortDate(date)}`;
 const tab = (name: ViewName, label: string, selected = name === view) => <button key={label} type="button"
  aria-current={selected ? 'page' : undefined}
  aria-label={name === 'backlog' ? `Backlog, ${backlogCount} ${backlogCount === 1 ? 'item' : 'items'}` : undefined}
  onClick={() => leave(name, date)}>
   {label}{name === 'backlog' && <span className="rv-backlog-count" aria-hidden="true">{backlogCount}</span>}
 </button>;
 return <div className="rv schedule">
  <nav className="schedule-nav" aria-label="Roadmap views">
   <div className="rv-head">
    <h1>Roadmap</h1>
    <div className="rv-tabs">
     {tab(lastSchedule, 'Schedule', schedule)}
     {tab('backlog', 'Backlog')}
     {tab('overview', 'Overview', overview)}
     {tab('progress', 'Progress')}
    </div>
    <AddTaskButton disabled={addFrozen ?? frozen} onClick={() => editor.startNew(schedule ? date : today)} />
   </div>
   <div className="schedule-tools">
    <p className="rv-meta"><span className="rv-tag sk goal">{goal}</span>{left != null && left >= 0 && target && <span title={fullDate(target)}>{left === 0 ? 'Target today' : `${left} days left`}</span>}{list.length > 0 && <span className="rv-meta-milestone">Milestone {index + 1} of {list.length}</span>}</p>
    <div className="rv-controls">
     <button type="button" className="rv-btn" onClick={() => editor.leave(() => openSettings())} aria-label={updates ? `Plan settings, ${updates} ${updates === 1 ? 'update' : 'updates'}` : undefined}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>Plan settings{updates > 0 && <span className="rv-badge" aria-hidden="true">{updates}</span>}
     </button>
     <div className="rv-week-controls">
      {!premium && <button type="button" className="rv-btn rv-tokens" aria-label={balance === undefined ? "Week tokens" : `Week tokens · ${balance}`} aria-haspopup="dialog" onClick={openBuy}>
       {balance === undefined && <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v10m-5-5h10" /></svg>}
       Week tokens{balance !== undefined && <span className="rv-token-count">{balance}</span>}
      </button>}
      {weeklyPlanning?.(weekStart => leave('week', weekStart), openBuy, viewedWeek, planRequest)}
     </div>
    </div>
   </div>
   {notices}
   {schedule && failed && <p className="rv-note" role="status">Calendar busy times may be out of date. Check Calendar connections in Settings.</p>}
   {moving && <dialog ref={moveDialog} className="schedule-dialog" aria-labelledby="move-title" onCancel={() => setMovingId(null)}>
    <h2 id="move-title">Move {moving.title}</h2>
    <ReschedulePanel session={moving} context={context} onClose={() => setMovingId(null)} onMoved={message => {
     setMovingId(null);
     onMoved(moving, message);
    }} />
   </dialog>}
   {receipt && receipt.version === version && <div className="schedule-receipt" role="status">
    {receipt.message}
    {!receipt.before.missed && <button className="rv-link" type="button" disabled={frozen} onClick={async () => {
     const { id, date, start_time } = receipt.before;
     if (await actions.saveSession(id, { date, start_time }, false)) setReceipt(null);
    }}>Undo</button>}
    <button type="button" className="rv-ico" aria-label="Dismiss move confirmation" onClick={() => setReceipt(null)}>×</button>
   </div>}
   {unplannableWeek && <LockedWeek buyWeek={openBuy} weekStart={unplannableWeek} nextTokenAt={planner.week_allowance?.next_token_at} showPreview={lockedWeek(unplannableWeek) === null} />}
   {schedule && <div className="schedule-bar">
    <div className="schedule-period">
     <h2>{title}</h2>
     {[-1, 1].map(delta => <button type="button" key={delta} className="rv-ico" disabled={delta < 0 ? !back : !ahead}
      aria-label={`${delta < 0 ? 'Previous' : 'Next'} ${view}`} onClick={() => leave(view, shift(delta))}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={delta < 0 ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></svg>
     </button>)}
     {date !== today && <button type="button" className="rv-btn sm" onClick={() => leave(view, today)}>Today</button>}
    </div>
    <div className="schedule-switch">{scheduleTabs.map(([name, label]) => tab(name, label))}</div>
   </div>}
   {overview && <div className="schedule-switch">{overviewTabs.map(([name, label]) => tab(name, label))}</div>}
  </nav>
  {place.view === 'day' && <TodayView context={context} day={place.date} editor={editor} />}
  {place.view === 'week' && <WeekView scroll={scroll} summary={planner.week_summary?.week_start === viewedWeek && summaryLock === null ? planner.week_summary : undefined} context={context} day={place.date} editor={editor} brief={viewedWeek ? weekBrief(planner, viewedWeek) : undefined} planWeek={failedWeek && failedWeek === viewedWeek && planWeek ? { label: 'Plan week 1', run: () => planWeek(failedWeek) } : null} />}
  {place.view === 'month' && <MonthView context={context} day={place.date} editor={editor} />}
  {place.view === 'milestones' && <MilestonesView context={context} planner={planner} levels={skillLevels} premium={premium} />}
  {place.view === 'progress' && <ProgressView context={context} />}
  {place.view === 'backlog' && <Backlog context={context} editor={editor} />}
  {place.view === 'week-overview' && planner.week_summary && <button className="rv-btn sm schedule-return" type="button" onClick={() => leave('week', planner.week_summary!.week_start)}>Open week</button>}
  {place.view === 'week-overview' && (summaryLock === null ? <WeekOverview summary={planner.week_summary} /> : <section className="rv-card" aria-label="Week overview"><PipPlanLock label={lockLabel(summaryLock)} /></section>)}
  {place.view === 'overview' && <Overview overview={planner.overview} today={today} openSettings={change => editor.leave(() => openSettings(change))} />}
  <TaskModal context={context} editor={editor} />
  {editor.dialog}
  <FirstWeekFailed firstWeek={firstWeek} />
 </div>;
}
