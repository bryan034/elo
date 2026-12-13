"use client";

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton, PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { loadExpertInbox, loadSocials, type ChatBooking, type Expert, type SocialsWorkspace } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { BookingDetails, ExpertBooking, ReportChat } from './chat-booking';
import { chatStatus } from './chat-controls';
import { ChatRequest } from './chat-request';
import { Discover } from './discover';
import { Messages } from './messages';
import { useConversations } from './use-messages';
import { ApplyLink } from './expert-entry';
import { NetworkContext, networkPath, useNetwork, type NetworkTab } from './network-context';
import { Contacts, ExpertRow, MemberRequests, ProfileDialog } from './network-people';
import { NetworkUpgrade } from './network-upgrade';
import '@/styles/chats-socials.css';
import '@/styles/network-directory.css';

function ExpertInbox({ report }: { report: (booking: ChatBooking) => void }) {
 const { token, data, refresh, refreshInbox } = useNetwork();
 const inbox = useSection(loadExpertInbox, token);
 useEffect(refreshInbox, [refreshInbox]);
 return <section aria-labelledby="expert-inbox" className="network-stack">
  <div className="network-split">
   <h2 id="expert-inbox">Expert inbox</h2>
   <button type="button" className="btn ghost sm" onClick={() => { refresh(); refreshInbox(); inbox.retry(); }}><Icon name="refresh"/>Refresh requests</button>
  </div>
  {data.expert_application_status === 'approved' && <p className="socials-notice">Your application is approved. Members can request a chat once the elo team publishes your available times.</p>}
  {data.expert_application_status === 'inactive' && <p className="socials-notice">Your listing is paused. You can still manage existing bookings.</p>}
  <MemberRequests/>
  <section><h3>Coffee chat requests</h3>
   {inbox.state.status === 'loading' && <CardSkeleton label="Loading requests"/>}
   {inbox.state.status === 'error' && <p role="alert" className="socials-error">{inbox.state.message}</p>}
   {inbox.state.status === 'ready' && (inbox.state.data.length ? <div className="socials-list">
    {inbox.state.data.map(booking => <ExpertBooking key={`${booking.id}:${booking.version}`} booking={booking} token={token} saved={inbox.retry} report={() => report(booking)}/>)}
   </div> : <p className="network-empty">Your coffee chat requests will appear here.</p>)}
  </section>
 </section>;
}

function CoffeeChats({ report }: { report: (booking: ChatBooking) => void }) {
 const { token, data, refresh } = useNetwork();
 const available = data.experts.filter(item => item.open_slots);
 return <>
  <section aria-labelledby="socials-bookings">
   <div className="network-split">
    <h2 id="socials-bookings">Your coffee chats</h2>
    <div className="network-actions">
     <span className="network-plan"><Icon name="chat"/>{data.credits} chat {data.credits === 1 ? 'credit' : 'credits'}</span>
     <button type="button" className="btn ghost sm" onClick={refresh}>Refresh chats</button>
    </div>
   </div>
   {data.bookings.length ? <div className="socials-list">{data.bookings.map(booking =>
    <BookingDetails key={booking.id} booking={booking} token={token} refresh={refresh} report={() => report(booking)}/>)}</div>
    : <p className="network-empty">Your chat requests will appear here.</p>}
  </section>
  {data.access === 'enabled' && <section>
   <h2>Available for a coffee chat</h2>
   <p className="small">{!data.credits && 'You have no chat credits available. '}A 30-minute chat costs one credit. All times are in Singapore time.</p>
   {available.length ? <div className="network-rows">{available.map(item => <ExpertRow key={item.id} expert={item} mode="coffee"/>)}</div>
    : <p className="network-empty">No upcoming times. Check back later.</p>}
  </section>}
 </>;
}

function tabs(data: SocialsWorkspace, unread: number) {
 const member = data.access === 'enabled';
 const items: { id: NetworkTab; label: string; icon: string; compact?: string; count?: number }[] = [
  { id: 'discover', label: 'Discover', icon: 'compass' },
 ];
 if (member) items.push({ id: 'connections', label: 'My connections', compact: 'People', icon: 'people' });
 if (member || data.expert_inbox) items.push({ id: 'messages', label: 'Messages', icon: 'message', count: unread });
 if (member || data.bookings.length) items.push({ id: 'coffee', label: 'Coffee chats', compact: 'Coffee', icon: 'chat' });
 if (member) items.push({ id: 'saved', label: 'Saved', icon: 'bookmark' });
 if (data.expert_inbox) items.push({ id: 'expert', label: 'Expert inbox', compact: 'Inbox', icon: 'brief',
  count: data.incoming.filter(item => item.status === 'pending').length });
 return items;
}

