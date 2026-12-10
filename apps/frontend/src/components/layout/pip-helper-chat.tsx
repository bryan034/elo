'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatThinking } from '@/components/ui/side-chat';
import { useProfile } from '@/features/profile/profile-provider';
import { routePipMessage, type PipDestination } from '@/lib/api/career';
import { featureFlags } from '@/lib/feature-flags';
import { errorText } from '@/lib/errors';
import { isPipHandoffTarget, storePipHandoff } from '@/lib/pip-handoff';

export const pipGreeting = 'What do you need help with?';

type QuickReply = { label: string; reply: string; destination: PipDestination };
const quickReplies: QuickReply[] = [
 { label: 'Discuss my career goal', reply: 'Let’s talk about your career goal.', destination: { kind: 'chat', target: 'career_goal_chat', href: '/career-goal/chat', label: 'Career goal chat' } },
 { label: 'Plan my roadmap', reply: 'Let’s plan your roadmap together.', destination: { kind: 'chat', target: 'roadmap_adviser_chat', href: '/roadmap?chat=1', label: 'Roadmap chat' } },
 { label: 'Improve my skills', reply: 'Your Skills Profile shows which skills to work on next.', destination: { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' } },
 { label: 'Find jobs', reply: 'Let’s look for openings that fit your goal.', destination: { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' } },
];

const agents = [
 { path: '/career-goal', label: 'Career' },
 { path: '/roadmap', label: 'Roadmap' },
 { path: '/cv', label: 'Skills' },
 { path: '/jobs', label: 'Jobs' },
];
const agentLabel = (pathname: string) => agents.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))?.label ?? 'Help';

type Entry = { id: number; from: 'pip' | 'you' | 'alert'; text: string };

export function PipHelperChat({ id, onClose, menu }: { id: string; onClose: (returnFocus: boolean) => void; menu?: ReactNode }) {
 const router = useRouter();
 const agent = agentLabel(usePathname());
 const { token } = useProfile();
 const composerId = useId();
 const [entries, setEntries] = useState<Entry[]>([]);
 const [draft, setDraft] = useState('');
 const [busy, setBusy] = useState(false);
 const [failedMessage, setFailedMessage] = useState<string | null>(null);
 const [showReplies, setShowReplies] = useState(true);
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
  if (!token || busy || !message) return;
  if (!retry) push({ from: 'you', text: message });
  setDraft('');
  setFailedMessage(null);
  setShowReplies(false);
  setBusy(true);
  const abort = new AbortController();
  request.current = abort;
  try {
   const answer = await routePipMessage(message, token, abort.signal);
   if (abort.signal.aborted) return;
   const unavailable = !featureFlags.jobs && answer.destination?.target === 'jobs';
   push({ from: 'pip', text: unavailable ? 'Jobs aren’t available yet.' : answer.reply });
   if (answer.destination && !unavailable) go(answer.destination, message);
   else setShowReplies(true);
  } catch (cause) {
   if (abort.signal.aborted) return;
   push({ from: 'alert', text: errorText(cause, 'Pip couldn’t reply just now.') });
   setFailedMessage(message);
   setShowReplies(true);
  } finally {
   if (!abort.signal.aborted) setBusy(false);
  }
 }

 return <SideChatPanel id={id} label="Ask Pip for help" className="workspace-pip-chat">
  <SideChatHeader context={agent} note="Tell me what you need and I’ll take you to the right place." onClose={() => onClose(true)} menu={menu} />
  <div className="adviser-messages" ref={log} role="log" aria-label="Messages with Pip">
   <SideChatMessage from="pip">{pipGreeting}</SideChatMessage>
   {entries.map(entry => entry.from === 'alert'
    ? <p key={entry.id} className="side-chat-note alert" role="alert">{entry.text}</p>
    : <SideChatMessage key={entry.id} from={entry.from}>{entry.text}</SideChatMessage>)}
   {busy && <SideChatThinking />}
   {(showReplies || failedMessage) && <SideChatReplies>
    {failedMessage && <button type="button" className="solid" disabled={busy} onClick={() => void ask(failedMessage, true)}>Try again</button>}
    {quickReplies.filter(option => featureFlags.jobs || option.destination.target !== 'jobs').map(option => <button key={option.label} type="button" disabled={busy} onClick={() => choose(option)}>{option.label}</button>)}
   </SideChatReplies>}
  </div>
  <SideChatComposer id={composerId} label="Tell Pip what you need" value={draft} onChange={setDraft} onSend={() => void ask(draft.trim())}
   canSend={!!draft.trim() && !busy && !!token} maxLength={1000} inputRef={input} />
 </SideChatPanel>;
}
