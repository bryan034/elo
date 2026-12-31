import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';
import { useBanner } from '@/components/ui/banner';
import { changeConnection, decideConnection, saveExpert, SocialsError,
 type Connection, type ConnectionChange, type ConnectionDecision, type Expert, type Member, type IncomingConnection } from '@/lib/api/socials';
import { errorText } from '@/lib/errors';
import { ChatDialog, useChatCommand } from './chat-controls';
import { expertActions } from './expert-actions';
import { ExpertReviewLabel } from './expert-review-label';
import { matchReason } from './match-reason';
import { messagePath, networkPath, useNetwork } from './network-context';
import { Avatar, Cover } from './network-art';
import { MemberCard } from './member-profile';

export { Avatar };
export function ExpertName({ expert }: { expert: Pick<Expert, 'name'> }) {
 return <>{expert.name}</>;
}

export function Tags({ expert }: { expert: Pick<Expert, 'skills'> }) {
 return expert.skills.length ? <ul className="socials-skills" aria-label="Discussion skills">
  {expert.skills.map(skill => <li key={skill.id}>{skill.name}</li>)}
 </ul> : null;
}

function Bookmark({ expert }: { expert: Expert | Member }) {
 const { token, data, refresh } = useNetwork();
 const [banner, show] = useBanner();
 const [change, setChange] = useState<{ source: typeof data; saved: boolean } | null>(null);
 const saved = change?.source === data ? change.saved : data.saved_expert_ids.includes(expert.id);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 async function toggle() {
  setBusy(true);
  setError('');
  try {
   setChange({ source: data, saved: !saved });
   await saveExpert(token, expert.id, !saved);
   show(saved ? 'Profile removed from saved' : 'Profile saved');
   refresh();
  } catch (cause) {
   setChange(null);
   setError(errorText(cause, 'Couldn’t update your saved profiles. Please try again.'));
  } finally {
   setBusy(false);
  }
 }
 if ('accepting' in expert && !expert.accepting && !saved) return null;
 return <>
  {banner}
  <button type="button" aria-busy={busy} className="network-bookmark" disabled={busy} onClick={toggle}
   aria-pressed={saved} data-analytics={saved ? 'Remove saved expert' : 'Save expert'} aria-label={saved ? `Remove ${expert.name} from saved` : `Save ${expert.name}`}>
   <Icon name="bookmark"/>
  </button>
  {error && <span role="alert" className="socials-error">{error}</span>}
 </>;
}

function Connect({ expert, connection, withdraw = false }: { expert: Expert | Member; connection?: Connection; withdraw?: boolean }) {
 const { token, refresh } = useNetwork();
 const { run, error, busy } = useChatCommand<ConnectionChange, Connection>(body => changeConnection(token, expert.id, body));
 if (connection?.status === 'connected') {
  return <Link href={messagePath('thread', connection.id)} className="btn ghost sm">Message</Link>;
 }
 if (connection?.status === 'declined') return <span className="small">Request declined</span>;
 const pending = connection?.status === 'pending';
 if (pending && !withdraw) return <Link className="btn ghost" href={networkPath('connections')}>Requested</Link>;
 return <>
  <button type="button" className={pending || 'accepting' in expert ? 'btn ghost' : 'btn pri'} disabled={busy}
   onClick={() => run({ action: pending ? 'withdraw' : 'request', expected_version: connection?.version ?? 0 },
    refresh, cause => { if (cause instanceof SocialsError && cause.status === 409) refresh(); })}>
   {pending ? 'Withdraw request' : <><Icon name="connect"/>Connect</>}
  </button>
  {error && <span role="alert" className="socials-error">{error}</span>}
 </>;
}

function ProfileLink({ expert, children, className }: { expert: Expert; children: ReactNode; className?: string }) {
 const { tab } = useNetwork();
 return <Link href={networkPath(tab, expert.id)} className={className} scroll={false} data-analytics="Open expert profile">{children}</Link>;
}

function MatchReason({ expert }: { expert: Expert }) {
 const { data } = useNetwork();
 const match = data.recommendations.find(item => item.expert_id === expert.id);
 const reason = match && matchReason(expert, match);
 return reason ? <p className="network-reason">{reason}</p> : null;
}

type RowMode = 'browse' | 'coffee' | 'connections' | 'saved' | 'pending';

