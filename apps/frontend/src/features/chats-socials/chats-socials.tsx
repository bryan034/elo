"use client";

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton, PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { loadExpertInbox, loadSocials, type ChatBooking, type Expert } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { BookingDetails, ExpertBooking, ReportChat } from './chat-booking';
import { chatStatus } from './chat-controls';
import { NetworkUpgrade } from './network-upgrade';
import { ExpertInvitation } from './expert-entry';
import { ExpertIdentity } from './expert-identity';
import { ChatRequest } from './chat-request';
import '@/styles/chats-socials.css';

function ExpertCard({ expert, credits, onRequest }: { expert: Expert; credits: number; onRequest: () => void }) {
 return <article className="card socials-expert">
  <ExpertIdentity person={expert} verified={expert.verified}/>
  <p className="socials-availability">{expert.open_slots ? `${expert.open_slots} ${expert.open_slots === 1 ? 'time' : 'times'} available` : 'No upcoming times'}</p>
  <div className="socials-actions">
   <button type="button" className="btn pri sm" disabled={expert.open_slots === 0 || credits === 0} onClick={onRequest}>Request a chat</button>
   {expert.linkedin_url && <a className="btn ghost sm" href={expert.linkedin_url} target="_blank" rel="noreferrer">LinkedIn</a>}
  </div>
 </article>;
}

function ExpertInbox({ token, report, approved, inactive }: { token: string; approved: boolean; inactive: boolean; report: (booking: ChatBooking) => void }) {
 const inbox = useSection(loadExpertInbox, token);
 return <section aria-labelledby="expert-inbox">
  <div className="socials-section-head"><h2 id="expert-inbox">Expert inbox</h2><button type="button" className="btn ghost sm" onClick={inbox.retry}>Refresh requests</button></div>
  {approved && <p className="socials-notice">Your application is approved. Members can request a chat once the elo team publishes your available times.</p>}
  {inactive && <p className="socials-notice">Your listing is paused. You can still manage existing bookings.</p>}
  {inbox.state.status === 'loading' && <CardSkeleton label="Loading requests"/>}
  {inbox.state.status === 'error' && <p role="alert" className="socials-error">{inbox.state.message}</p>}
  {inbox.state.status === 'ready' && (inbox.state.data.length ? <div className="socials-list">
   {inbox.state.data.map(booking => <ExpertBooking key={`${booking.id}:${booking.version}`} booking={booking} token={token} saved={inbox.retry} report={() => report(booking)}/>)}
  </div> : <p className="small">Your chat requests will appear here.</p>)}
 </section>;
}

