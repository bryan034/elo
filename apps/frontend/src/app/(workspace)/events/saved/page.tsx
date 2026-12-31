import { notFound } from 'next/navigation';
import { EventDiscovery } from '@/features/events/event-discovery';
import { featureFlags } from '@/lib/feature-flags';

export default function SavedEventsPage() {
  if (!featureFlags.eventDiscovery) notFound();
  return <EventDiscovery view="saved"/>;
}
