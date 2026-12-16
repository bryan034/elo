"use client";
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useProfile } from '@/features/profile/profile-provider';
import { forgetApplyVisits } from '@/features/jobs/visit-storage';
import { forgetExtraction } from '@/features/career/pending-extraction';
import { networkPath, type NetworkTab } from '@/features/chats-socials/network-context';
import { loadSample, loadViewRole, resetWorkspace, switchAccountType, switchViewRole, viewRoles, type AccountType, type ResetPrefix, type SampleStage, type ViewRole } from '@/lib/api/dev-tools';
const PLAN_LABEL: Record<AccountType, string> = { free: 'Free', premium: 'Premium' };
const ROLE_LABEL: Record<ViewRole, string> = { member: 'Member', expert: 'Expert', reviewer: 'Reviewer' };
const ROLE_TAB: Record<ViewRole, NetworkTab> = { member: 'discover', expert: 'expert', reviewer: 'review' };
type PageReset = { name: string; prefixes: ResetPrefix[]; deletes: string; forget?: 'jobs' | 'career' };
const PAGE_RESETS: { match: (path: string) => boolean; reset: PageReset }[] = [
  { match: path => path === '/cv' || path.startsWith('/cv/'), reset: { name: 'Skills Profile', prefixes: ['cv', 'profile', 'assessments'], deletes: 'your CVs and uploaded files, manual skills, skill ratings and evaluations' } },
  { match: path => path === '/career-goal' || path.startsWith('/career-goal/'), reset: { name: 'Career goal', prefixes: ['career'], deletes: 'your career goal, its chats and research, and this browser’s pending goal extraction', forget: 'career' } },
  { match: path => path === '/roadmap' || path.startsWith('/roadmap/') || path === '/settings/roadmap', reset: { name: 'Roadmap', prefixes: ['roadmaps'], deletes: 'your roadmaps, study plan, progress and adviser chat' } },
  { match: path => path === '/jobs' || path.startsWith('/jobs/'), reset: { name: 'Jobs', prefixes: ['jobs'], deletes: 'your tracked applications and this browser’s remembered apply visits', forget: 'jobs' } },
];
const SAMPLES: { stage: SampleStage; name: string; opens: (cvId?: string) => string }[] = [
  { stage: 'cv', name: 'CV', opens: cvId => cvId ? `/cv?review=${encodeURIComponent(cvId)}` : '/cv' },
  { stage: 'career', name: 'career goal', opens: () => '/career-goal' },
  { stage: 'assessments', name: 'skill evaluation', opens: () => '/cv' },
  { stage: 'roadmaps', name: 'roadmap', opens: () => '/roadmap' },
];
function pageReset(path: string | null): PageReset | null {
  return PAGE_RESETS.find(item => path && item.match(path))?.reset ?? null;
}
export function DevTools() {
  const { developmentToolsEnabled, token, account } = useProfile();
  const page = pageReset(usePathname());
  const [step, setStep] = useState<'idle' | 'confirm' | 'working' | 'switching' | 'sample' | 'loading'>('idle');
  const [sample, setSample] = useState<SampleStage | null>(null);
  const [target, setTarget] = useState<'all' | 'page'>('all');
  const [error, setError] = useState('');
  const [role, setRole] = useState<ViewRole | null>(null);
  const enabled = developmentToolsEnabled && Boolean(token) && Boolean(account);
  useEffect(() => {
    if (!enabled || !token) return;
    let current = true;
    void loadViewRole(token).then(value => { if (current) setRole(value); });
    return () => { current = false; };
  }, [enabled, token]);
  if (!developmentToolsEnabled || !token || !account) return null;
  const plan: AccountType = account.account_type === 'premium' ? 'premium' : 'free';
  const other: AccountType = plan === 'premium' ? 'free' : 'premium';
  const switchPlan = async () => {
    setStep('switching'); setError('');
    try { await switchAccountType(token, other); }
    catch (cause) { setError((cause as Error).message); setStep('idle'); return; }
    window.location.reload();
  };
  const switchRole = async (next: ViewRole) => {
    setStep('switching'); setError('');
    try { await switchViewRole(token, next); }
    catch (cause) { setError((cause as Error).message); setStep('idle'); return; }
    window.location.assign(networkPath(ROLE_TAB[next]));
  };
  const run = async (scope: PageReset | null) => {
    setStep('working'); setTarget(scope ? 'page' : 'all'); setError('');
    const { failed } = await resetWorkspace(token, scope?.prefixes);
    if (failed.length) { setError(`Could not reset: ${failed.map(item => `${item.prefix} (${item.message})`).join(', ')}.`); setStep('idle'); return; }
    if (!scope || scope.forget === 'jobs') forgetApplyVisits(account.id);
    if (!scope || scope.forget === 'career') forgetExtraction();
    if (scope) window.location.reload(); else window.location.assign('/dashboard');
  };
  const startSample = async (item: typeof SAMPLES[number]) => {
    setStep('loading'); setSample(item.stage); setError('');
    let started: { cv_id?: string };
    try { started = await loadSample(token, item.stage); }
    catch (cause) { setError(`Could not load the sample ${item.name}: ${(cause as Error).message.replace(/\.$/, '')}.`); setStep('sample'); return; }
    if (item.stage === 'career') forgetExtraction();
    window.location.assign(item.opens(started.cv_id));
  };
  return <div className="dev-tools" role="region" aria-label="Development tools">
    <span className="chip">Development</span>
    <span className="small" aria-live="polite">Account: <strong>{PLAN_LABEL[plan]}</strong></span>
    {(step === 'idle' || step === 'switching') && <>
      {role && <span className="small" role="group" aria-label="View as">View as:
        {viewRoles.map(item => <button key={item} type="button" className={`btn sm${item === role ? '' : ' ghost'}`} aria-pressed={item === role} disabled={step === 'switching' || item === role} onClick={() => void switchRole(item)}>{ROLE_LABEL[item]}</button>)}
      </span>}
      <button type="button" className="btn ghost sm" disabled={step === 'switching'} onClick={switchPlan}>{step === 'switching' ? 'Switching…' : `Switch to ${PLAN_LABEL[other]}`}</button>
      <button type="button" className="btn ghost sm" disabled={step === 'switching'} onClick={() => setStep('confirm')}>Start afresh</button>
      <button type="button" className="btn ghost sm" disabled={step === 'switching'} onClick={() => setStep('sample')}>Load sample data</button>
    </>}
    {(step === 'sample' || step === 'loading') && <>
      <span className="small">Adds one canned step on top of your current data and runs it like the real flow. No AI calls are made.</span>
      {SAMPLES.map(item => <button key={item.stage} type="button" className="btn sm" disabled={step === 'loading'} onClick={() => void startSample(item)}>{step === 'loading' && sample === item.stage ? 'Loading…' : `Sample ${item.name}`}</button>)}
      <button type="button" className="btn ghost sm" disabled={step === 'loading'} onClick={() => { setStep('idle'); setError(''); }}>Cancel</button></>}
    {(step === 'confirm' || step === 'working') && <><span className="small">
      <strong>Everything</strong> deletes your career goal, CVs, evaluations, roadmaps, applications, manual skills and this browser’s pending drafts.
      {page && <> <strong>{page.name} only</strong> deletes {page.deletes}.</>} Your account, plan and profile stay.</span>
      <button type="button" className="btn sm" disabled={step === 'working'} onClick={() => run(null)}>{step === 'working' && target === 'all' ? 'Resetting…' : 'Yes, delete everything'}</button>
      {page && <button type="button" className="btn sm" disabled={step === 'working'} onClick={() => run(page)}>{step === 'working' && target === 'page' ? 'Resetting…' : `Reset ${page.name} only`}</button>}
      <button type="button" className="btn ghost sm" disabled={step === 'working'} onClick={() => setStep('idle')}>Cancel</button></>}
    {error && <span className="small" role="alert">{error}</span>}
  </div>;
}
