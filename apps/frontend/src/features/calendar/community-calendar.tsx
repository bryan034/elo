'use client';

import Link from 'next/link';
import { useEffect, useMemo, type CSSProperties } from 'react';
import { clockRange } from '@/features/roadmap/roadmap-calendar';
import { toClock } from '@/features/roadmap/roadmap-day';
import { canKeepEventData, communityPath, loadEventCalendar, type CalendarEvent } from '@/lib/api/community-events';
import { useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { busyByDay } from './busy-times';

export type EventBlock = {
  id: string;
  date: string;
  title: string;
  role: CalendarEvent['role'];
  start_time: string;
  duration_minutes: number;
};

export function eventBlocks(events: CalendarEvent[], zone: string): EventBlock[] {
  return events.flatMap(event => {
    const days = busyByDay([{ start: event.starts_at, end: event.ends_at }], zone);
    return Array.from(days, ([date, [span]]) => ({
      id: event.id, date, title: event.title, role: event.role, start_time: toClock(span.start), duration_minutes: span.end - span.start,
    }));
  });
}

async function load(token: string, signal: AbortSignal) {
  return { token, events: await loadEventCalendar(token, signal) };
}

export function useCommunityCalendar(token: string | undefined, zone: string) {
  const marker = featureFlags.eventHosting ? token : undefined;
  const { state, retry } = useSection(load, marker, canKeepEventData);
  useEffect(() => {
    if (!marker) return;
    const refresh = () => { if (!document.hidden) retry(); };
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [marker, retry]);
  const blocks = useMemo(() => state.status === 'ready' && marker && state.data.token === marker
    ? eventBlocks(state.data.events, zone) : [], [state, marker, zone]);
  const stale = state.status === 'ready' && state.data.token === marker && state.refreshFailed;
  return { blocks, failed: !!marker && (state.status === 'error' || !!stale), retry };
}

export function CommunityCalendarLink({ event, view, style }: {
  event: EventBlock; view: 'week' | 'month' | 'list'; style?: CSSProperties;
}) {
  const role = event.role === 'organiser' ? 'Hosting' : 'Going';
  const time = clockRange(event.start_time, event.duration_minutes);
  const label = role + ', ' + time + ', ' + event.title;
  const variant = view === 'week' ? 'rv-cal-ev' : view === 'month' ? 'rv-chip' : 'cal-event-row';
  return <Link className={'cal-community ' + variant} href={communityPath(event.id)} title={label} aria-label={label} style={style}>
    {view === 'month' ? event.start_time + ' ' + event.title
      : <><strong>{event.title}</strong><span>{role} · {time}</span></>}
  </Link>;
}

export function CommunityDayList({ events }: { events: EventBlock[] }) {
  if (!events.length) return null;
  return <ul className="cal-event-list" aria-label="Community events">
    {events.map(event => <li key={event.id}><CommunityCalendarLink event={event} view="list"/></li>)}
  </ul>;
}
