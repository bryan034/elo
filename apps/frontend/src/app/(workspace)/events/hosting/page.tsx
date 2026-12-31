import { notFound } from 'next/navigation';
import { CommunityEvents } from '@/features/community-events/community-events';
import { featureFlags } from '@/lib/feature-flags';

export default function Page() {
  if (!featureFlags.eventHosting) notFound();
  return <CommunityEvents page="hosting"/>;
}
