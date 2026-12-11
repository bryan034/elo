'use client';

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatThinking } from '@/components/ui/side-chat';
import { deviceTimeZone } from '@/features/profile/planning-preferences';
import { useProfile } from '@/features/profile/profile-provider';
import { CareerApiError, readPipChat, routePipMessage, type PipAction, type PipActionResult, type PipChatSummary, type PipDestination, type PipPage } from '@/lib/api/career';
import { featureFlags } from '@/lib/feature-flags';
import { errorText } from '@/lib/errors';
import { isPipHandoffTarget, storePipHandoff } from '@/lib/pip-handoff';
import { emitWorkspaceChanged, type WorkspaceService } from '@/lib/workspace-events';
import { notifyPipChatsChanged } from './pip-chat-events';

export const pipGreeting = 'What do you need help with?';

const pageQuestion = 'What can I do on this page?';

type QuickReply = { label: string; reply: string; destination: PipDestination };
const quickReplies: QuickReply[] = [
 { label: 'Discuss my career goal', reply: 'Let’s talk about your career goal.', destination: { kind: 'chat', target: 'career_goal_chat', href: '/career-goal/chat', label: 'Career goal chat' } },
 { label: 'Plan my roadmap', reply: 'Let’s plan your roadmap together.', destination: { kind: 'chat', target: 'roadmap_adviser_chat', href: '/roadmap?chat=1', label: 'Roadmap chat' } },
 { label: 'Improve my skills', reply: 'Your Skills Profile shows which skills to work on next.', destination: { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' } },
 { label: 'Find jobs', reply: 'Let’s look for openings that fit your goal.', destination: { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' } },
];

type Entry = { id: number; from: 'pip' | 'you' | 'alert'; text: string; destination?: PipDestination; handoff?: string; actions?: PipActionResult[] };

const gone = (cause: unknown) => cause instanceof CareerApiError && cause.status === 404;
const jobsUnavailable = (destination: PipDestination | null) => !featureFlags.jobs && destination?.target === 'jobs';
const jobsUnavailableReply = 'Jobs aren’t available yet.';
const onPage = (destination: PipDestination, pathname: string) => destination.kind === 'page' && destination.href.split(/[?#]/)[0] === pathname;

function currentPage(): PipPage {
 const path = `${window.location.pathname}${window.location.search}`.slice(0, 300);
 try { return { path, time_zone: deviceTimeZone() }; } catch { return { path }; }
}

export function PipHelperChat({ id, savedChat, onClose, menu }: { id: string; savedChat?: PipChatSummary | null; onClose: (returnFocus: boolean) => void; menu?: ReactNode }) {
 const router = useRouter();
 const pathname = usePathname();
 const { token } = useProfile();
 const composerId = useId();
 const [entries, setEntries] = useState<Entry[]>([]);
 const [draft, setDraft] = useState('');
 const [busy, setBusy] = useState(false);
 const [failedMessage, setFailedMessage] = useState<string | null>(null);
 const [offer, setOffer] = useState<PipAction | null>(null);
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
   setEntries(saved.messages.map((message, index) => {
    const previous = saved.messages[index - 1];
    const unavailable = jobsUnavailable(message.destination);
    return {
     id: nextId.current++,
     from: message.role === 'pip' ? 'pip' : 'you',
     text: unavailable ? jobsUnavailableReply : message.content,
     destination: unavailable ? undefined : message.destination ?? undefined,
     handoff: previous?.role === 'user' ? previous.content : undefined,
    };
   }));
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

 function go(destination: PipDestination, handoff?: string) {
  if (destination.kind === 'chat' && handoff && isPipHandoffTarget(destination.target)) storePipHandoff(destination.target, handoff);
  router.push(destination.href);
  if (destination.kind === 'chat') closing.current(false);
 }

 function choose(option: QuickReply) {
  push({ from: 'you', text: option.label }, { from: 'pip', text: option.reply });
  setFailedMessage(null);
  setOffer(null);
  setShowReplies(false);
  go(option.destination);
 }

 function follow(destination: PipDestination, handoff?: string) {
  input.current?.focus();
  go(destination, handoff);
 }

 function accept(action: PipAction) {
  push({ from: 'you', text: 'Yes' });
  setOffer(null);
  setShowReplies(false);
  follow(action.destination, action.handoff ?? undefined);
 }

 function decline() {
  push({ from: 'you', text: 'No thanks' });
  setOffer(null);
  setShowReplies(true);
  input.current?.focus();
 }

 async function ask(message: string, retry = false) {
  if (!token || busy || !message || history !== 'ready') return;
  if (!retry) push({ from: 'you', text: message });
  if (draft.trim() === message) setDraft('');
  setFailedMessage(null);
  setOffer(null);
  setShowReplies(false);
  setBusy(true);
  const abort = new AbortController();
  request.current = abort;
  try {
   const answer = await routePipMessage(message, token, abort.signal, chat?.kind === 'helper' ? chat.id : undefined, currentPage());
   if (abort.signal.aborted) return;
   setChat(answer.chat);
   notifyPipChatsChanged();
   const unavailable = jobsUnavailable(answer.destination);
   const next = answer.offer && !jobsUnavailable(answer.offer.action.destination) ? answer.offer : null;
   push({ from: 'pip', text: unavailable ? jobsUnavailableReply : answer.reply, destination: unavailable ? undefined : answer.destination ?? undefined, handoff: message, actions: answer.actions });
   const changed = new Set<WorkspaceService>();
   for (const action of answer.actions) if (action.status === 'done') changed.add(action.service);
   for (const service of changed) emitWorkspaceChanged(service);
   if (next) push({ from: 'pip', text: next.text });
   setOffer(next?.action ?? null);
   setShowReplies(!next);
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

 const latest = entries.at(-1);
 const awaitingGo = !!latest?.destination && !onPage(latest.destination, pathname);

 return <SideChatPanel id={id} label="Ask Pip for help" className="workspace-pip-chat">
  <SideChatHeader context={chat?.title ?? 'Online'} contextIsTitle={!!chat} note="Ask me about this page or anything in elo." onClose={() => onClose(true)} menu={menu} />
  <div className="adviser-messages" ref={log} role="log" aria-label="Messages with Pip">
   <SideChatMessage from="pip">{pipGreeting}</SideChatMessage>
   {entries.map(entry => entry.from === 'alert'
    ? <p key={entry.id} className="side-chat-note alert" role="alert">{entry.text}</p>
    : <Fragment key={entry.id}>
     <SideChatMessage from={entry.from}>{entry.text}</SideChatMessage>
     {entry.actions?.map((action, index) => action.status === 'done'
      ? <p key={index} className="side-chat-note">{action.summary}</p>
      : <p key={index} className="side-chat-note alert" role="alert">{action.summary}</p>)}
     {entry.destination && !onPage(entry.destination, pathname) && <SideChatReplies>
      <button type="button" onClick={() => follow(entry.destination!, entry.handoff)}>{`${entry.destination.kind === 'chat' ? 'Open' : 'Go to'} ${entry.destination.label}`}</button>
     </SideChatReplies>}
    </Fragment>)}
   {offer && <SideChatReplies>
    <button type="button" className="solid" onClick={() => accept(offer)}>Yes</button>
    <button type="button" onClick={decline}>No thanks</button>
   </SideChatReplies>}
   {history === 'loading' && <p className="side-chat-note" role="status">Loading this chat…</p>}
   {history === 'failed' && <>
    <p className="side-chat-note alert" role="alert">We couldn’t load this chat.</p>
    <SideChatReplies><button type="button" className="solid" onClick={() => setHistoryAttempt(attempt => attempt + 1)}>Try again</button></SideChatReplies>
   </>}
   {busy && <SideChatThinking />}
   {((showReplies && !awaitingGo) || failedMessage) && <SideChatReplies>
    {failedMessage && <button type="button" className="solid" disabled={busy} onClick={() => void ask(failedMessage, true)}>Try again</button>}
    <button type="button" disabled={busy} onClick={() => void ask(pageQuestion)}>What can I do here?</button>
    {quickReplies.filter(option => featureFlags.jobs || option.destination.target !== 'jobs').map(option => <button key={option.label} type="button" disabled={busy} onClick={() => choose(option)}>{option.label}</button>)}
   </SideChatReplies>}
  </div>
  <SideChatComposer id={composerId} label="Tell Pip what you need" value={draft} onChange={setDraft} onSend={() => void ask(draft.trim())}
   canSend={!!draft.trim() && !busy && !!token && history === 'ready'} maxLength={1000} inputRef={input} />
 </SideChatPanel>;
}
