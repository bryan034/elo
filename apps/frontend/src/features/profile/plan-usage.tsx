"use client";
import { BuyWeekDialog } from './buy-week-dialog';
import { useEffect, useState } from 'react';
import { careerApi, type CurrentGoal } from '@/lib/api/career';
import { cvApi } from '@/lib/api/cv';
import type { MonthlyAllowance } from '@/lib/api/premium';
import { roadmapApi } from '@/lib/api/roadmap';
import type { LearningPlan, WeekAllowance } from '@/features/roadmap/types';
import { addDays, fullDate, singaporeDayMonth } from '@/features/roadmap/roadmap-calendar';
import type { Account } from './profile-provider';

type Usage<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; allowance: T | null };
type Usages = { goal: Usage<MonthlyAllowance>; cv: Usage<MonthlyAllowance>; weeks: Usage<WeekAllowance> };

const loading: Usages = { goal: { state: 'loading' }, cv: { state: 'loading' }, weeks: { state: 'loading' } };

function settled<T>(result: PromiseSettledResult<T | null | undefined>): Usage<T> {
 return result.status === 'fulfilled' ? { state: 'ready', allowance: result.value ?? null } : { state: 'error' };
}

function Meter({ used, limit }: { used: number; limit: number }) {
 const share = Math.min(used, limit) / limit;
 return <div className="profile-usage-meter" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-label={`${Math.min(used, limit)} of ${limit} used`}><i style={{ width: `${share * 100}%` }} /></div>;
}

function Cell({ label, usage }: { label: string; usage: Usage<MonthlyAllowance> }) {
 return <div className="profile-usage-cell">
  <p className="k">{label}</p>
  {usage.state === 'loading' && <strong className="profile-usage-quiet">Checking…</strong>}
  {usage.state === 'error' && <strong className="profile-usage-quiet">Not available right now</strong>}
  {usage.state === 'ready' && !usage.allowance && <strong className="profile-usage-quiet">No limit</strong>}
  {usage.state === 'ready' && usage.allowance && <>
   <strong>{Math.min(usage.allowance.used, usage.allowance.monthly_limit)} of {usage.allowance.monthly_limit} used</strong>
   <Meter used={usage.allowance.used} limit={usage.allowance.monthly_limit} />
  </>}
  <div className="profile-usage-foot">
   <small>{usage.state === 'ready' && usage.allowance ? `Resets ${singaporeDayMonth(usage.allowance.resets_at)}` : ' '}</small>
  </div>
 </div>;
}

export function PlanUsage({ token, openBuyWeek, account }: { token: string; openBuyWeek: boolean; account: Account | null }) {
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
 const allowance = weeks.state === 'ready' ? weeks.allowance : null;
 const tokens = allowance?.week_tokens ?? account?.week_tokens;
 const accessEnd = allowance ? allowance.premium_acc_access : account?.premium_acc_access;
 return <section className="profile-usage" aria-label="This month">
  <Cell label="Career goal" usage={usage.goal} />
  <Cell label="CV uploads" usage={usage.cv} />
  <div className="profile-usage-cell">
   <p className="k">Roadmap weeks</p>
   {tokens !== undefined && <strong>{tokens} week {tokens === 1 ? 'token' : 'tokens'}</strong>}
   {tokens === undefined && <strong className="profile-usage-quiet">
    {weeks.state === 'loading' ? 'Checking…' : weeks.state === 'error' ? 'Not available right now' : 'No roadmap yet'}
   </strong>}
   {accessEnd && <p className="profile-usage-note">Full task details through {fullDate(addDays(accessEnd, -1))}</p>}
   <div className="profile-usage-foot">
    <small>{allowance ? `Next free week token on ${singaporeDayMonth(allowance.next_token_at)}` : ' '}</small>
    <BuyWeekDialog initiallyOpen={openBuyWeek} token={token} />
   </div>
  </div>
 </section>;
}
