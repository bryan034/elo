import { notFound } from 'next/navigation';
import { SettingsPage } from '@/features/settings/settings-page';
import { settingsSection } from '@/features/settings/sections';
import { featureFlags } from '@/lib/feature-flags';
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
 const section = settingsSection((await params).section);
 if (!featureFlags.settings || !section) notFound();
 return <SettingsPage section={section.id}/>;
}
