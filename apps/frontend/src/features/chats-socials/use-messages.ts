import { useCallback, useEffect, useRef, useState } from 'react';
import { loadConversations, loadMessages, markMessagesRead, type DirectMessage, type Conversation } from '@/lib/api/direct-messages';
import { SocialsError } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';

export function useConversations(token: string | undefined, active: boolean) {
 const { state, retry } = useSection(loadConversations, token);
 useEffect(() => {
  if (!token) return;
  function update() { if (!document.hidden) retry(); }
  const interval = window.setInterval(update, active ? 4000 : 30000);
  document.addEventListener('visibilitychange', update);
  if (active) update();
  return () => {
   window.clearInterval(interval);
   document.removeEventListener('visibilitychange', update);
  };
 }, [token, active, retry]);
 return { state, retry };
}

function mergeMessages(current: DirectMessage[], next: DirectMessage[]) {
 const items = new Map(current.map(item => [item.id, item]));
 for (const item of next) items.set(item.id, item);
 return Array.from(items.values()).sort((a, b) => a.id.localeCompare(b.id));
}

export function useMessages(token: string, thread: Conversation | undefined, refresh: () => void) {
 const [{ messages, more }, setHistory] = useState<{ messages: DirectMessage[]; more: boolean }>({ messages: [], more: false });
 const [loading, setLoading] = useState(!!thread?.latest);
 const [older, setOlder] = useState(false);
 const [error, setError] = useState('');
 const [attempt, setAttempt] = useState(0);
 const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
 const previous = useRef<AbortController | null>(null);
 const id = thread?.id;
 const latest = thread?.latest?.id;

 useEffect(() => {
  function onVisibility() { setVisible(!document.hidden); }
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
   document.removeEventListener('visibilitychange', onVisibility);
   previous.current?.abort();
  };
 }, []);

 useEffect(() => {
  if (!id || !latest) return;
  const controller = new AbortController();
  loadMessages(token, id, controller.signal).then(page => {
   if (controller.signal.aborted) return;
   setHistory(current => {
    if (!page.more || !current.messages.some(item => item.id === page.messages[0]?.id)) return page;
    return { messages: mergeMessages(current.messages, page.messages), more: current.more };
   });
   setError('');
  }).catch(cause => {
   if (controller.signal.aborted) return;
   setError(errorText(cause, 'Couldn’t load this conversation. Please try again.'));
   if (cause instanceof SocialsError && [402, 403, 404].includes(cause.status)) {
    setHistory({ messages: [], more: false });
    refresh();
   }
  }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
  return () => controller.abort();
 }, [token, id, latest, attempt, refresh]);

 useEffect(() => {
  if (!id || !visible) return;
  const ids = messages.filter(item => item.unread).slice(0, 40).map(item => item.id);
  if (!ids.length) return;
  const controller = new AbortController();
  markMessagesRead(token, id, ids, controller.signal).then(() => {
   if (controller.signal.aborted) return;
   setHistory(current => ({ ...current, messages: current.messages.map(item => ids.includes(item.id) ? { ...item, unread: false } : item) }));
   refresh();
  }).catch(() => {
   if (!controller.signal.aborted) setError('Couldn’t mark messages as read. Try again.');
  });
  return () => controller.abort();
 }, [token, id, messages, visible, refresh, attempt]);

 async function loadEarlier() {
  if (!id || !messages.length || older) return;
  const controller = new AbortController();
  previous.current = controller;
  setOlder(true);
  try {
   const page = await loadMessages(token, id, controller.signal, messages[0].id);
   if (controller.signal.aborted) return;
   setHistory(current => ({ messages: mergeMessages(current.messages, page.messages), more: page.more }));
   setError('');
  } catch (cause) {
   if (!controller.signal.aborted) setError(errorText(cause, 'Couldn’t load earlier messages.'));
  } finally {
   if (!controller.signal.aborted) setOlder(false);
  }
 }

 const append = useCallback((message: DirectMessage) => setHistory(current => ({ ...current, messages: mergeMessages(current.messages, [message]) })), []);
 return { messages, more, loading, older, loadEarlier, error, retry: () => setAttempt(value => value + 1), append };
}
