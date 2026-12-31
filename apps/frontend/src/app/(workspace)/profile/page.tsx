import { ProfileDashboard } from '@/features/profile/profile-dashboard';

export const metadata = { title: 'My profile' };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ weeks?: string | string[] }> }) {
  const { weeks } = await searchParams;
  return <ProfileDashboard checkoutReturn={weeks === 'complete'} />;
}
