"use client";
import { BuyWeekDialog } from './buy-week-dialog';
import { useEffect, useState } from 'react';
import { careerApi, type CurrentGoal } from '@/lib/api/career';
import { cvApi } from '@/lib/api/cv';
import type { MonthlyAllowance } from '@/lib/api/premium';
import { roadmapApi } from '@/lib/api/roadmap';
import type { LearningPlan, WeekAllowance } from '@/features/roadmap/types';

type Usage<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; allowance: T | null };
type Usages = { goal: Usage<MonthlyAllowance>; cv: Usage<MonthlyAllowance>; weeks: Usage<WeekAllowance> };

const loading: Usages = { goal: { state: 'loading' }, cv: { state: 'loading' }, weeks: { state: 'loading' } };

function settled<T>(result: PromiseSettledResult<T | null | undefined>): Usage<T> {
 return result.status === 'fulfilled' ? { state: 'ready', allowance: result.value ?? null } : { state: 'error' };
}

function resetsOn(iso: string) {
 return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
}

function Meter({ used, limit }: { used: number; limit: number }) {
 const share = Math.min(used, limit) / limit;
 return <div className="profile-usage-meter" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-label={`${Math.min(used, limit)} of ${limit} used`}><i style={{ width: `${share * 100}%` }} /></div>;
}

function Cell({ label, usage, empty, starterReset, extra, children }: { label: string; usage: Usage<MonthlyAllowance>; empty: string; starterReset?: string; extra?: string; children?: React.ReactNode }) {
 return <div className="profile-usage-cell">
  <p className="k">{label}</p>
  {usage.state === 'loading' && <strong className="profile-usage-quiet">Checking…</strong>}
  {usage.state === 'error' && <strong className="profile-usage-quiet">Not available right now</strong>}
  {usage.state === 'ready' && !usage.allowance && <strong className="profile-usage-quiet">{empty}</strong>}
  {starterReset && <>
   <strong>Starter weeks</strong>
   <p className="profile-usage-note">Your monthly week opens {starterReset}.</p>
  </>}
  {!starterReset && usage.state === 'ready' && usage.allowance && <>
   <strong>{Math.min(usage.allowance.used, usage.allowance.monthly_limit)} of {usage.allowance.monthly_limit} used</strong>
   <Meter used={usage.allowance.used} limit={usage.allowance.monthly_limit} />
  </>}
  {extra && <p className="profile-usage-note">{extra}</p>}
  <div className="profile-usage-foot">
   <small>{!starterReset && usage.state === 'ready' && usage.allowance ? `Resets ${resetsOn(usage.allowance.resets_at)}` : ' '}</small>
   {children}
  </div>
 </div>;
}

export function PlanUsage({ token, openBuyWeek }: { token: string; openBuyWeek: boolean }) {
 const [usage, setUsage] = useState<Usages>(loading);
 useEffect(() => {
  const controller = new AbortController();
  setUsage(loading);
  void Promise.allSettled([
   careerApi<CurrentGoal>('/goals/current', token, { signal: controller.signal }).then(current => current.goal_allowance),
   cvApi.policy(token, controller.signal).then(policy => policy.upload_allowance),
   roadmapApi<LearningPlan>('/learning', token, undefined, controller.signal).then(plan => plan.week_allowance),
  ]).then(([goal, cv, weeks]) => {
   if (!controller.signal.aborted) setUsage({ goal: settled(goal), cv: settled(cv), weeks: settled(weeks) });
  });
  return () => controller.abort();
 }, [token]);

 const weeks = usage.weeks;
 const starterReset = weeks.state === 'ready' && weeks.allowance?.starter_month ? resetsOn(weeks.allowance.resets_at) : undefined;
 const tokens = weeks.state === 'ready' ? weeks.allowance?.week_tokens ?? 0 : 0;
 const extraWeeks = tokens > 0 ? `${tokens} extra ${tokens === 1 ? 'week' : 'weeks'} ready` : undefined;
 return <section className="profile-usage" aria-label="This month">
  <Cell label="Career goal" usage={usage.goal} empty="No limit" />
  <Cell label="CV uploads" usage={usage.cv} empty="No limit" />
  <Cell label="Roadmap weeks" usage={weeks} empty="No roadmap yet" starterReset={starterReset} extra={extraWeeks}>
   <BuyWeekDialog initiallyOpen={openBuyWeek} token={token} />
  </Cell>
 </section>;
}
