"use client";
import { useEffect, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { notificationPreferences, saveNotificationPreferences, type NotificationPreferences } from '@/lib/api/notifications';
import { errorText } from '@/lib/errors';
import { PrivacySwitches } from './privacy-switches';
import { SettingSwitch } from './setting-switch';

type Key = keyof NotificationPreferences;
const groups: { title: string; hint: string; items: { key: Key; label: string; hint: string }[] }[] = [
 { title: 'Roadmap and Pip', hint: 'Shown in the bell while you use elo.', items: [
  { key: 'week_ready', label: 'Weekly plan ready', hint: 'When Pip finishes planning your next week.' },
  { key: 'missed_sessions', label: 'Missed sessions', hint: 'When unfinished sessions start to pile up in your backlog.' },
  { key: 'pip_replies', label: 'Pip replies', hint: 'When Pip finishes a reply in your Roadmap chat.' },
 ] },
 { title: 'Network', hint: 'Messages and coffee chats with other members.', items: [
  { key: 'direct_messages', label: 'Direct messages', hint: 'When a connection sends you a message.' },
  { key: 'message_previews', label: 'Message previews', hint: 'Show the start of each message in the bell.' },
  { key: 'coffee_chats', label: 'Coffee chats', hint: 'New requests and confirmed chats.' },
 ] },
];

export function NotificationSettings() {
 const { token } = useProfile();
 const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 useEffect(() => {
  if (!token) return;
  const controller = new AbortController();
  notificationPreferences(token, controller.signal).then(
   value => { if (!controller.signal.aborted) setPreferences(value); },
   cause => { if (!controller.signal.aborted) setError(errorText(cause, 'Your notification settings could not be loaded.')); },
  );
  return () => controller.abort();
 }, [token]);
 async function change(key: Key, value: boolean) {
  if (!token) return;
  setBusy(true); setError('');
  try { setPreferences(await saveNotificationPreferences(token, { [key]: value })); }
  catch (cause) { setError(errorText(cause, 'Your choice could not be saved. Try again.')); }
  finally { setBusy(false); }
 }
 return <>
  {groups.map(group => <section key={group.title} className="card settings-card" aria-label={group.title}>
   <div className="settings-card-copy"><h2>{group.title}</h2><p>{group.hint}</p></div>
   {preferences && group.items.map(item => item.key === 'message_previews' && !preferences.direct_messages ? null
    : <SettingSwitch key={item.key} label={item.label} hint={item.hint} checked={preferences[item.key]} disabled={busy} onChange={value => void change(item.key, value)}/>)}
   {!preferences && !error && <p className="small" role="status">Loading…</p>}
  </section>)}
  {error && <p role="alert" className="error">{error}</p>}
  <PrivacySwitches title="Email" fields={['marketing_emails']}/>
 </>;
}
