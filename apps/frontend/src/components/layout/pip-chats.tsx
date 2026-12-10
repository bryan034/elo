'use client';

import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { PipAvatar } from '@/components/ui/pip-chat';
import { useProfile } from '@/features/profile/profile-provider';
import { listPipChats, type PipChatSummary } from '@/lib/api/career';
import { errorText } from '@/lib/errors';
import { onPipChatsChanged, openPipChat } from './pip-chat-events';

const openKey = 'elo:pip-chats-open';
const openChanged = 'elo:pip-chats-open-changed';

function readOpen() {
 try { return localStorage.getItem(openKey) === '1'; } catch { return false; }
}

function writeOpen(open: boolean) {
 try { localStorage.setItem(openKey, open ? '1' : '0'); } catch {}
 window.dispatchEvent(new Event(openChanged));
}

function subscribeOpen(listener: () => void) {
 window.addEventListener(openChanged, listener);
 window.addEventListener('storage', listener);
 return () => { window.removeEventListener(openChanged, listener); window.removeEventListener('storage', listener); };
}

const singaporeDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' });
const shortDate = new Intl.DateTimeFormat('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short' });

function chatDay(value: string) {
 const date = new Date(value), day = singaporeDay.format(date);
 if (day === singaporeDay.format(Date.now())) return 'Today';
 if (day === singaporeDay.format(Date.now() - 86_400_000)) return 'Yesterday';
 return shortDate.format(date);
}

function byDay(chats: PipChatSummary[]) {
 const days = new Map<string, PipChatSummary[]>();
 for (const chat of chats) {
  const day = chatDay(chat.updated_at);
  days.set(day, [...days.get(day) ?? [], chat]);
 }
 return [...days];
}

export function PipChats({ onOpen }: { onOpen: () => void }) {
 const { token } = useProfile();
 const panelId = useId();
 const router = useRouter();
 const open = useSyncExternalStore(subscribeOpen, readOpen, () => false);
 const [loaded, setLoaded] = useState<{ token: string; chats: PipChatSummary[] } | null>(null);
 const [error, setError] = useState('');
 const [refresh, setRefresh] = useState(0);
 const chats = loaded && loaded.token === token ? loaded.chats : null;

 useEffect(() => onPipChatsChanged(() => setRefresh(count => count + 1)), []);
 useEffect(() => {
  if (!open || !token) return;
  const abort = new AbortController();
  setError('');
  listPipChats(token, abort.signal).then(
   result => { if (!abort.signal.aborted) setLoaded({ token, chats: result }); },
   cause => { if (!abort.signal.aborted) setError(errorText(cause, 'We couldn’t load your chats.')); },
  );
  return () => abort.abort();
 }, [open, token, refresh]);

 function select(chat: PipChatSummary) {
  onOpen();
  if (!chat.href) return openPipChat(chat);
  const target = new URL(chat.href, window.location.origin);
  if (target.pathname !== window.location.pathname) return router.push(chat.href);
  if (target.search !== window.location.search) window.history.pushState(null, '', chat.href);
  window.dispatchEvent(new PopStateEvent('popstate'));
 }

 return <div className="pip-chats">
  <button type="button" className="pip-chats-toggle" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => writeOpen(!open)}>
   <PipAvatar />
   Pip chats
   <Icon name="chevron" />
  </button>
  {open && <div id={panelId} className="pip-chats-panel">
   {error ? <>
    <p role="alert">{error}</p>
    <button type="button" className="btn ghost sm" onClick={() => setRefresh(count => count + 1)}>Try again</button>
   </> : !chats ? <p role="status">Loading chats…</p>
    : !chats.length ? <p>No chats with Pip yet</p>
    : <ul className="pip-chats-list" aria-label="Past chats with Pip">{byDay(chats).map(([day, dayChats]) => <li key={day}>
     <span className="pip-chats-day">{day}</span>
     <ul aria-label={day}>{dayChats.map(chat => <li key={chat.id}>
      <button type="button" onClick={() => select(chat)}>
       <span className="pip-chat-title">{chat.title}</span>
      </button>
     </li>)}</ul>
    </li>)}</ul>}
   <p className="pip-chats-kept">Kept for 3 months after the last message.</p>
  </div>}
 </div>;
}
