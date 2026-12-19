"use client";

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton, PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { loadExpertInbox, loadSocials, type ChatBooking, type Expert, type SocialsWorkspace } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { BookingDetails, ExpertBooking, ReportChat } from './chat-booking';
import { chatStatus } from './chat-controls';
import { ChatRequest } from './chat-request';
import { pendingChatRequest, type PendingChatRequest } from './pending-chat-request';
import { Discover } from './discover';
import { MyProfile } from './member-profile';
import { Messages } from './messages';
import { useConversations } from './use-messages';
import { ExpertListing } from './expert-listing';
import { ExpertReviews } from './expert-reviews';
import { ApplyLink, hasExpertListing } from './expert-entry';
import { NetworkContext, networkPath, useNetwork, type NetworkTab } from './network-context';
import { Contacts, ExpertRow, MemberRequests, ProfileDialog } from './network-people';
import { NetworkUpgrade } from './network-upgrade';
import '@/styles/chats-socials.css';
import '@/styles/network-directory.css';

function ExpertInbox({ report }: { report: (booking: ChatBooking) => void }) {
 const { token, refreshInbox } = useNetwork();
 const inbox = useSection(loadExpertInbox, token);
 useEffect(refreshInbox, [refreshInbox]);
 return <ExpertListing reload={inbox.retry}>
  <MemberRequests/>
  <section><h3>Coffee chat requests</h3>
   {inbox.state.status === 'loading' && <CardSkeleton label="Loading requests"/>}
   {inbox.state.status === 'error' && <p role="alert" className="socials-error">{inbox.state.message}</p>}
   {inbox.state.status === 'ready' && (inbox.state.data.length ? <div className="socials-list">
    {inbox.state.data.map(booking => <ExpertBooking key={`${booking.id}:${booking.version}`} booking={booking} token={token} saved={inbox.retry} report={() => report(booking)}/>)}
   </div> : <p className="network-empty">Your coffee chat requests will appear here.</p>)}
  </section>
 </ExpertListing>;
}

const chatViews = ['Upcoming', 'Pending', 'Past'] as const;
type ChatView = typeof chatViews[number];
const emptyChats: Record<ChatView, string> = {
 Upcoming: 'No upcoming chats. Confirmed chats will appear here.',
 Pending: 'You have no requests awaiting a reply.',
 Past: 'No past chats or closed requests yet.',
};

function chatView(booking: ChatBooking, now: number): ChatView {
 if (booking.status === 'requested' || booking.status === 'submitting') return 'Pending';
 const end = Date.parse(booking.starts_at) + booking.duration_minutes * 60_000;
 return booking.status === 'accepted' && end > now ? 'Upcoming' : 'Past';
}

function coffeePath(view: ChatView) {
 return `${networkPath('coffee')}&view=${view.toLowerCase()}`;
}

function CoffeeChats({ report }: { report: (booking: ChatBooking) => void }) {
 const { token, data, refresh } = useNetwork();
 const router = useRouter();
 const params = useSearchParams();
 const available = data.experts.filter(item => item.accepting && item.open_slots);
 const now = Date.now();
 const groups: Record<ChatView, ChatBooking[]> = { Upcoming: [], Pending: [], Past: [] };
 const byTime = [...data.bookings].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
 for (const booking of byTime) groups[chatView(booking, now)].push(booking);
 groups.Past.reverse();
 const fragment = typeof window === 'undefined' ? '' : window.location.hash;
 const linked = data.bookings.find(item => fragment === `#booking-${encodeURIComponent(item.id)}`);
 const requested = chatViews.find(item => item.toLowerCase() === params.get('view'));
 const view = requested ?? (linked && chatView(linked, now)) ?? chatViews.find(item => groups[item].length) ?? 'Upcoming';

 return <>
  <section aria-labelledby="socials-bookings">
   <div className="network-split">
    <h2 id="socials-bookings">Your coffee chats</h2>
    <button type="button" className="btn ghost sm" onClick={refresh}><Icon name="refresh"/>Refresh chats</button>
   </div>
   <div className="socials-views" role="group" aria-label="Coffee chat views">
    {chatViews.map(item => <button key={item} type="button" aria-label={item} aria-pressed={view === item}
     onClick={() => router.replace(coffeePath(item), { scroll: false })}>
     {item}<span>{groups[item].length}</span>
    </button>)}
   </div>
   {chatViews.map(item => <div key={item} hidden={view !== item}>
    {groups[item].length ? <div className="socials-list">{groups[item].map(booking =>
     <BookingDetails key={booking.id} booking={booking} token={token} refresh={refresh} report={() => report(booking)}/>)}</div>
     : <p className="network-empty" role="status"><Icon name="chat"/>{emptyChats[item]}</p>}
   </div>)}
  </section>
  {data.access === 'enabled' && <section>
   <h2>Available for a coffee chat</h2>
   <p className="small">All times are in Singapore time.</p>
   {available.length ? <div className="network-rows">{available.map(item => <ExpertRow key={item.id} expert={item} mode="coffee"/>)}</div>
    : <p className="network-empty">No upcoming times. Check back later.</p>}
  </section>}
 </>;
}

