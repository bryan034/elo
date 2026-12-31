"use client";

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChatInput } from '@/components/ui/chat-input';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { sendMessage, type Conversation, type DirectMessage } from '@/lib/api/direct-messages';
import { changeConnection, decideConnection, SocialsError, type ConnectionDecision, type Expert, type IncomingConnection } from '@/lib/api/socials';
import { useChatCommand } from './chat-controls';
import { expertActions } from './expert-actions';
import { messagePath, networkPath, useNetwork } from './network-context';
import { Avatar, ExpertName } from './network-people';
import { useMessages, type useConversations } from './use-messages';
import '@/styles/network-messages.css';

const zone = 'Asia/Singapore';
const clock = new Intl.DateTimeFormat('en-SG', { hour: 'numeric', minute: '2-digit', timeZone: zone });
const calendar = new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone });
const day = (stamp: string) => calendar.format(Date.parse(stamp));

function MessageList({ threads, current }: { threads: Conversation[]; current?: string }) {
 const { data } = useNetwork();
 const [search, setSearch] = useState('');
 const filtered = threads.filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()));
 return <div className="network-threads">
  <h2>Messages</h2>
  <label><Icon name="search"/><input type="search" aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={event => setSearch(event.target.value)}/></label>
  <div className="network-thread-list">
   {filtered.map(item => {
    const message = item.latest;
    return <Link key={item.id} className="network-thread" data-analytics="Open conversation" href={messagePath('thread', item.id)} scroll={false} aria-current={item.id === current ? 'page' : undefined}>
     <Avatar name={item.name}/>
     <span className="network-snippet">
      <span><strong>{item.name}</strong>{message && <time dateTime={message.sent_at}>{day(message.sent_at) === calendar.format(Date.now()) ? clock.format(Date.parse(message.sent_at)) : day(message.sent_at)}</time>}</span>
      <span><span>{message ? (message.mine ? 'You · ' : '') + message.text : 'New conversation'}</span>{item.unread && <span className="network-unread"><span className="visually-hidden">Unread</span></span>}</span>
      {item.status === 'pending' && <small>{item.as_expert ? 'Connection request' : 'Awaiting reply'}</small>}
     </span>
    </Link>;
   })}
   {!filtered.length && <p className="small">{search.trim() ? 'No matching conversations.' : 'Your conversations will appear here.'}</p>}
   {!threads.length && data.access === 'enabled' && <Link className="btn ghost sm network-start" href={networkPath('discover')}>Discover experts</Link>}
  </div>
 </div>;
}

function MessageLog({ name, history, sending }: { name: string; sending?: string; history: ReturnType<typeof useMessages> }) {
 const log = useRef<HTMLDivElement>(null);
 const last = history.messages.at(-1)?.id;
 useLayoutEffect(() => {
  if (log.current) log.current.scrollTop = log.current.scrollHeight;
 }, [last, sending]);
 return <div className="network-log" role="log" aria-label={`Conversation with ${name}`} ref={log} data-analytics-ignore>
  {history.more && <button type="button" className="btn ghost sm" onClick={history.loadEarlier} disabled={history.older} aria-busy={history.older}>Load earlier messages</button>}
  {history.loading && <CardSkeleton label="Loading messages"/>}
  {history.messages.map((item, index, all) => {
   const date = day(item.sent_at);
   return <div key={item.id}>
    {(!index || day(all[index - 1].sent_at) !== date) && <p className="network-day">{date === calendar.format(Date.now()) ? 'Today' : date}</p>}
    <div className={`network-bubble${item.mine ? ' mine' : ''}`}>
     {!item.mine && <Avatar name={name}/>}
     <div><p><span className="visually-hidden">{item.mine ? 'You' : name} </span>{item.text}</p>
      <time dateTime={item.sent_at}>{clock.format(Date.parse(item.sent_at))}</time></div>
    </div>
   </div>;
  })}
  {sending && <div className="network-bubble mine" aria-busy="true"><div><p>{sending}</p><small>Sending…</small></div></div>}
  {history.error && <div role="alert" className="socials-error">{history.error} <button type="button" className="btn ghost sm" onClick={history.retry}>Retry</button></div>}
 </div>;
}

