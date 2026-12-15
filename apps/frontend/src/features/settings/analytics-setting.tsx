"use client";
import { useEffect, useId, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { privacySettings, savePrivacySettings, type PrivacyChange, type PrivacySettings } from '@/lib/api/privacy';
import { errorText } from '@/lib/errors';

const SWITCHES = [
 { field: 'analytics_enabled', label: 'Share usage analytics', hint: 'Pages you view, what you click and time on each page, kept on elo’s own server in Singapore. No cookies. Never used for ads.' },
 { field: 'marketing_emails', label: 'Email me elo news and offers', hint: 'Account and sign-in emails always send.' },
] as const;

export function AnalyticsSetting() {
 const { token } = useProfile();
 const id = useId();
 const [settings, setSettings] = useState<PrivacySettings | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 useEffect(() => {
  if (!token) return;
  const controller = new AbortController();
  privacySettings(token, controller.signal).then(
   value => { if (!controller.signal.aborted) setSettings(value); },
   e => { if (!controller.signal.aborted) setError(errorText(e, 'Your privacy settings could not be loaded.')); },
  );
  return () => controller.abort();
 }, [token]);
 async function change(update: PrivacyChange) {
  if (!token) return;
  setBusy(true); setError('');
  try { setSettings(await savePrivacySettings(token, update)); }
  catch (e) { setError(errorText(e, 'Your choice could not be saved. Try again.')); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby={`${id}-title`}>
  <h2 id={`${id}-title`}>Privacy and email</h2>
  {settings && SWITCHES.map(({ field, label, hint }) => <label key={field} className="settings-switch">
   <span>
    <strong id={`${id}-${field}`}>{label}</strong>
    <span id={`${id}-${field}-hint`}>{hint}</span>
   </span>
   <input type="checkbox" role="switch" aria-labelledby={`${id}-${field}`} aria-describedby={`${id}-${field}-hint`} checked={settings[field]} disabled={busy} onChange={e => void change({ [field]: e.target.checked })}/>
  </label>)}
  {!settings && !error && <p className="small" role="status">Loading…</p>}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}
