import { notFound } from 'next/navigation';
import { EventDiscovery } from '@/features/events/event-discovery';
import { featureFlags } from '@/lib/feature-flags';

export default function ExploreEventsPage() {
  if (!featureFlags.eventDiscovery) notFound();
  return <EventDiscovery view="explore"/>;
}