function tabs(data: SocialsWorkspace, unread: number) {
 const member = data.access === 'enabled';
 const peers = data.incoming.filter(item => item.expert_id.startsWith('member_'));
 const items: { id: NetworkTab; label: string; icon: string; compact?: string; count?: number }[] = [
  { id: 'discover', label: 'Discover', icon: 'compass' },
 ];
 if (member || peers.length) items.push({ id: 'connections', count: peers.filter(item => item.status === 'pending').length, label: 'My connections', compact: 'People', icon: 'people' });
 if (member || peers.length || data.expert_inbox) items.push({ id: 'messages', label: 'Messages', icon: 'message', count: unread });
 if (member || data.bookings.length) items.push({ id: 'coffee', label: 'Coffee chats', compact: 'Coffee', icon: 'chat' });
 if (member) items.push({ id: 'saved', label: 'Saved', icon: 'bookmark' });
 if (data.expert_inbox) items.push({ id: 'expert', label: 'Expert inbox', compact: 'Inbox', icon: 'brief',
  count: data.incoming.filter(item => !item.expert_id.startsWith('member_') && item.status === 'pending').length });
 if (data.operator) items.push({ id: 'review', label: 'Review applications', compact: 'Review', icon: 'lock' });
 return items;
}

type BookingSheet = { expert: Pick<Expert, 'id' | 'name'>; hidden: boolean; restored?: PendingChatRequest };

function Network({ token, premium, data, refresh, booking, book, notice, setNotice }: {
 token: string; premium: boolean; data: SocialsWorkspace; refresh: () => void;
 booking: BookingSheet | null; book: (expert: BookingSheet['expert']) => void; notice: string; setNotice: (message: string) => void;
}) {
 const params = useSearchParams();
 const router = useRouter();
 const nav = useRef<HTMLElement>(null);
 const [report, setReport] = useState<ChatBooking | null>(null);
 const conversations = useConversations(data.access === 'enabled' || data.expert_inbox || data.incoming.length ? token : undefined, params.get('tab') === 'messages');
 const threads = conversations.state.status === 'ready' ? conversations.state.data : [];
 const unread = threads.filter(item => item.unread).length;
 const items = tabs(data, unread);
 const initial = data.access === 'locked' && data.expert_inbox ? 'expert' : 'discover';
 const requested = params.get('tab') ?? initial;
 const tab = items.find(item => item.id === requested)?.id ?? 'discover';
 const selectedId = params.get('expert');
 const selected = data.access === 'enabled' ? data.experts.find(item => item.id === selectedId) : undefined;
 const close = () => {
  const next = new URLSearchParams(params);
  next.delete('expert');
  router.replace('/chats-socials' + (next.size ? `?${next}` : ''), { scroll: false });
 };
 useEffect(() => {
  const active = nav.current?.querySelector<HTMLElement>('[aria-current]');
  if (active && nav.current && nav.current.scrollWidth > nav.current.clientWidth) {
   nav.current.scrollLeft = active.offsetLeft - (nav.current.clientWidth - active.offsetWidth) / 2;
  }
  const fragment = window.location.hash;
  if (fragment === '#expert-inbox' || fragment.startsWith('#booking-')) document.getElementById(fragment.slice(1))?.scrollIntoView();
 }, [tab]);
 useEffect(() => {
  window.addEventListener('focus', refresh);
  return () => window.removeEventListener('focus', refresh);
 }, [refresh]);

 return <NetworkContext value={{ token, tab, data, refresh, conversations: conversations.state.status === 'ready' ? threads : undefined, refreshInbox: conversations.retry, book }}>
  <header className="socials-header network-header">
   <h1>Network</h1>
   {data.access === 'enabled' && <ApplyLink status={data.expert_application_status}/>}
   {hasExpertListing(data.expert_application_status) && <span className="member-expert">✦ Expert</span>}
   <MyProfile/>
  </header>
  {items.length > 1 && <nav ref={nav} className="network-nav" aria-label="Networking">
   {items.map(item => <Link key={item.id} aria-label={item.label} aria-current={tab === item.id ? 'page' : undefined}
    href={item.id === 'discover' && initial === 'expert' ? '/chats-socials?tab=discover' : networkPath(item.id)}
    scroll={false} onClick={() => setNotice('')}>
    <Icon name={item.icon}/><span className="network-full">{item.label}</span><span className="network-short">{item.compact ?? item.label}</span>
    {!!item.count && <span className="network-count">{item.count}</span>}
   </Link>)}
  </nav>}
  <div className="network-stack">
   {notice && <p className="socials-notice" role="status">{notice}</p>}
   {booking?.hidden && data.access === 'enabled' && <div className="socials-notice" role="status">
    Your last request could not be confirmed. <button type="button" className="btn ghost sm" onClick={() => book(booking.expert)}>Check request with {booking.expert.name}</button>
   </div>}
   {tab === 'discover' && (data.access === 'locked' ? <NetworkUpgrade status={data.expert_application_status} paused={premium}/> : <Discover/>)}
   {(tab === 'connections' || tab === 'saved') && <Contacts saved={tab === 'saved'}/>}
   {tab === 'messages' && <Messages inbox={conversations}/>}
   {tab === 'coffee' && <CoffeeChats report={setReport}/>}
   {tab === 'expert' && <ExpertInbox report={setReport}/>}
   {tab === 'review' && data.operator && <ExpertReviews/>}
  </div>
  {selectedId && (!booking || booking.hidden) && <ProfileDialog expert={selected} close={close}/>}
  {report && <ReportChat booking={report} token={token} close={() => setReport(null)} saved={() => { setReport(null); setNotice('Report sent.'); }}/>}
 </NetworkContext>;
}