function ReplyToIntroduction({ thread, reload }: { thread: Conversation; reload: () => void }) {
 const { token, refresh } = useNetwork();
 const router = useRouter();
 const command = useChatCommand<ConnectionDecision, IncomingConnection>(body => decideConnection(token, thread.id, body));
 function decide(decision: ConnectionDecision['decision']) {
  command.run({ expected_version: thread.version, decision }, () => {
   if (decision === 'decline') router.replace(networkPath('messages'));
   reload();
   refresh();
  }, reload);
 }
 return <div className="network-invite">
  <p>Accept this connection to reply to {thread.name}.</p>
  <div className="network-actions">
   <button type="button" className="btn ghost sm" disabled={command.busy} onClick={() => decide('decline')}>Decline request</button>
   <button type="button" className="btn pri sm" disabled={command.busy} onClick={() => decide('accept')}>Accept request</button>
  </div>
  {command.error && <p role="alert" className="socials-error">{command.error}</p>}
 </div>;
}

type ThreadProps = {
 thread?: Conversation; expert?: Expert; reload: () => void;
 draft: string; update: (value: string) => void;
};

function Thread({ thread, expert, reload, draft, update }: ThreadProps) {
 const { data, token, book, refresh } = useNetwork();
 const input = useRef<HTMLTextAreaElement>(null);
 const name = thread?.name ?? expert?.name ?? '';
 const first = name.split(' ')[0];
 const history = useMessages(token, thread, reload);
 const existing = thread ?? data.connections.find(item => item.expert_id === expert?.id);
 const [introduced, setIntroduced] = useState(false);
 const pending = existing?.status !== 'connected';
 const waiting = pending && (introduced || !!thread?.latest);
 useEffect(() => {
  if (pending && thread?.latest?.mine && draft.trim() === thread.latest.text) update('');
 }, [pending, thread?.latest, draft, update]);
 const { run, error, busy } = useChatCommand<{ text: string }, DirectMessage>(async body => {
  let connection = existing;
  if (expert && (!connection || connection.status === 'withdrawn')) {
   connection = await changeConnection(token, expert.id, {
    mutation_id: body.mutation_id, expected_version: connection?.version ?? 0, action: 'request',
   });
   refresh();
  }
  if (!connection) throw new Error('This conversation is no longer available.');
  return sendMessage(token, connection.id, { ...body, expected_version: connection.version });
 });
 function send() {
  if (!draft.trim() || busy || waiting) return;
  run({ text: draft.trim() }, message => {
   history.append(message);
   setIntroduced(pending);
   update('');
   reload();
   input.current?.focus();
  }, cause => {
   if (cause instanceof SocialsError && [402, 403, 404, 409].includes(cause.status)) { refresh(); reload(); }
  });
 }
 return <div className="network-thread-body">
  <header>
   <Link href={networkPath('messages')} className="network-back" aria-label="All conversations" scroll={false}><Icon name="chevronLeft"/></Link>
   {expert ? <Link className="network-person" href={`${messagePath('to', expert.id)}&expert=${encodeURIComponent(expert.id)}`} scroll={false}>
    <Avatar name={expert.name} photo={expert.photo}/><div><h3><ExpertName expert={expert}/></h3><p>{expert.role} at {expert.organisation}</p></div>
   </Link> : <div className="network-person"><Avatar name={name}/><h3>{name}</h3></div>}
   {expert && expertActions(expert, data).bookable && <button type="button" className="btn ghost sm network-book"
    aria-label="Request a coffee chat" onClick={() => book(expert)}>
    <Icon name="chat"/><span>Coffee chat</span>
   </button>}
  </header>
  {!busy && !history.messages.length && !history.loading && !history.error && !thread?.latest ? <div className="network-hello">
   <Avatar name={name}/><h3>Say hello to {first}</h3>
   <p>Share what you’re working on and ask a specific question.</p>
   {expert && <button type="button" className="btn ghost sm" onClick={() => {
    update(`Hi ${first}! I’m interested in ${expert.skills[0]?.name || expert.field}. What project would you recommend for someone getting started?`);
    input.current?.focus();
   }}>Use a suggested introduction</button>}
  </div> : <MessageLog history={history} name={name} sending={busy ? draft.trim() : undefined}/>}
  {waiting && thread?.as_expert ? <ReplyToIntroduction thread={thread} reload={reload}/>
   : waiting ? <p className="network-invite" role="status">Introduction sent. You can write again when {first} accepts your request.</p>
   : <form onSubmit={event => { event.preventDefault(); send(); }}>
    {pending && <p className="small">{existing?.status === 'pending'
     ? 'Request sent. You can send one introduction while you wait.'
     : 'Sending your introduction also requests a connection.'}</p>}
    {error && <p role="alert" className="socials-error">{error} <button type="button" className="btn ghost sm" disabled={!draft.trim() || busy} onClick={send}>Retry</button></p>}
    <div className="network-composer">
     <ChatInput ref={input} aria-label="Write a message" value={busy ? '' : draft} onChange={event => update(event.target.value)}
      placeholder={`Message ${first}…`} maxLength={2000} readOnly={busy}/>
     <button type="submit" className="btn pri" aria-label="Send message" aria-busy={busy} disabled={busy || !draft.trim()}><Icon name="up"/></button>
    </div>
   </form>}
 </div>;
}

