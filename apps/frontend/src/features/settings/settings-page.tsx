"use client";
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SettingsPlan } from './settings-plan';
import { GeneralSettings } from './general-settings';
import { StudySettings } from './study-settings';
import { NotificationSettings } from './notification-settings';
import { PrivacySettings } from './privacy-settings';
import { AccountSettings } from './account-settings';
import { settingsSections, type SettingsSection } from './sections';
import '@/styles/roadmap.css';
import '@/styles/settings.css';

function PlanSettings() {
 return <>
  <SettingsPlan/>
  <section className="card settings-card settings-row-card" aria-labelledby="settings-billing-title">
   <div className="settings-card-copy"><h2 id="settings-billing-title">Billing</h2><p>Review your plan, week tokens and payment history.</p></div>
   <Link className="btn ghost sm" href="/profile/billing">View billing</Link>
  </section>
 </>;
}

const content: Record<SettingsSection, () => React.JSX.Element> = {
 plan: PlanSettings,
 general: GeneralSettings,
 study: StudySettings,
 notifications: NotificationSettings,
 privacy: PrivacySettings,
 account: AccountSettings,
};

export function SettingsPage({ section }: { section: SettingsSection }) {
 const pathname = usePathname();
 const current = settingsSections.find(item => item.id === section) ?? settingsSections[0];
 const Section = content[current.id];
 return <section className="page on settings-home">
  <nav className="settings-mobile-nav" aria-label="Settings sections">
   {settingsSections.map(item => <Link key={item.id} href={item.href} aria-current={pathname === item.href ? 'page' : undefined}>{item.label}</Link>)}
  </nav>
  <h1>{current.label}</h1>
  <div className="settings-stack"><Section/></div>
 </section>;
}
