import { useEffect, useRef, useState } from 'react';
import type { Profile } from '@/features/profile/types';
import { changeExpertApplication, loadExpertApplication, SocialsError, type ApplicationChange, type ExpertApplication, type ExpertDetails } from '@/lib/api/socials';

export type ExpertForm = Record<Exclude<keyof ExpertDetails, 'skill_ids'>, string>;

function savedTopics({ details, skills }: ExpertApplication) {
 if (!details) return '';
 return details.discussion_topics ?? details.skill_ids.map(id => skills.find(skill => skill.id === id)?.name).filter(Boolean).join(', ');
}

export function initialValues(saved: ExpertApplication, name: string, employment: Profile['employment']): ExpertForm {
 const data = saved.details;
 return {
  bio: data?.bio ?? '', qualification: data?.qualification ?? '',
  name: data?.name ?? name, role: data?.role ?? employment?.role ?? '', field: data?.field ?? employment?.industry ?? '',
  organisation: data?.organisation ?? employment?.employer ?? '', years_experience: data ? String(data.years_experience) : '',
  linkedin_url: data?.linkedin_url ?? '', discussion_topics: savedTopics(saved), work_email: data?.work_email ?? '', mobile: data?.mobile ?? '',
 };
}

export function detailsOf(values: ExpertForm, saved: ExpertApplication): ExpertDetails {
 const topics = values.discussion_topics.trim();
 const unchanged = topics === savedTopics(saved) ? saved.details : null;
 return {
  bio: values.bio.trim(), qualification: values.qualification.trim(),
  name: values.name.trim(), role: values.role.trim(), field: values.field.trim(), organisation: values.organisation.trim(),
  years_experience: Number(values.years_experience), linkedin_url: values.linkedin_url.trim() || null,
  discussion_topics: unchanged ? unchanged.discussion_topics ?? null : topics || null,
  skill_ids: unchanged?.skill_ids ?? [],
  work_email: values.work_email.trim().toLowerCase() || null, mobile: values.mobile.replace(/[\s()-]/g, '') || null,
 };
}

function sameDetails(left: ExpertDetails, right: ExpertDetails | null) {
 return right && (Object.keys(left) as (keyof ExpertDetails)[]).every(key => key === 'skill_ids'
  ? left.skill_ids.length === right.skill_ids.length && left.skill_ids.every((id, index) => id === right.skill_ids[index])
  : (left[key] ?? null) === (right[key] ?? null));
}

type NextAction = Exclude<ApplicationChange, { action: 'save' }>;

export function useExpertApplication(token: string, initial: ExpertApplication) {
 const [saved, setSaved] = useState(initial);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [stale, setStale] = useState(false);
 const attempt = useRef<{ payload: string; id: string } | null>(null);
 const running = useRef<AbortController | null>(null);
 useEffect(() => () => running.current?.abort(), []);

 async function write(change: ApplicationChange, previous: ExpertApplication, signal: AbortSignal) {
  const body = { ...change, expected_version: previous.version };
  const payload = JSON.stringify(body);
  if (payload !== attempt.current?.payload) attempt.current = { payload, id: crypto.randomUUID() };
  const result = await changeExpertApplication(token, { ...body, mutation_id: attempt.current.id }, signal);
  signal.throwIfAborted();
  attempt.current = null;
  setSaved(result);
  return result;
 }

 async function run(details?: ExpertDetails, next?: NextAction) {
  if (running.current || stale) return;
  const controller = new AbortController();
  running.current = controller;
  setBusy(true);
  setError('');
  try {
   let current = saved;
   if (details && (saved.status !== 'draft' || !sameDetails(details, saved.details))) {
    current = await write({ action: 'save', details }, current, controller.signal);
   }
   if (next) current = await write(next, current, controller.signal);
   return current;
  } catch (cause) {
   if (controller.signal.aborted) return;
   if (cause instanceof SocialsError) {
    setStale(cause.status === 409 && cause.code !== 'code_expired');
    setError(cause.message);
   } else {
    setError('We couldn’t confirm that change. Try again with the same details.');
   }
  } finally {
   running.current = null;
   if (!controller.signal.aborted) setBusy(false);
  }
 }

 async function reload() {
  if (running.current) return;
  const controller = new AbortController();
  running.current = controller;
  setBusy(true);
  try {
   const latest = await loadExpertApplication(token, controller.signal);
   controller.signal.throwIfAborted();
   attempt.current = null;
   setSaved(latest);
   setStale(false);
   setError('');
   return latest;
  } catch {
   if (!controller.signal.aborted) setError('Couldn’t load the latest application. Your edits are still here.');
  } finally {
   running.current = null;
   if (!controller.signal.aborted) setBusy(false);
  }
 }

 return { saved, busy, stale, error, run, reload, clearError: () => setError('') };
}
