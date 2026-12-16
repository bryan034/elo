"use client";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { loadMemberProfile } from '@/lib/api/socials';
import { LEGAL_CONTACT } from '@/features/legal/documents';
import { PrivacySwitches } from './privacy-switches';

function NetworkVisibility() {
 const { token } = useProfile();
 const [visible, setVisible] = useState<boolean | null>(null);
 const [failed, setFailed] = useState(false);
 useEffect(() => {
  if (!token) return;
  const controller = new AbortController();
  loadMemberProfile(token, controller.signal).then(
   profile => { if (!controller.signal.aborted) setVisible(profile.discoverable); },
   () => { if (!controller.signal.aborted) setFailed(true); },
  );
  return () => controller.abort();
 }, [token]);
 const status = failed ? 'Your Network profile could not be checked right now.' : visible === null ? 'Checking…'
  : visible ? 'Visible in Discover. Members can find you and send connection requests.' : 'Hidden from Discover. Members can’t find you there.';
 return <section className="card settings-card settings-row-card" aria-labelledby="privacy-network-title">
  <div className="settings-card-copy"><h2 id="privacy-network-title">Network visibility</h2><p role="status">{status}</p></div>
  <Link className="btn ghost sm" href="/chats-socials/profile">Review in Network</Link>
 </section>;
}

export function PrivacySettings() {
 return <>
  <NetworkVisibility/>
  <PrivacySwitches title="Usage analytics" fields={['analytics_enabled']}/>
  <section className="card settings-card" aria-labelledby="privacy-data-title">
   <div className="settings-card-copy"><h2 id="privacy-data-title">Your information</h2><p>Review or change what elo keeps about you.</p></div>
   <ul className="settings-links">
    <li><Link href="/profile">Background and education<span aria-hidden="true">→</span></Link></li>
    <li><Link href="/cv">CVs and skills<span aria-hidden="true">→</span></Link></li>
    <li><Link href="/career-goal">Career goal<span aria-hidden="true">→</span></Link></li>
    <li><Link href="/settings/account">Delete your account<span aria-hidden="true">→</span></Link></li>
   </ul>
   <p className="small">For a copy of your data, email <a className="text-link" href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a> from your account’s email address. We reply within 30 days.</p>
  </section>
 </>;
}
