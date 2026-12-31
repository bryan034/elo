"use client";
import { useBanner } from '@/components/ui/banner';
import { useDraftGuard } from '@/components/ui/use-draft-guard';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CalendarConnections } from '@/features/calendar/calendar-connections';
import { useProfile } from '@/features/profile/profile-provider';
import { days } from '@/features/roadmap/settings-panel';
import type { PlannerConfig, Workspace } from '@/features/roadmap/types';
import { errorText } from '@/lib/errors';
import { roadmapApi } from '@/lib/api/roadmap';

function PlanningDefaults() {
 const { token, account } = useProfile();
 const premium = account?.account_type === 'premium';
 const [workspace, setWorkspace] = useState<Workspace | null>(null);
 const [draft, setDraft] = useState<PlannerConfig | null>(null);
 const [error, setError] = useState('');
 const [busy, setBusy] = useState(false);
 const [banner, show] = useBanner();
 const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(workspace?.planner.config);
 const guard = useDraftGuard(dirty);
 const load = useCallback(async (signal?: AbortSignal) => {
  if (!token) return;
  try {
   const value = await roadmapApi<Workspace>('/workspace', token, undefined, signal);
   if (signal?.aborted) return;
   setWorkspace(value); setDraft(value.planner.config); setError('');
  } catch (cause) { if (!signal?.aborted) setError(errorText(cause, 'Your study settings could not be loaded.')); }
 }, [token]);
 useEffect(() => {
  const controller = new AbortController();
  void load(controller.signal);
  return () => controller.abort();
 }, [load]);
 const update = (patch: Partial<PlannerConfig>) => { setDraft(current => current ? { ...current, ...patch } : current); };
 async function save() {
  if (!workspace || !draft || !token) return;
  setBusy(true); setError('');
  try {
   const value = await roadmapApi<Workspace>('/planner/config', token, { config: draft, expected_version: workspace.version, mutation_id: crypto.randomUUID() });
   setWorkspace(value); setDraft(value.planner.config); show('Study settings saved');
  } catch (cause) { setError(errorText(cause, 'Your study settings could not be saved. Reload to review the latest values.')); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby="study-defaults-title">
  {guard}
  <div className="settings-card-copy">
   <h2 id="study-defaults-title">Weekly planning</h2>
   <p>Pip uses these for weeks it plans from now on. Sessions you already accepted stay as they are.</p>
  </div>
  {error && <div role="alert" className="settings-inline-error"><p className="error">{error}</p><button type="button" className="btn ghost sm" onClick={() => void load()}>Reload</button></div>}
  {!draft ? !error && <p className="small" role="status">Loading…</p> : <form className="settings-form" onSubmit={event => { event.preventDefault(); void save(); }}>
   <fieldset disabled={busy}>
    <legend className="visually-hidden">Weekly planning</legend>
    <label>Week starts on<select value={draft.week_start_day ?? 0} onChange={e => update({ week_start_day: Number(e.target.value) })}>{days.map((day, i) => <option key={day} value={i}>{day}</option>)}</select></label>
    {premium && <label>End my study week on<select value={draft.plan_day ?? ''} onChange={e => update({ plan_day: e.target.value === '' ? null : Number(e.target.value) })}><option value="">Last day of my week</option>{days.map((day, i) => <option key={day} value={i}>{day}</option>)}</select></label>}
    <label>Longest session (minutes)<input type="number" required min={15} max={480} value={draft.preferred_session_minutes} onChange={e => update({ preferred_session_minutes: Number(e.target.value) })}/></label>
    <label>Shortest session (minutes)<input type="number" required min={15} max={120} value={draft.min_session_minutes ?? 25} onChange={e => update({ min_session_minutes: Number(e.target.value) })}/></label>
    <label>Break minutes per hour<input type="number" required min={0} max={30} value={draft.break_minutes_per_hour ?? 10} onChange={e => update({ break_minutes_per_hour: Number(e.target.value) })}/></label>
    <label>Notice before a session (minutes)<input type="number" required min={0} max={1440} value={draft.lead_minutes ?? 0} onChange={e => update({ lead_minutes: Number(e.target.value) })}/></label>
    <label>Rest days per week<input type="number" required min={0} max={6} value={draft.rest_days_per_week ?? 0} onChange={e => update({ rest_days_per_week: Number(e.target.value) })}/></label>
    <label>Unfinished work<select value={draft.unfinished_default ?? 'ask'} onChange={e => update({ unfinished_default: e.target.value as PlannerConfig['unfinished_default'] })}><option value="ask">Review each week</option><option value="carry">Propose carrying it forward</option><option value="defer">Propose deferring it</option></select></label>
    <label>Carry-over limit (minutes)<input type="number" min={0} max={10080} placeholder="Half your weekly target" value={draft.max_carry_minutes ?? ''} onChange={e => update({ max_carry_minutes: e.target.value ? Number(e.target.value) : null })}/></label>
    <label>Planning time zone<input required value={draft.time_zone} onChange={e => update({ time_zone: e.target.value })}/></label>
    <label className="settings-check"><input type="checkbox" checked={draft.apply_reduced_periods ?? true} onChange={e => update({ apply_reduced_periods: e.target.checked })}/>Lower targets during busy periods</label>
   </fieldset>
   <div className="settings-form-actions">
    <button aria-busy={busy} className="btn pri" type="submit" disabled={busy}>Save study settings</button>
    {dirty && !busy && <span className="small">Unsaved changes</span>}
    {banner}
   </div>
  </form>}
 </section>;
}

export function StudySettings() {
 return <>
  <PlanningDefaults/>
  <section className="card settings-card settings-row-card" aria-labelledby="study-schedule-title">
   <div className="settings-card-copy"><h2 id="study-schedule-title">Weekly schedule</h2><p>Study dates, hours a day, study blocks and time off are set on your roadmap.</p></div>
   <Link className="btn ghost sm" href="/roadmap">Open roadmap</Link>
  </section>
  <section className="card settings-card" aria-labelledby="study-calendar-title">
   <div className="settings-card-copy"><h2 id="study-calendar-title">Calendar sync</h2><p>Keep your study blocks and choose where to add new sessions.</p></div>
   <CalendarConnections heading={false}/>
  </section>
 </>;
}
