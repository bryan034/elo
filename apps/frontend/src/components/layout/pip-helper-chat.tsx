'use client';

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ChatLog } from '@/components/ui/use-chat-scroll';
import { focusUnlessTouch } from '@/components/ui/touch-focus';
import { usePhoneLayout } from '@/components/ui/use-phone-layout';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatThinking } from '@/components/ui/side-chat';
import { networkAnswer, networkQuestions } from '@/features/chats-socials/pip-network';
import { deviceTimeZone } from '@/features/profile/planning-preferences';
import { useProfile } from '@/features/profile/profile-provider';
import { CareerApiError, readPipChat, routePipMessage, type PipAction, type PipActionResult, type PipChatKind, type PipChatSummary, type PipDestination, type PipPage } from '@/lib/api/career';
import { openPremium } from '@/lib/api/premium';
import { loadExpertStatus } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { errorText } from '@/lib/errors';
import { isPipHandoffTarget, storePipHandoff } from '@/lib/pip-handoff';
import { emitWorkspaceChanged, type WorkspaceService } from '@/lib/workspace-events';
import { notifyPipChatsChanged } from './pip-chat-events';

export const pipGreeting = 'What do you need help with?';

const pageQuestion = 'What can I do on this page?';

type QuickReply = { label: string; reply: string; destination: PipDestination };
const roadmapPlanning: PipDestination = { kind: 'page', target: 'roadmap_adviser_chat', href: '/roadmap', label: 'Roadmap' };
const quickReplies: QuickReply[] = [
 { label: 'Discuss my career goal', reply: 'Let’s talk about your career goal.', destination: { kind: 'chat', target: 'career_goal_chat', href: '/career-goal/chat', label: 'Career goal chat' } },
 { label: 'Plan my roadmap', reply: 'Let’s plan your roadmap together.', destination: roadmapPlanning },
 { label: 'Improve my skills', reply: 'Your Skills Profile shows which skills to work on next.', destination: { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' } },
 { label: 'Find jobs', reply: 'Let’s look for openings that fit your goal.', destination: { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' } },
];

type SavedPlace = { label: string; href: string; closesChat?: boolean };
type Entry = { id: number; from: 'pip' | 'you' | 'alert' | 'saved'; text: string; destination?: PipDestination; secondary?: PipDestination; handoff?: string; actions?: PipActionResult[]; place?: SavedPlace };

const gone = (cause: unknown) => cause instanceof CareerApiError && cause.status === 404;
const jobsUnavailable = (destination: PipDestination | null) => !featureFlags.jobs && destination?.target === 'jobs';
const jobsUnavailableReply = 'Jobs aren’t available yet.';
const isNetwork = (path: string) => path === '/chats-socials' || path === '/chats-socials/apply';
const onPage = (destination: PipDestination, pathname: string) => destination.kind === 'page' && (isNetwork(pathname)
 ? destination.href === pathname + window.location.search : destination.href.split(/[?#]/)[0] === pathname);
const showsDestination = (destination: PipDestination, pathname: string) => destination.target === 'upgrade_premium'
 || (pathname === '/jobs' && destination.target === 'jobs' && destination.href !== pathname + window.location.hash)
 || destination.target === 'network_premium' || !onPage(destination, pathname);
const inPip = (destination: PipDestination) => destination.target === 'roadmap_adviser_chat' ? roadmapPlanning : destination;
function destinationLabel({ target, kind, label }: PipDestination) {
 if (target === 'upgrade_premium' || target === 'network_premium' || target === 'expert_matches') return label;
 if (target.startsWith('expert_')) return `Open ${label}`;
 if (target === 'roadmap' || target === 'roadmap_adviser_chat') return 'Open Roadmap';
 return `${kind === 'chat' ? 'Open' : 'Go to'} ${label}`;
}

const savedPlaces: Partial<Record<PipChatKind, { label: string; path?: string; closesChat?: boolean }>> = {
 roadmap: { label: 'Open Roadmap', path: '/roadmap' },
 goal: { label: 'Open Career goal chat', closesChat: true },
 goal_refine: { label: 'Open Career goal chat', closesChat: true },
 discovery: { label: 'Open Career discovery', closesChat: true },
 skill: { label: 'Open Skills Profile', path: '/cv' },
 cv_review: { label: 'Open Skills Profile' },
};

function savedPlace({ kind, href }: PipChatSummary): SavedPlace | undefined {
 const place = savedPlaces[kind];
 return place && href ? { label: place.label, href: place.path ?? href, closesChat: place.closesChat } : undefined;
}

function currentPage(destination?: string): PipPage {
 const { pathname, search } = window.location;
 const path = (destination ?? (isNetwork(pathname) ? pathname : pathname + search)).slice(0, 300);
 try { return { path, time_zone: deviceTimeZone() }; } catch { return { path }; }
}

function containPhoneTab(event: ReactKeyboardEvent<HTMLElement>) {
 if (event.key !== 'Tab' || event.defaultPrevented) return;
 const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, a[href], input, textarea, [tabindex]'))
  .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length);
 if (!controls.length) return;
 const at = controls.indexOf(document.activeElement as HTMLElement);
 event.preventDefault();
 controls[(at + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
}

export function PipHelperChat({ id, savedChat, onClose, menu }: { id: string; savedChat?: PipChatSummary | null; onClose: (returnFocus: boolean) => void; menu?: ReactNode | ((chat: PipChatSummary | null) => ReactNode) }) {
 const router = useRouter();
 const pathname = usePathname();
 const { token, account } = useProfile();
 const premium = account?.account_type === 'premium';
 const networking = isNetwork(pathname);
 const expert = useSection(loadExpertStatus, networking ? token : undefined);
 const questions = networking ? networkQuestions(pathname, premium, expert.state.status === 'ready' ? expert.state.data.status : undefined) : [];
 const composerId = useId();
 const [entries, setEntries] = useState<Entry[]>([]);
 const [draft, setDraft] = useState('');
 const [busy, setBusy] = useState(false);
 const [failedMessage, setFailedMessage] = useState<{ message: string; page: PipPage } | null>(null);
 const [offer, setOffer] = useState<PipAction | null>(null);
 const [showReplies, setShowReplies] = useState(!savedChat);
 const [chat, setChat] = useState(savedChat ?? null);
 const [history, setHistory] = useState<'loading' | 'failed' | 'ready'>(savedChat ? 'loading' : 'ready');
 const [historyAttempt, setHistoryAttempt] = useState(0);
 const nextId = useRef(0);
 const input = useRef<HTMLTextAreaElement>(null);
 const panel = useRef<HTMLElement>(null);
 const closeButton = useRef<HTMLButtonElement>(null);
 const phone = usePhoneLayout();
 const log = useRef<HTMLDivElement>(null);
 const request = useRef<AbortController | null>(null);
 const closing = useRef(onClose);
 closing.current = onClose;

 useLayoutEffect(() => {
  if (!phone || !panel.current) return;
  const blocked: HTMLElement[] = [];
  const app = panel.current.closest('.app');
  for (let node: HTMLElement | null = panel.current; app && node && node !== app; node = node.parentElement) {
   for (const sibling of Array.from(node.parentElement!.children)) {
    if (!(sibling instanceof HTMLElement) || sibling === node || sibling.inert || sibling.querySelector('[aria-modal="true"]')) continue;
    sibling.inert = true;
    blocked.push(sibling);
   }
  }
  closeButton.current?.focus({ preventScroll: true });
  return () => { for (const sibling of blocked) sibling.inert = false; };
 }, [phone, pathname]);

 useEffect(() => {
  if (!phone) focusUnlessTouch(input.current);
 }, [phone]);
 useEffect(() => {
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) closing.current(true); };
  document.addEventListener('keydown', escape);
  return () => { document.removeEventListener('keydown', escape); request.current?.abort(); };
 }, []);
 useEffect(() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight; }, [entries, busy]);
 useEffect(() => {
  if (!savedChat || !token) return;
  const abort = new AbortController();
  setHistory('loading');
  readPipChat(savedChat.id, token, abort.signal).then(async saved => {
   if (abort.signal.aborted) return;
   setChat(saved);
   const restored: Entry[] = saved.messages.map((message, index) => {
    const previous = saved.messages[index - 1];
    const unavailable = jobsUnavailable(message.destination);
    return {
     id: nextId.current++,
     from: message.role === 'pip' ? 'pip' : 'you',
     text: unavailable ? jobsUnavailableReply : message.content,
     destination: unavailable || !message.destination ? undefined : inPip(message.destination),
     handoff: previous?.role === 'user' ? previous.content : undefined,
    };
   });
   const latest = restored.at(-1);
   if (latest?.destination) {
    const current = await networkAnswer(latest.destination, token, premium, abort.signal).catch(() => undefined);
    if (abort.signal.aborted) return;
    if (current) Object.assign(latest, current);
   }
   if (saved.kind !== 'helper') {
    const place = savedPlace(saved), last = restored.at(-1)?.destination;
    restored.push({ id: nextId.current++, from: 'saved', text: restored.length ? '' : 'No messages were saved for this chat.',
     place: last && destinationLabel(last) === place?.label ? undefined : place });
   }
   setEntries(restored);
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
 }, [savedChat, token, historyAttempt, premium]);

 const push = (...items: Omit<Entry, 'id'>[]) => setEntries(all => [...all, ...items.map(item => ({ ...item, id: nextId.current++ }))]);

 function go(destination: PipDestination, handoff?: string) {
  if (destination.kind === 'chat' && handoff && isPipHandoffTarget(destination.target)) storePipHandoff(destination.target, handoff);
  if (destination.target === 'jobs' && pathname === '/jobs') {
   const hash = new URL(destination.href, window.location.origin).hash || '#find-jobs';
   const oldURL = window.location.href;
   if (window.location.hash !== hash) window.history.pushState(null, '', hash);
   window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: window.location.href }));
  } else if (destination.target !== 'roadmap_adviser_chat' || !onPage(destination, pathname)) router.push(destination.href);
  if (destination.kind === 'chat' || destination.href.startsWith('/chats-socials')) closing.current(false);
 }

 function visit({ href, closesChat }: SavedPlace) {
  focusUnlessTouch(input.current);
  const target = new URL(href, window.location.origin);
  if (target.pathname !== window.location.pathname) router.push(href);
  else {
   if (target.search !== window.location.search) window.history.pushState(null, '', href);
   window.dispatchEvent(new PopStateEvent('popstate'));
  }
  if (closesChat) closing.current(false);
 }

 function choose(option: QuickReply) {
  push({ from: 'you', text: option.label }, { from: 'pip', text: option.reply });
  setFailedMessage(null);
  setOffer(null);
  setShowReplies(false);
  go(option.destination);
 }

 function follow(destination: PipDestination, handoff?: string) {
  if (destination.target === 'upgrade_premium' || destination.target === 'network_premium') {
   openPremium(destination.target === 'network_premium' ? 'network' : 'plan');
   return;
  }
  focusUnlessTouch(input.current);
  go(destination, handoff);
 }

 function accept(action: PipAction) {
  const destination = inPip(action.destination);
  setOffer(null);
  setShowReplies(false);
  if (destination.target === 'roadmap_adviser_chat' && action.handoff) {
   const path = onPage(destination, pathname) ? undefined : destination.href;
   follow(destination);
   void ask(action.handoff, false, path);
   return;
  }
  push({ from: 'you', text: 'Yes' });
  follow(destination, action.handoff ?? undefined);
 }

 function decline() {
  push({ from: 'you', text: 'No thanks' });
  setOffer(null);
  setShowReplies(true);
  focusUnlessTouch(input.current);
 }

 async function ask(message: string, retry = false, path?: string) {
  if (!token || busy || !message || history !== 'ready') return;
  if (phone && panel.current?.querySelector('button:focus')) closeButton.current?.focus({ preventScroll: true });
  const page = retry && failedMessage ? failedMessage.page : { ...currentPage(path), turn_id: crypto.randomUUID() };
  if (!retry) push({ from: 'you', text: message });
  if (draft.trim() === message) setDraft('');
  setFailedMessage(null);
  setOffer(null);
  setShowReplies(false);
  setBusy(true);
  const abort = new AbortController();
  request.current = abort;
  try {
   const answer = await routePipMessage(message, token, abort.signal, chat?.id, page);
   if (abort.signal.aborted) return;
   setChat(answer.chat);
   notifyPipChatsChanged();
   const unavailable = jobsUnavailable(answer.destination);
   const next = answer.offer && !jobsUnavailable(answer.offer.action.destination) ? answer.offer : null;
   const local = answer.destination ? await networkAnswer(answer.destination, token, premium, abort.signal).catch(() => undefined) : undefined;
   if (abort.signal.aborted) return;
   push({ from: 'pip', text: unavailable ? jobsUnavailableReply : answer.reply,
    destination: unavailable || !answer.destination ? undefined : inPip(answer.destination), handoff: message, actions: answer.actions, ...local });
   const changed = new Set<WorkspaceService>();
   for (const action of answer.actions) if (action.status === 'done') changed.add(action.service);
   if (answer.destination?.target === 'roadmap_adviser_chat') changed.add('roadmap');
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
   setFailedMessage({ message, page });
   setShowReplies(true);
  } finally {
   if (!abort.signal.aborted) setBusy(false);
  }
 }

 const latest = entries.at(-1);
 const awaitingDestination = !!latest?.destination && showsDestination(latest.destination, pathname);
 const followUps = networking && chat?.kind !== 'task'
  ? questions.filter(question => !entries.some(entry => entry.from === 'you' && entry.text === question)) : [];

 return <SideChatPanel id={id} label="Ask Pip for help" className="workspace-pip-chat" panelRef={panel} modal={phone}
  onKeyDown={phone ? containPhoneTab : undefined} onSwipeClose={() => onClose(true)}>
  <SideChatHeader context={chat?.title ?? 'Online'} contextIsTitle={!!chat} note="Ask me about this page or anything in elo." closeRef={closeButton} onClose={() => onClose(true)} menu={typeof menu === 'function' ? menu(chat) : menu} />
  <ChatLog layout="side" label="Messages with Pip" logRef={log}>
   <SideChatMessage from="pip">{pipGreeting}</SideChatMessage>
   {entries.map(entry => entry.from === 'alert'
    ? <p key={entry.id} className="side-chat-note alert" role="alert">{entry.text}</p>
    : entry.from === 'saved'
    ? <Fragment key={entry.id}>
     {entry.text && <p className="side-chat-note">{entry.text}</p>}
     {entry.place && entry.place.href !== pathname && <SideChatReplies>
      <button type="button" onClick={() => visit(entry.place!)}>{entry.place.label}</button>
     </SideChatReplies>}
    </Fragment>
    : <Fragment key={entry.id}>
     <SideChatMessage from={entry.from}>{entry.text}</SideChatMessage>
     {entry.actions?.map((action, index) => action.status === 'done'
      ? <p key={index} className="side-chat-note">{action.summary}</p>
      : <p key={index} className="side-chat-note alert" role="alert">{action.summary}</p>)}
     {entry.destination && showsDestination(entry.destination, pathname) && <SideChatReplies>
      <button type="button" className={entry.secondary ? 'solid' : undefined} onClick={() => follow(entry.destination!, entry.handoff)}>{destinationLabel(entry.destination)}</button>
      {entry.secondary && <button type="button" onClick={() => follow(entry.secondary!)}>{entry.secondary.label}</button>}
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
   {((showReplies && (!awaitingDestination || followUps.length > 0)) || failedMessage) && <SideChatReplies>
    {failedMessage && <button type="button" className="solid" disabled={busy} onClick={() => void ask(failedMessage.message, true)}>Try again</button>}
    {!awaitingDestination && <button type="button" disabled={busy} onClick={() => void ask(pageQuestion)}>What can I do here?</button>}
    {followUps.map(question =>
     <button key={question} type="button" disabled={busy} onClick={() => void ask(question)}>{question}</button>)}
    {!networking && quickReplies.filter(option => featureFlags.jobs || option.destination.target !== 'jobs').map(option => <button key={option.label} type="button" disabled={busy} onClick={() => choose(option)}>{option.label}</button>)}
    {!networking && chat?.kind !== 'task' && <button type="button" disabled={busy} onClick={() => void ask('Find an expert')}>Find an expert</button>}
   </SideChatReplies>}
  </ChatLog>
  <SideChatComposer id={composerId} label="Tell Pip what you need" value={draft} onChange={setDraft} onSend={() => void ask(draft.trim())}
   canSend={!!draft.trim() && !busy && !!token && history === 'ready'} maxLength={1000} inputRef={input} />
 </SideChatPanel>;
}
