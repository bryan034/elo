"use client";
import { useEffect, useId, useState } from 'react';
import { useBanner } from '@/components/ui/banner';
import { useProfile } from '@/features/profile/profile-provider';
import { privacySettings, savePrivacySettings, type PrivacyChange, type PrivacySettings } from '@/lib/api/privacy';
import { errorText } from '@/lib/errors';
import { useConfirm, type ConfirmOptions } from '@/components/ui/confirm-dialog';
import { SettingSwitch } from './setting-switch';

type Field = 'analytics_enabled' | 'marketing_emails';

const SWITCHES: Record<Field, { label: string; hint: string; off: ConfirmOptions }> = {
 analytics_enabled: {
  label: 'Share usage analytics', hint: 'Share anonymous visits and clicks. elo also links daily page totals and extra-week clicks to your account for up to 37 days. Never used for ads.',
  off: { title: 'Stop sharing usage analytics?', body: 'elo will stop recording the pages you view and what you click. You can turn it back on any time.', confirmLabel: 'Turn off', cancelLabel: 'Keep on' },
 },
 marketing_emails: {
  label: 'Email me elo news and offers', hint: 'Account and sign-in emails always send.',
  off: { title: 'Stop elo news and offers?', body: 'You’ll stop getting elo news and offers. Account and sign-in emails still send.', confirmLabel: 'Turn off', cancelLabel: 'Keep on' },
 },
};

export function PrivacySwitches({ title, fields }: { title: string; fields: Field[] }) {
 const { token } = useProfile();
 const id = useId();
 const { confirm, dialog } = useConfirm();
 const [settings, setSettings] = useState<PrivacySettings | null>(null);
 const [banner, show] = useBanner();
 const [attempt, setAttempt] = useState(0);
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
 }, [token, attempt]);
 async function change(update: PrivacyChange) {
  if (!token) return;
  setBusy(true); setError('');
  try { setSettings(await savePrivacySettings(token, update)); show('Preferences saved'); }
  catch (e) { show(errorText(e, 'Your choice could not be saved. Try again.'), 'error'); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby={`${id}-title`}>
  <h2 id={`${id}-title`}>{title}</h2>
  {settings && fields.map(field => <SettingSwitch key={field} label={SWITCHES[field].label} hint={SWITCHES[field].hint} checked={settings[field]} disabled={busy}
   onChange={next => {
    if (next) void change({ [field]: true });
    else void confirm(SWITCHES[field].off).then(yes => { if (yes) void change({ [field]: false }); });
   }}/>)}
  {!settings && !error && <p className="small" role="status">Loading…</p>}
  {error && <p role="alert" className="error">{error}</p>}
  {error && <button className="btn ghost sm" onClick={() => { setError(''); setAttempt(value => value + 1); }}>Retry</button>}
  {banner}
  {dialog}
 </section>;
}