function SocialsPage({ owner, token, premium }: { owner: string; token: string; premium: boolean }) {
 const { state, retry } = useSection(loadSocials, token);
 const router = useRouter();
 const selectedId = useSearchParams().get('expert');
 const [booking, setBooking] = useState<BookingSheet | null>(() => {
  const restored = pendingChatRequest(owner);
  if (!restored) return null;
  const expert = { id: restored.payload.expert_id, name: restored.expertName };
  return { expert, hidden: selectedId !== expert.id, restored };
 });
 const [notice, setNotice] = useState('');
 const book = (expert: BookingSheet['expert']) => setBooking(current => ({ ...(current ?? { expert }), hidden: false }));
 const data = state.status === 'ready' ? state.data : undefined;
 const current = data?.experts.find(item => item.id === booking?.expert.id);
 return <div className="page on socials-page">
  {state.status === 'loading' && <PageSkeleton label="Loading network"/>}
  {state.status === 'error' && <div className="card socials-panel"><p role="alert">{state.message}</p><button type="button" className="btn ghost sm" onClick={retry}>Try again</button></div>}
  {data && <Network token={token} premium={premium} data={data} refresh={retry}
   booking={booking} book={book} notice={notice} setNotice={setNotice}/>}
  {booking && <ChatRequest owner={owner} expert={booking.expert} restored={booking.restored} token={token} hidden={booking.hidden || data?.access !== 'enabled'}
   unavailable={data && (!current ? 'missing' : !current.accepting ? 'paused' : undefined)}
   onClose={unconfirmed => setBooking(unconfirmed ? { ...booking, hidden: true } : null)} refresh={retry} onSaved={chat => {
    setBooking(null);
    setNotice(chat.status === 'requested' ? 'Request sent. You’ll see the expert’s decision in Coffee chats.' : chatStatus[chat.status]);
    router.push(coffeePath(chatView(chat, Date.now())));
    retry();
   }}/>}
 </div>;
}

export function ChatsSocials() {
 const { account, token } = useProfile();
 return account && token ? <Suspense fallback={<PageSkeleton label="Loading network"/>}>
  <SocialsPage key={`${account.id}:${token}:${account.account_type}`} owner={account.id} token={token} premium={account.account_type === 'premium'}/>
 </Suspense> : null;
}