function ExpertOptions({ expert, mode }: { expert: Expert; mode: RowMode | 'card' | 'profile' }) {
 const { data, conversations, book } = useNetwork();
 const { availability, bookable, contact, relationship, withdraw, connect, connection } = expertActions(expert, data, conversations);
 const profile = mode === 'profile';
 const row = !profile && mode !== 'card';
 const contactLink = contact && <Link className={bookable ? 'btn ghost sm' : 'btn pri sm'} href={contact.href}>
  <Icon name="message"/>{contact.label}
 </Link>;

 return <div className="network-options">
  <span className="socials-availability">{availability}</span>
  <div className="network-actions">
   {bookable ? <button type="button" className="btn pri sm" onClick={() => book(expert)}><Icon name="chat"/>Request a chat</button> : contactLink}
   {(mode === 'browse' || mode === 'card' || mode === 'saved') && <ProfileLink expert={expert} className="text-link">View profile</ProfileLink>}
   {row && mode !== 'coffee' && mode !== 'pending' && <Bookmark expert={expert}/>}
  </div>
  {(relationship || bookable) && <span className="small">{relationship || 'No connection required'}</span>}
  {(profile || mode === 'connections' || mode === 'pending') && <div className="network-actions">
   {bookable && contactLink}
   {((profile && connect) || withdraw) && <Connect expert={expert} connection={connection} withdraw/>}
  </div>}
 </div>;
}

export function ExpertRow({ expert, mode }: { expert: Expert; mode: RowMode }) {
 return <article className="network-row">
  <div className="network-person">
   <Avatar name={expert.name} photo={expert.photo}/>
   <div>
    <h3><ProfileLink expert={expert}><ExpertName expert={expert}/></ProfileLink></h3>
    <p>{expert.role} at {expert.organisation}</p>
    <MatchReason expert={expert}/>
   </div>
  </div>
  <div className="member-tags">
   <span className="member-expert">✦ Expert</span>
   <ExpertReviewLabel verified={expert.verified} compact/>
   <Tags expert={expert}/>
  </div>
  <ExpertOptions expert={expert} mode={mode}/>
 </article>;
}

export function ExpertCard({ expert, profile = false }: { expert: Expert; profile?: boolean }) {
 const years = expert.years_experience;
 const experience = years === null ? '' : `${years === 0 ? 'Under 1 year' : years === 1 ? '1 year' : years + ' years'} of experience`;
 return <article className="network-card">
  <Cover/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={expert.name} photo={expert.photo}/><div className="member-tags">
    <span className="member-expert">✦ Expert</span>
    <Bookmark expert={expert}/>
   </div></div>
   <div>
    <h3>{profile ? <ExpertName expert={expert}/> : <ProfileLink expert={expert}><ExpertName expert={expert}/></ProfileLink>}</h3>
    <p>{expert.role} at {expert.organisation}</p>
    {profile && <p className="small">{[expert.field, experience].filter(Boolean).join(' · ')}</p>}
    <ExpertReviewLabel verified={expert.verified} compact={!profile}/>
   </div>
   <MatchReason expert={expert}/>
   <Tags expert={expert}/>
   {expert.bio && <p className="network-bio">{expert.bio}</p>}
   <ExpertOptions expert={expert} mode={profile ? 'profile' : 'card'}/>
   {profile && expert.linkedin_url && <a className="text-link" href={expert.linkedin_url} target="_blank" rel="noreferrer">View LinkedIn profile ↗</a>}
  </div>
 </article>;
}

export function ProfileDialog({ expert, close }: { expert?: Expert; close: () => void }) {
 const { data } = useNetwork();
 return <ChatDialog title="Expert profile" close={close} busy={false}>
  {expert ? <ExpertCard expert={expert} profile/> : <div className="socials-form" role="status">
   {data.access === 'locked' ? 'Directory access is locked.' : 'This expert listing is no longer available.'}
  </div>}
 </ChatDialog>;
}

export function MemberRow({ member, withdraw = false }: { member: Member; withdraw?: boolean }) {
 const { data } = useNetwork();
 const [open, setOpen] = useState(false);
 const match = member.experiences[0];
 const actions = <>
  <Connect expert={member} connection={data.connections.find(row => row.expert_id === member.id)} withdraw={withdraw}/>
  <Bookmark expert={member}/>
 </>;
 return <article className="network-row">
  <div className="network-person">
   <Avatar name={member.name} photo={member.photo}/>
   <div>
    <h3><button type="button" className="member-name" onClick={() => setOpen(true)}>{member.name}</button></h3>
    <p>{member.headline}</p>
    {match && <p className="member-match">{[match.role, match.company].filter(Boolean).join(' at ')}{match.dates && ` · ${match.dates}`}</p>}
   </div>
  </div>
  <div className="network-actions">{actions}</div>
  {open && <ChatDialog title="Member profile" busy={false} close={() => setOpen(false)}>
   <MemberCard member={member}/>
   <div className="network-actions member-controls">{actions}</div>
  </ChatDialog>}
 </article>;
}

