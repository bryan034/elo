import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageTitle } from '@/components/ui/workspace-ui';
import { EventNavigation } from '@/features/events/event-navigation';
import { featureFlags } from '@/lib/feature-flags';
import '@/styles/external-events.css';

export const metadata: Metadata = { title: 'Events' };

export default function EventsLayout({ children }: { children: ReactNode }) {
  if (!featureFlags.eventDiscovery && !featureFlags.eventHosting) notFound();
  const info = featureFlags.eventDiscovery
    ? 'For you uses your career goal and Skills Profile. Save events here and register on the organiser’s site. Check the source for changes before you go.'
    : 'See the events you’ve joined and manage the events you host.';
  return <div className="events-workspace">
    <PageTitle title="Events" info={info}><span className="event-zone">Singapore time</span></PageTitle>
    <EventNavigation/>
    {children}
  </div>;
}