function Network({ token, premium, data, refresh }: { token: string; premium: boolean; data: SocialsWorkspace; refresh: () => void }) {
 const params = useSearchParams();
 const router = useRouter();
 const [booking, setBooking] = useState<Expert | null>(null);
 const [report, setReport] = useState<ChatBooking | null>(null);
 const [notice, setNotice] = useState('');
 const conversations = useConversations(data.access === 'enabled' || data.expert_inbox ? token : undefined, params.get('tab') === 'messages');
 const threads = conversations.state.status === 'ready' ? conversations.state.data : [];
 const unread = threads.filter(item => item.unread).length;
 const introductions = new Set(threads.filter(item => item.as_expert && item.status === 'pending').map(item => item.id));
 const items = tabs(data, unread);
 const initial = data.access === 'locked' && data.expert_inbox ? 'expert' : 'discover';
 const requested = params.get('tab') ?? initial;
 const tab = items.find(item => item.id === requested)?.id ?? 'discover';
 const selected = data.experts.find(item => item.id === params.get('expert'));
 const close = () => {
  const next = new URLSearchParams(params);
  next.delete('expert');
  router.replace('/chats-socials' + (next.size ? `?${next}` : ''), { scroll: false });
 };
 useEffect(() => {
  const fragment = window.location.hash;
  if (fragment === '#expert-inbox' || fragment.startsWith('#booking-')) document.getElementById(fragment.slice(1))?.scrollIntoView();
 }, [tab]);
 useEffect(() => {
  window.addEventListener('focus', refresh);
  return () => window.removeEventListener('focus', refresh);
 }, [refresh]);

 return <NetworkContext value={{ token, tab, data, refresh, introductions, refreshInbox: conversations.retry, book: setBooking }}>
  <header className="socials-header network-header">
   <h1>Network with an Expert</h1>
   {data.access === 'enabled' && <ApplyLink status={data.expert_application_status}/>}
   {data.expert_application_status === 'approved' && <span className="network-plan"><Icon name="check"/>Verified expert</span>}
  </header>
  {items.length > 1 && <nav className="network-nav" aria-label="Networking">
   {items.map(item => <Link key={item.id} className={item.id === 'saved' ? 'network-saved-tab' : undefined} aria-label={item.label} aria-current={tab === item.id ? 'page' : undefined}
    href={item.id === 'discover' && initial === 'expert' ? '/chats-socials?tab=discover' : networkPath(item.id)}
    scroll={false} onClick={() => setNotice('')}>
    <Icon name={item.icon}/><span className="network-full">{item.label}</span><span className="network-short">{item.compact ?? item.label}</span>
    {!!item.count && <span className="network-count">{item.count}</span>}
   </Link>)}
  </nav>}
  <div className="network-stack">
   {notice && <p className="socials-notice" role="status">{notice}</p>}
   {tab === 'discover' && (data.access === 'locked' ? <NetworkUpgrade status={data.expert_application_status} paused={premium}/> : <Discover/>)}
   {(tab === 'connections' || tab === 'saved') && <Contacts saved={tab === 'saved'}/>}
   {tab === 'messages' && <Messages inbox={conversations}/>}
   {tab === 'coffee' && <CoffeeChats report={setReport}/>}
   {tab === 'expert' && <ExpertInbox report={setReport}/>}
  </div>
  {selected && !booking && <ProfileDialog expert={selected} close={close}/>}
  {booking && data.access === 'enabled' && <ChatRequest expert={booking} token={token} credits={data.credits} onClose={() => setBooking(null)} onSaved={chat => {
   setBooking(null);
   setNotice(chat.status === 'requested' ? 'Request sent. You’ll see the expert’s decision in Coffee chats.' : chatStatus[chat.status]);
   router.push(networkPath('coffee'));
   refresh();
  }}/>}
  {report && <ReportChat booking={report} token={token} close={() => setReport(null)} saved={() => { setReport(null); setNotice('Report sent.'); }}/>}
 </NetworkContext>;
}

function SocialsPage({ token, premium }: { token: string; premium: boolean }) {
 const { state, retry } = useSection(loadSocials, token);
 return <div className="page on socials-page">
  {state.status === 'loading' && <PageSkeleton label="Loading expert network"/>}
  {state.status === 'error' && <div className="card socials-panel"><p role="alert">{state.message}</p><button type="button" className="btn ghost sm" onClick={retry}>Try again</button></div>}
  {state.status === 'ready' && <Network token={token} premium={premium} data={state.data} refresh={retry}/>}
 </div>;
}

export function ChatsSocials() {
 const { account, token } = useProfile();
 return account && token ? <Suspense fallback={<PageSkeleton label="Loading expert network"/>}>
  <SocialsPage key={`${account.id}:${token}:${account.account_type}`} token={token} premium={account.account_type === 'premium'}/>
 </Suspense> : null;
}