function SocialsPage({ token, premium }: { token: string; premium: boolean }) {
 const workspace = useSection(loadSocials, token);
 const [field, setField] = useState('');
 const [skill, setSkill] = useState('');
 const [expert, setExpert] = useState<Expert | null>(null);
 const [report, setReport] = useState<ChatBooking | null>(null);
 const [notice, setNotice] = useState('');
 const data = workspace.state.status === 'ready' ? workspace.state.data : null;
 const recommendation = data?.recommendation;
 const filtering = Boolean(skill || field);
 const recommended = filtering ? undefined : data?.experts.find(item => item.id === recommendation?.expert_id);
 const fields = Array.from(new Set(data?.experts.map(item => item.field))).sort();
 const skills = Array.from(new Map(data?.experts.flatMap(item => item.skills.map(skill => [skill.id, skill.name] as const)))).sort((a, b) => a[1].localeCompare(b[1]));
 const filtered = data?.experts.filter(item => item.id !== recommended?.id && (!field || item.field === field)
  && (!skill || item.skills.some(topic => topic.id === skill))) ?? [];
 const matched = recommendation?.matched_skills.map(item => item.name) ?? [];

 useEffect(() => {
  const fragment = window.location.hash;
  if (data && (fragment === '#expert-inbox' || fragment.startsWith('#booking-'))) document.getElementById(fragment.slice(1))?.scrollIntoView();
 }, [data]);

 return <div className="page on socials-page">
  <header className="socials-header">
   <div><h1>Network with an Expert</h1></div>
   {data?.access === 'enabled' && <div className="socials-credits"><Icon name="chat"/><div><strong>{data.credits}</strong><span>{data.credits === 1 ? 'Chat credit' : 'Chat credits'}</span></div></div>}
  </header>
  <div className="socials-list">
   {notice && <p className="socials-notice" role="status">{notice}</p>}
   {workspace.state.status === 'loading' && <PageSkeleton label="Loading expert network"/>}
   {workspace.state.status === 'error' && <div className="card socials-panel"><p role="alert">{workspace.state.message}</p><button type="button" className="btn ghost sm" onClick={workspace.retry}>Try again</button></div>}
   {data?.access === 'locked' && <NetworkUpgrade status={data.expert_application_status} paused={premium}/>}
   {data?.access === 'enabled' && <>
    {data.credits === 0 && <p className="socials-notice">You have no chat credits available.</p>}
    {recommended && recommendation && <section className="socials-recommended" aria-labelledby="socials-recommended">
     <div><h2 id="socials-recommended">Recommended for you</h2><p>Based on your {recommendation.role} career goal.</p>
      {!!matched.length && <p className="socials-reason">{recommended.name.split(' ')[0]} can discuss {new Intl.ListFormat('en-SG').format(matched)}.</p>}</div>
     <ExpertCard expert={recommended} credits={data.credits} onRequest={() => setExpert(recommended)}/>
    </section>}
    {(!recommended || filtered.length > 0 || fields.length > 1 || skills.length > 0) && <section aria-labelledby="socials-browse">
     <div className="socials-section-head"><h2 id="socials-browse">Browse experts</h2>
      <div className="socials-filters">
       {fields.length > 1 && <label>Field<select value={field} onChange={event => setField(event.target.value)}><option value="">All fields</option>{fields.map(item => <option key={item}>{item}</option>)}</select></label>}
       {skills.length > 0 && <label>Skill<select value={skill} onChange={event => setSkill(event.target.value)}><option value="">All skills</option>{skills.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
       {filtering && <button type="button" className="text-link" onClick={() => { setField(''); setSkill(''); }}>Clear filters</button>}
      </div>
     </div>
     {filtered.length > 0 ? <div className="socials-grid">{filtered.map(item => <ExpertCard key={item.id} expert={item} credits={data.credits} onRequest={() => setExpert(item)}/>)}</div>
      : <p className="small">{filtering ? 'No experts match those filters.' : recommended ? 'Your recommended expert is the only listing for now.' : 'No experts are listed here yet.'}</p>}
    </section>}
   </>}
   {data && (data.access === 'enabled' || data.bookings.length > 0) && <section aria-labelledby="socials-bookings">
    <div className="socials-section-head"><h2 id="socials-bookings">Your chats</h2><button type="button" className="btn ghost sm" onClick={workspace.retry}>Refresh chats</button></div>
    {data.bookings.length ? <div className="socials-list">{data.bookings.map(booking => <BookingDetails key={booking.id} booking={booking} token={token} refresh={workspace.retry} report={() => setReport(booking)}/>)}</div>
     : <p className="small">Your chat requests will appear here.</p>}
   </section>}
   {data?.expert_inbox && <ExpertInbox token={token} approved={data.expert_application_status === 'approved'} inactive={data.expert_application_status === 'inactive'} report={setReport}/>}
   {data?.access === 'enabled' && <ExpertInvitation status={data.expert_application_status}/>}
  </div>
  {expert && data && <ChatRequest expert={expert} token={token} credits={data.credits} onClose={() => setExpert(null)} onSaved={booking => {
   setExpert(null);
   setNotice(booking.status === 'requested' ? 'Request sent. You’ll see the expert’s decision in Your chats.' : chatStatus[booking.status]);
   workspace.retry();
  }}/>}
  {report && <ReportChat booking={report} token={token} close={() => setReport(null)} saved={() => { setReport(null); setNotice('Report sent.'); }}/>}
 </div>;
}

export function ChatsSocials() {
 const { account, token } = useProfile();
 return account && token ? <SocialsPage key={`${account.id}:${token}:${account.account_type}`} token={token} premium={account.account_type === 'premium'}/> : null;
}
