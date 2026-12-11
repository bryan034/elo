"use client";
import Link from 'next/link';
import { loadRoadmap, useSection } from '@/lib/api/workspace-summary';
import type { Comparison } from './comparison';
import { ReadyBanner } from './ready-banner';

export function RoadmapReadyBanner({token, comparison}: {token?: string; comparison: Comparison}) {
 const id = comparison.phase === 'current' ? comparison.result?.id : undefined;
 return token && id ? <Banner key={id} token={token}/> : null;
}

function Banner({token}: {token: string}) {
 const {state} = useSection(loadRoadmap, token);
 if (state.status !== 'ready') return null;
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
 return <ReadyBanner title="Your roadmap is ready to be generated"
  action={<Link className="go" href="/roadmap">Generate roadmap <span aria-hidden="true">→</span></Link>}/>;
}
