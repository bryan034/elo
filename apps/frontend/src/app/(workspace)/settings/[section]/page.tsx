import { notFound } from 'next/navigation';
import { SettingsPage } from '@/features/settings/settings-page';
import { settingsSection } from '@/features/settings/sections';
import { featureFlags } from '@/lib/feature-flags';

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props) {
 const section = settingsSection((await params).section);
 return { title: section ? `${section.label} · Settings` : 'Settings' };
}

export default async function Page({ params }: Props) {
 const section = settingsSection((await params).section);
 if (!featureFlags.settings || !section) notFound();
 return <SettingsPage section={section.id}/>;
}