export function Messages({ inbox }: { inbox: ReturnType<typeof useConversations> }) {
 const { data, refresh } = useNetwork();
 const params = useSearchParams();
 const to = params.get('to');
 const id = params.get('thread');
 const [drafts, setDrafts] = useState<Record<string, string>>({});
 const [wide, setWide] = useState(false);
 const [initial, setInitial] = useState<string>();
 const panel = useRef<HTMLElement>(null);
 const threads = inbox.state.status === 'ready' ? inbox.state.data : [];
 const first = threads[0]?.id;
 const versions = threads.map(item => item.id + '/' + item.version).sort().join(',');
 const known = useRef<string | null>(null);
 useEffect(() => {
  if (inbox.state.status !== 'ready') return;
  if (known.current !== null && versions !== known.current) refresh();
  known.current = versions;
 }, [inbox.state.status, versions, refresh]);
 useEffect(() => {
  const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width > 680));
  if (panel.current) observer.observe(panel.current);
  return () => observer.disconnect();
 }, []);
 useEffect(() => {
  if (first && !initial) setInitial(first);
 }, [first, initial]);
 const connection = data.connections.find(item => item.expert_id === to);
 const thread = to ? threads.find(item => !item.as_expert && item.expert_id === to
  && (!connection || (item.id === connection.id && item.version >= connection.version)))
  : threads.find(item => item.id === (id ?? (wide ? initial : undefined)));
 const expert = !thread?.as_expert ? data.experts.find(item => item.id === (to ?? thread?.expert_id)) : undefined;
 const key = expert ? 'to-' + expert.id : 'thread-' + thread?.id;
 const canStart = expert && data.access === 'enabled' && expert.accepting && connection?.status !== 'declined';
 const unavailable = !thread && !canStart;
 return <section ref={panel} aria-label="Direct messages" className={`network-messages${to || id ? ' conversation-open' : ''}`}>
  {inbox.state.status === 'loading' && <CardSkeleton label="Loading conversations"/>}
  {inbox.state.status === 'error' && <div role="alert" className="network-empty">{inbox.state.message}<button type="button" className="btn ghost sm" onClick={inbox.retry}>Retry</button></div>}
  {inbox.state.status === 'ready' && <>
   <MessageList threads={threads} current={thread?.id}/>
   {unavailable ? <div className="network-hello">
    <Icon name="message"/>
    <h3>{id || to ? 'Conversation unavailable' : threads.length ? 'Choose a conversation' : 'Your inbox is empty'}</h3>
    {expert && !expert.accepting && <p>This expert is not taking new requests.</p>}
    {connection?.status === 'declined' && <p>Request declined</p>}
    {(id || to) && <Link className="btn ghost sm" href={networkPath('messages')}>All conversations</Link>}
    {data.access === 'enabled' && <Link className="btn ghost sm" href={networkPath('discover')}>Discover experts</Link>}
   </div> : <Thread key={thread ? thread.id + '/' + thread.version : key} thread={thread} expert={expert} reload={inbox.retry}
    draft={drafts[key] ?? ''} update={value => setDrafts(current => ({ ...current, [key]: value }))}/>}
  </>}
 </section>;
}
