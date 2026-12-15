"use client";
import { useEffect, useId, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { privacySettings, savePrivacySettings, type PrivacySettings } from '@/lib/api/privacy';
import { errorText } from '@/lib/errors';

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
   e => { if (!controller.signal.aborted) setError(errorText(e, 'Your analytics choice could not be loaded.')); },
  );
  return () => controller.abort();
 }, [token]);
 async function change(enabled: boolean) {
  if (!token) return;
  setBusy(true); setError('');
  try { setSettings(await savePrivacySettings(token, enabled)); }
  catch (e) { setError(errorText(e, 'Your analytics choice could not be saved. Try again.')); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby={`${id}-title`}>
  <div className="settings-card-copy">
   <h2 id={`${id}-title`}>Usage analytics</h2>
   <p>Share which pages you visit, what you click and how long you spend on each page, so we can improve elo. We never use it for advertising.</p>
  </div>
  {settings && <label className="settings-check"><input type="checkbox" checked={settings.analytics_enabled} disabled={busy} onChange={e => void change(e.target.checked)}/> Share usage analytics</label>}
  {!settings && !error && <p className="small" role="status">Loading…</p>}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}
