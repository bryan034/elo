import { notFound, redirect } from 'next/navigation';
import { EventDiscovery } from '@/features/events/event-discovery';
import { featureFlags } from '@/lib/feature-flags';

export default function EventsPage() {
  if (featureFlags.eventDiscovery) return <EventDiscovery view="for-you"/>;
  if (featureFlags.eventHosting) redirect('/events/going');
  notFound();
}
