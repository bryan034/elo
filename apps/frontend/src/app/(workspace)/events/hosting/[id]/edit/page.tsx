import { notFound } from 'next/navigation';
import { CommunityEvents } from '@/features/community-events/community-events';
import { featureFlags } from '@/lib/feature-flags';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!featureFlags.eventHosting) notFound();
  return <CommunityEvents page="edit" id={(await params).id}/>;
}