export function Contacts({ saved }: { saved: boolean }) {
 const { data, refresh } = useNetwork();
 if (!saved && data.access === 'locked') return <MemberRequests peers/>;
 const relations = new Map(data.connections.map(row => [row.expert_id, row.status]));
 const sent = data.experts.filter(expert => relations.get(expert.id) === 'pending');
 const pending = data.connected_members.filter(member => relations.get(member.id) === 'pending');
 const members = saved ? data.saved_members : data.connected_members.filter(member => relations.get(member.id) === 'connected');
 const ids = new Set(data.saved_expert_ids);
 const people = data.experts.filter(expert => saved ? ids.has(expert.id) : relations.get(expert.id) === 'connected');
 return <>
  {!saved && <MemberRequests peers/>}
  {!saved && (sent.length > 0 || pending.length > 0) && <section>
   <h2>Sent requests</h2>
   <div className="network-rows">{pending.map(member => <MemberRow member={member} withdraw key={member.id}/>)}{sent.map(expert => <ExpertRow key={expert.id} expert={expert} mode="pending"/>)}</div>
  </section>}
  <section>
   <div className="network-split"><h2>{saved ? 'Saved profiles' : 'My connections'}</h2>
    <button type="button" className="btn ghost sm" onClick={refresh}><Icon name="refresh"/>Refresh</button>
   </div>
   {people.length || members.length ? <div className="network-rows">{members.map(member => <MemberRow member={member} key={member.id}/>)}{people.map(expert => <ExpertRow key={expert.id} expert={expert} mode={saved ? 'saved' : 'connections'}/>)}</div>
    : !saved && data.incoming.some(item => item.expert_id.startsWith('member_')) ? null
    : <div className="network-empty"><p>{saved ? 'Save people with the bookmark on their profile.' : 'People will appear here when they accept your request.'}</p>
     <Link className="btn ghost sm" href={networkPath('discover')}>Discover experts</Link>
    </div>}
  </section>
 </>;
}

function MemberRequest({ item }: { item: IncomingConnection }) {
 const { token, data, refresh, refreshInbox, conversations } = useNetwork();
 const { run, busy, error } = useChatCommand<ConnectionDecision, IncomingConnection>(body => decideConnection(token, item.id, body));
 function decide(decision: ConnectionDecision['decision']) {
  run({ decision, expected_version: item.version }, () => { refresh(); refreshInbox(); }, cause => { if (cause instanceof SocialsError && cause.status === 409) refresh(); });
 }
 return <article className="network-row">
  <div className="network-person"><Avatar name={item.member_name}/><h3>{item.member_name}</h3></div>
  <div className="network-actions">
   {conversations?.some(thread => thread.as_expert && thread.id === item.id && thread.status === 'pending') &&
    <Link className="btn ghost sm" href={messagePath('thread', item.id)}><Icon name="message"/>Read introduction</Link>}
   {item.status === 'connected' && <Link className="btn ghost sm" href={messagePath('thread', item.id)}><Icon name="message"/>Message</Link>}
   {item.status === 'pending' ? <>
    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => decide('decline')}>Decline request</button>
    <button type="button" className="btn pri sm" disabled={busy || (!item.expert_id.startsWith('member_') && data.expert_application_status === 'inactive')} onClick={() => decide('accept')}>Accept request</button>
   </> : <span className="network-plan"><Icon name="check"/>Connected</span>}
   {error && <span role="alert" className="socials-error">{error}</span>}
  </div>
 </article>;
}

export function MemberRequests({ peers = false }: { peers?: boolean }) {
 const { data } = useNetwork();
 return <>{(['pending', 'connected'] as const).map(status => {
  const rows = data.incoming.filter(item => item.status === status && item.expert_id.startsWith('member_') === peers);
  return rows.length ? <section key={status}>
   <h3>{status === 'pending' ? 'Connection requests' : 'Your connections'}</h3>
   <div className="network-rows">{rows.map(item => <MemberRequest item={item} key={item.id}/>)}</div>
  </section> : null;
 })}</>;
}
