"use client";
import { useEffect, useState } from 'react';
import { useBanner } from '@/components/ui/banner';
import { CardSkeleton } from '@/components/ui/workspace-ui';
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
 const [pending, setPending] = useState<Partial<NotificationPreferences>>({});
 const [attempt, setAttempt] = useState(0);
 const [banner, show] = useBanner();
 const [error, setError] = useState('');
 useEffect(() => {
  if (!token) return;
  const controller = new AbortController();
  notificationPreferences(token, controller.signal).then(
   value => { if (!controller.signal.aborted) setPreferences(value); },
   cause => { if (!controller.signal.aborted) setError(errorText(cause, 'Your notification settings could not be loaded.')); },
  );
  return () => controller.abort();
 }, [token, attempt]);
 async function change(key: Key, value: boolean) {
  if (!token || pending[key] !== undefined) return;
  setPending(current => ({ ...current, [key]: value }));
  try {
   const saved = await saveNotificationPreferences(token, { [key]: value });
   setPreferences(current => current && { ...current, [key]: saved[key] });
   show('Notification settings saved');
  } catch (cause) {
   show(errorText(cause, 'Your choice could not be saved. Try again.'), 'error');
  } finally {
   setPending(current => { const next = { ...current }; delete next[key]; return next; });
  }
 }
 return <>
  {banner}
  {groups.map(group => <section key={group.title} className="card settings-card" aria-label={group.title}>
   <div className="settings-card-copy"><h2>{group.title}</h2><p>{group.hint}</p></div>
   {preferences && group.items.map(item => item.key === 'message_previews' && !(pending.direct_messages ?? preferences.direct_messages) ? null
    : <SettingSwitch key={item.key} label={item.label} hint={item.hint} checked={pending[item.key] ?? preferences[item.key]} disabled={pending[item.key] !== undefined} onChange={value => void change(item.key, value)}/>)}
   {!preferences && !error && <CardSkeleton label={`Loading ${group.title} preferences…`}/>}
  </section>)}
  {error && <div role="alert" className="error">{error} <button className="btn ghost sm" onClick={() => { setError(''); setAttempt(value => value + 1); }}>Retry</button></div>}
  <PrivacySwitches title="Email" fields={['marketing_emails']}/>
 </>;
}
