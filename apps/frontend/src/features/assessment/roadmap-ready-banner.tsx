"use client";
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { loadRoadmap, useSection } from '@/lib/api/workspace-summary';
import type { Comparison } from './comparison';

const DISMISSED = 'elo:roadmap-banner-dismissed';
const dismissedEvaluation = () => { try { return localStorage.getItem(DISMISSED); } catch { return null; } };

export function RoadmapReadyBanner({token, comparison}: {token?: string; comparison: Comparison}) {
 const id = comparison.phase === 'current' ? comparison.result?.id : undefined;
 return token && id ? <Banner key={id} token={token} id={id}/> : null;
}

function Banner({token, id}: {token: string; id: string}) {
 const [dismissed, setDismissed] = useState(() => dismissedEvaluation() === id);
 const {state} = useSection(loadRoadmap, dismissed ? undefined : token);
 if (dismissed || state.status !== 'ready') return null;
 const {planner, operation, tasks} = state.data;
 const running = operation?.status === 'pending' || operation?.status === 'running';
 const firstWeek = planner.first_week?.status;
 const firstWeekTask = tasks?.find(task => task.id === 'first_week');
 const generatingOutline = running && operation?.kind === 'outline_generate';
 const buildingWeek = firstWeek === 'queued' || firstWeek === 'running'
  || (running && operation?.kind === 'week_generate' && (firstWeekTask?.status === 'running'
   || (firstWeek === 'failed' && firstWeekTask?.status === 'pending')));
 if (generatingOutline || buildingWeek) return null;
 if (planner.active || planner.candidate || planner.outline_active || planner.outline_candidate || planner.outline_generated) return null;
 const dismiss = () => {
  try { localStorage.setItem(DISMISSED, id); } catch {}
  setDismissed(true);
 };
 return <section className="ws-ready" aria-labelledby="roadmap-ready-title">
  <Image src="/brand/pip-the-sprout.svg?pose=thumbs-up#thumbs-up" alt="" width={76} height={76} unoptimized/>
  <h2 id="roadmap-ready-title">Your roadmap is ready to be generated</h2>
  <Link className="go" href="/roadmap">Generate roadmap <span aria-hidden="true">→</span></Link>
  <button type="button" className="x" aria-label="Dismiss" onClick={dismiss}>×</button>
 </section>;
}
