"use client";
import { BuyWeekDialog } from './buy-week-dialog';
import { useEffect, useState } from 'react';
import { billingStatus, type BillingView } from '@/lib/api/billing';
import { careerApi, type CurrentGoal } from '@/lib/api/career';
import { cvApi } from '@/lib/api/cv';
import type { MonthlyAllowance } from '@/lib/api/premium';
import { roadmapApi } from '@/lib/api/roadmap';
import type { LearningPlan } from '@/features/roadmap/types';
import { addDays, fullDate, singaporeDayMonth } from '@/features/roadmap/roadmap-calendar';
import type { Account } from './profile-provider';

type Usage<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; allowance: T | null };
type Usages = { goal: Usage<MonthlyAllowance>; cv: Usage<MonthlyAllowance> };

const loading: Usages = { goal: { state: 'loading' }, cv: { state: 'loading' } };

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

type UsageProps = { token: string; openBuyWeek: boolean; checkoutReturn: boolean; account: Account | null };
type ConfirmedWeeks = Pick<BillingView, 'week_tokens' | 'premium_acc_access'> & { next_token_at?: string };

function WeekUsage({ token, openBuyWeek, account, checkoutReturn }: UsageProps) {
 const [refresh, setRefresh] = useState(0);
 const [balance, setBalance] = useState<ConfirmedWeeks | null>(null);
 const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
 useEffect(() => {
  const controller = new AbortController();
  const { signal } = controller;
  async function read() {
   setState('loading');
   const billing = checkoutReturn ? await billingStatus(token, signal).catch(() => null) : null;
   if (signal.aborted) return;
   if (billing) setBalance(billing);
   const plan = await roadmapApi<LearningPlan>('/learning', token, undefined, signal).catch(() => null);
   if (signal.aborted) return;
   if (plan?.week_allowance) setBalance(plan.week_allowance);
   setState((checkoutReturn ? !billing : !plan) ? 'error' : 'ready');
  }
  void read();
  return () => controller.abort();
 }, [token, checkoutReturn, refresh]);

 const tokens = balance?.week_tokens ?? account?.week_tokens;
 const accessEnd = balance ? balance.premium_acc_access : account?.premium_acc_access;
 return <div className="profile-usage-cell">
  <p className="k">Roadmap weeks</p>
  {tokens !== undefined ? <strong>{tokens} week {tokens === 1 ? 'token' : 'tokens'}</strong>
   : <strong className="profile-usage-quiet">{state === 'loading' ? 'Checking…' : state === 'error' ? 'Not available right now' : 'No roadmap yet'}</strong>}
  {accessEnd && <p className="profile-usage-note">Full task details through {fullDate(addDays(accessEnd, -1))}</p>}
  {checkoutReturn && <div className="profile-usage-note">
   <span role="status">{state === 'loading' ? 'Checking your balance…' : state === 'error' ? 'Couldn’t check with billing.' : 'Balance checked.'}</span>{' '}
   <button type="button" className="text-link" disabled={state === 'loading'} onClick={() => setRefresh(value => value + 1)}>Refresh balance</button>
  </div>}
  <div className="profile-usage-foot">
   <small>{balance?.next_token_at && `Next free week token on ${singaporeDayMonth(balance.next_token_at)}`}</small>
   <BuyWeekDialog initiallyOpen={openBuyWeek} token={token} />
  </div>
 </div>;
}

export function PlanUsage(props: UsageProps) {
 const { token } = props;
 const [usage, setUsage] = useState<Usages>(loading);
 useEffect(() => {
  const controller = new AbortController();
  setUsage(loading);
  void Promise.allSettled([
   careerApi<CurrentGoal>('/goals/current', token, { signal: controller.signal }).then(current => current.goal_allowance),
   cvApi.policy(token, controller.signal).then(policy => policy.upload_allowance),
  ]).then(([goal, cv]) => {
   if (!controller.signal.aborted) setUsage({ goal: settled(goal), cv: settled(cv) });
  });
  return () => controller.abort();
 }, [token]);

 return <section className="profile-usage" aria-label="This month">
  <Cell label="Career goal" usage={usage.goal} />
  <Cell label="CV uploads" usage={usage.cv} />
  <WeekUsage {...props} />
 </section>;
}
