"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePhoneLayout } from '@/components/ui/use-phone-layout';
import { MonthView, TodayView, WeekView } from './calendar-views';
import { useNowMinute, useTaskEditor, type RoadmapActions, type ViewContext, type ViewName } from './day-list';
import { Backlog, backlogItems } from './backlog';
import { Overview, markOverviewShown, overviewShown } from './overview';
import { WeekOverview, markWeekOverviewShown, weekOverviewShown } from './week-overview';
import { MilestonesView, ProgressView } from './progress-views';
import { LockedWeek, detailLocked, planningState } from './weekly-planning';
import { fullDate, weekStart } from './roadmap-calendar';
import { currentMilestone, daysBetween, lockLabel, planSessions, weekLock } from './roadmap-day';
import { PipPlanLock } from '@/components/ui/pip-plan-lock';
import type { SkillOption } from './task-form';
import { FirstWeekFailed, weekBrief } from './week-brief';
import { TaskModal } from './task-modal';
import type { SkillLevel } from '@/lib/api/assessment';
import type { PlanReview, PlannedRoadmap, Planner, StudyTimeChange } from './types';
import '@/styles/roadmap-views.css';

const tabs: [ViewName, string][] = [['day', 'Today'], ['week', 'Week'], ['month', 'Month'], ['week-overview', 'Week overview'], ['progress', 'Progress'], ['backlog', 'Backlog'], ['overview', 'Overview']];
const views: ViewName[] = ['day', 'week', 'month', 'week-overview', 'milestones', 'progress', 'backlog', 'overview'];
const tabOf = (view: ViewName): ViewName => view === 'milestones' ? 'progress' : view;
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

export function RoadmapViews({ plan, review, planner, goal, version, frozen, paused = null, addFrozen, updates, openSettings, actions, weeklyPlanning, buyWeek, notices, premium = false, skillLevels, planWeek }: {
 plan: PlannedRoadmap; review: PlanReview; planner: Planner; goal: string; version: number; frozen: boolean; paused?: string | null; addFrozen?: boolean; updates: number; openSettings: (change?: StudyTimeChange) => void; actions: RoadmapActions; weeklyPlanning?: (viewWeek: (weekStart: string) => void, buyWeek: () => void, viewedWeek: string | null, request: number) => ReactNode; buyWeek: () => void; notices?: ReactNode; premium?: boolean; skillLevels?: SkillLevel[] | null; planWeek?: (weekStart: string) => void;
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
 const phone = usePhoneLayout();
 const tabBar = useRef<HTMLElement>(null);
 useEffect(() => {
  const bar = tabBar.current; const active = bar?.querySelector<HTMLElement>('[aria-current=page]');
  if (bar && active) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
 }, [place.view, phone]);
 const lockedWeek = useMemo(() => weekLock(planner.overview, premium), [planner.overview, premium]);
 const sessions = useMemo(() => planSessions(planner, plan, false, today, lockedWeek), [planner, plan, today, lockedWeek]);
 const backlogCount = useMemo(() => backlogItems(sessions).length, [sessions]);
 const catalog = useMemo(() => skillCatalog(plan, planner), [plan, planner]);
 const go = (view: ViewName, date?: string) => {
  const next = { view, date: date ?? (view === 'day' ? today : place.date) };
  setPlace(next);
  const params = new URLSearchParams(window.location.search); params.set('view', next.view);
  if (next.view === 'day' || next.view === 'week' || next.view === 'month') params.set('date', next.date); else params.delete('date');
  window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
 };
 const [planRequest, setPlanRequest] = useState(0);
 const viewedWeek = place.view === 'week' ? weekStart(place.date, plan.config.week_start_day) : null;
 const planning = planningState(planner, viewedWeek, frozen, paused);
 const weekAction = planning.week ? { title: planning.title, blocked: planning.blocked, reason: planning.reason, request: () => setPlanRequest(count => count + 1) } : null;
 const context: ViewContext = { plan, review, sessions, today, nowMinute, version, catalog, frozen, addFrozen: addFrozen ?? frozen, paused, lockedWeek, actions, go, weekAction };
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
 const viewButton = ([name, label]: [ViewName, string]) => <button
    key={name}
    popoverTarget={phone && name !== 'day' && name !== 'week' ? 'plan-views' : undefined}
    popoverTargetAction="hide"
    type="button"
    className="rv-tab"
    aria-label={name === 'backlog' ? `${label}, ${backlogCount} ${backlogCount === 1 ? 'item' : 'items'}` : undefined}
    aria-current={tabOf(place.view) === name ? 'page' : undefined}
    onClick={() => leave(name, name === 'day' ? today : name === 'week' || name === 'month' ? (place.view === 'day' || place.view === 'week' || place.view === 'month' ? place.date : today) : undefined)}
   >
    {label}{name === 'backlog' && <span className="rv-backlog-count" aria-hidden="true">{backlogCount}</span>}
   </button>;
 return <div className="rv">
  <header className="rv-head">
   <div><h1>Roadmap</h1>
    <p className="rv-meta"><span className="rv-tag sk goal">{goal}</span>{target && left !== null && left >= 0 && <span className={left ? 'rv-meta-days' : undefined}><strong>{left === 0 ? 'Today' : `${left} ${left === 1 ? 'day' : 'days'}`}</strong>{left === 0 ? ' is your target date' : <span className="rv-meta-date"> to {fullDate(target)}</span>}</span>}{list.length > 0 && <span className="rv-meta-milestone">Milestone {index + 1} of {list.length}</span>}</p>
   </div>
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
  </header>
  {notices}
  <nav ref={tabBar} className="rv-tabs" aria-label="Roadmap views">
   {phone ? <>
    {tabs.slice(0, 2).map(viewButton)}
    <button type="button" className="rv-tab" popoverTarget="plan-views"
     data-selected={place.view !== 'day' && place.view !== 'week'}>Plan <span aria-hidden="true">⌄</span></button>
    <div id="plan-views" className="phone-actions" popover="auto">
     {tabs.slice(2).map(viewButton)}
    </div>
   </> : tabs.map(viewButton)}
  </nav>
  {place.view === 'day' && <TodayView context={context} day={place.date} editor={editor} />}
  {place.view === 'week' && <>{unplannableWeek && <LockedWeek buyWeek={openBuy} weekStart={unplannableWeek} nextTokenAt={planner.week_allowance?.next_token_at} showPreview={lockedWeek(unplannableWeek) === null} />}<WeekView context={context} day={place.date} editor={editor} brief={viewedWeek ? weekBrief(planner, viewedWeek) : undefined} planWeek={failedWeek && failedWeek === viewedWeek && planWeek ? { label: 'Plan week 1', run: () => planWeek(failedWeek) } : null} /></>}
  {place.view === 'month' && <MonthView context={context} day={place.date} editor={editor} />}
  {place.view === 'milestones' && <MilestonesView context={context} planner={planner} levels={skillLevels} premium={premium} />}
  {place.view === 'progress' && <ProgressView context={context} />}
  {place.view === 'backlog' && <Backlog context={context} panel />}
  {place.view === 'week-overview' && (summaryLock === null ? <WeekOverview summary={planner.week_summary} /> : <section className="rv-card" aria-label="Week overview"><PipPlanLock label={lockLabel(summaryLock)} /></section>)}
  {place.view === 'overview' && <Overview overview={planner.overview} today={today} openSettings={change => editor.leave(() => openSettings(change))} />}
  <TaskModal context={context} editor={editor} />
  {editor.dialog}
  <FirstWeekFailed firstWeek={firstWeek} />
 </div>;
}
