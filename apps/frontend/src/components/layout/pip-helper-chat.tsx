'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatThinking } from '@/components/ui/side-chat';
import { useProfile } from '@/features/profile/profile-provider';
import { CareerApiError, readPipChat, routePipMessage, type PipChatSummary, type PipDestination } from '@/lib/api/career';
import { featureFlags } from '@/lib/feature-flags';
import { errorText } from '@/lib/errors';
import { isPipHandoffTarget, storePipHandoff } from '@/lib/pip-handoff';
import { notifyPipChatsChanged } from './pip-chat-events';

export const pipGreeting = 'What do you need help with?';

type QuickReply = { label: string; reply: string; destination: PipDestination };
const quickReplies: QuickReply[] = [
 { label: 'Discuss my career goal', reply: 'Let’s talk about your career goal.', destination: { kind: 'chat', target: 'career_goal_chat', href: '/career-goal/chat', label: 'Career goal chat' } },
 { label: 'Plan my roadmap', reply: 'Let’s plan your roadmap together.', destination: { kind: 'chat', target: 'roadmap_adviser_chat', href: '/roadmap?chat=1', label: 'Roadmap chat' } },
 { label: 'Improve my skills', reply: 'Your Skills Profile shows which skills to work on next.', destination: { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' } },
 { label: 'Find jobs', reply: 'Let’s look for openings that fit your goal.', destination: { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' } },
];

type Entry = { id: number; from: 'pip' | 'you' | 'alert'; text: string };

const gone = (cause: unknown) => cause instanceof CareerApiError && cause.status === 404;
const jobsUnavailable = (destination: PipDestination | null) => !featureFlags.jobs && destination?.target === 'jobs';
const jobsUnavailableReply = 'Jobs aren’t available yet.';

export function PipHelperChat({ id, savedChat, onClose, menu }: { id: string; savedChat?: PipChatSummary | null; onClose: (returnFocus: boolean) => void; menu?: ReactNode }) {
 const router = useRouter();
 const { token } = useProfile();
 const composerId = useId();
 const [entries, setEntries] = useState<Entry[]>([]);
 const [draft, setDraft] = useState('');
 const [busy, setBusy] = useState(false);
 const [failedMessage, setFailedMessage] = useState<string | null>(null);
 const [showReplies, setShowReplies] = useState(!savedChat);
 const [chat, setChat] = useState(savedChat ?? null);
 const [history, setHistory] = useState<'loading' | 'failed' | 'ready'>(savedChat ? 'loading' : 'ready');
 const [historyAttempt, setHistoryAttempt] = useState(0);
 const nextId = useRef(0);
 const input = useRef<HTMLTextAreaElement>(null);
 const log = useRef<HTMLDivElement>(null);
 const request = useRef<AbortController | null>(null);
 const closing = useRef(onClose);
 closing.current = onClose;

 useEffect(() => {
  input.current?.focus();
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) closing.current(true); };
  document.addEventListener('keydown', escape);
  return () => { document.removeEventListener('keydown', escape); request.current?.abort(); };
 }, []);
 useEffect(() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight; }, [entries, busy]);
 useEffect(() => {
  if (!savedChat || !token) return;
  const abort = new AbortController();
  setHistory('loading');
  readPipChat(savedChat.id, token, abort.signal).then(saved => {
   if (abort.signal.aborted) return;
   setChat(saved);
   setEntries(saved.messages.map(message => ({
    id: nextId.current++,
    from: message.role === 'pip' ? 'pip' : 'you',
    text: jobsUnavailable(message.destination) ? jobsUnavailableReply : message.content,
   })));
   setHistory('ready');
  }, cause => {
   if (abort.signal.aborted) return;
   if (!gone(cause)) return setHistory('failed');
   setChat(null);
   setEntries([{ id: nextId.current++, from: 'alert', text: 'That chat is no longer available.' }]);
   setShowReplies(true);
   setHistory('ready');
   notifyPipChatsChanged();
  });
  return () => abort.abort();
 }, [savedChat, token, historyAttempt]);

 const push = (...items: Omit<Entry, 'id'>[]) => setEntries(all => [...all, ...items.map(item => ({ ...item, id: nextId.current++ }))]);

 function go(destination: PipDestination, message?: string) {
  if (destination.kind === 'chat' && message && isPipHandoffTarget(destination.target)) storePipHandoff(destination.target, message);
  router.push(destination.href);
  if (destination.kind === 'chat') closing.current(false);
 }

 function choose(option: QuickReply) {
  push({ from: 'you', text: option.label }, { from: 'pip', text: option.reply });
  setFailedMessage(null);
  setShowReplies(false);
  go(option.destination);
 }

 async function ask(message: string, retry = false) {
  if (!token || busy || !message || history !== 'ready') return;
  if (!retry) push({ from: 'you', text: message });
  setDraft('');
  setFailedMessage(null);
  setShowReplies(false);
  setBusy(true);
  const abort = new AbortController();
  request.current = abort;
  try {
   const answer = await routePipMessage(message, token, abort.signal, chat?.kind === 'helper' ? chat.id : undefined);
   if (abort.signal.aborted) return;
   setChat(answer.chat);
   notifyPipChatsChanged();
   const unavailable = jobsUnavailable(answer.destination);
   push({ from: 'pip', text: unavailable ? jobsUnavailableReply : answer.reply });
   if (answer.destination && !unavailable) go(answer.destination, message);
   else setShowReplies(true);
  } catch (cause) {
   if (abort.signal.aborted) return;
   const expired = !!chat && gone(cause);
   if (expired) {
    setChat(null);
    notifyPipChatsChanged();
   }
   push({ from: 'alert', text: expired ? 'That chat is no longer available. Try again to start a new one.' : errorText(cause, 'Pip couldn’t reply just now.') });
   setFailedMessage(message);
   setShowReplies(true);
  } finally {
   if (!abort.signal.aborted) setBusy(false);
  }
 }

 return <SideChatPanel id={id} label="Ask Pip for help" className="workspace-pip-chat">
  <SideChatHeader context={chat?.title ?? 'Online'} contextIsTitle={!!chat} note="Tell me what you need and I’ll take you to the right place." onClose={() => onClose(true)} menu={menu} />
  <div className="adviser-messages" ref={log} role="log" aria-label="Messages with Pip">
   <SideChatMessage from="pip">{pipGreeting}</SideChatMessage>
   {entries.map(entry => entry.from === 'alert'
    ? <p key={entry.id} className="side-chat-note alert" role="alert">{entry.text}</p>
    : <SideChatMessage key={entry.id} from={entry.from}>{entry.text}</SideChatMessage>)}
   {history === 'loading' && <p className="side-chat-note" role="status">Loading this chat…</p>}
   {history === 'failed' && <>
    <p className="side-chat-note alert" role="alert">We couldn’t load this chat.</p>
    <SideChatReplies><button type="button" className="solid" onClick={() => setHistoryAttempt(attempt => attempt + 1)}>Try again</button></SideChatReplies>
   </>}
   {busy && <SideChatThinking />}
   {(showReplies || failedMessage) && <SideChatReplies>
    {failedMessage && <button type="button" className="solid" disabled={busy} onClick={() => void ask(failedMessage, true)}>Try again</button>}
    {quickReplies.filter(option => featureFlags.jobs || option.destination.target !== 'jobs').map(option => <button key={option.label} type="button" disabled={busy} onClick={() => choose(option)}>{option.label}</button>)}
   </SideChatReplies>}
  </div>
  <SideChatComposer id={composerId} label="Tell Pip what you need" value={draft} onChange={setDraft} onSend={() => void ask(draft.trim())}
   canSend={!!draft.trim() && !busy && !!token && history === 'ready'} maxLength={1000} inputRef={input} />
 </SideChatPanel>;
}
