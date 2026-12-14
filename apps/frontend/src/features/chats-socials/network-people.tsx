import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';
import { changeConnection, decideConnection, saveExpert, SocialsError,
 type Connection, type ConnectionChange, type ConnectionDecision, type Expert, type IncomingConnection } from '@/lib/api/socials';
import { errorText } from '@/lib/errors';
import { ChatDialog, useChatCommand } from './chat-controls';
import { messagePath, networkPath, useNetwork } from './network-context';

export function Avatar({ name }: { name: string }) {
 const words = name.trim().split(/\s+/);
 const letters = [words[0], ...(words.length > 1 ? [words.at(-1)!] : [])].map(word => Array.from(word)[0]).join('');
 return <span className="network-avatar" aria-hidden="true">{letters.toUpperCase() || '…'}</span>;
}

export function ExpertName({ expert }: { expert: Pick<Expert, 'name' | 'verified'> }) {
 return <>{expert.name}{expert.verified && <span className="network-verified" title="Work email verified">
  <Icon name="check"/><span className="visually-hidden">Work email verified</span>
 </span>}</>;
}

export function Tags({ expert }: { expert: Pick<Expert, 'skills' | 'discussion_topics'> }) {
 if (expert.discussion_topics) return <p className="socials-topics">{expert.discussion_topics}</p>;
 return expert.skills.length ? <ul className="socials-skills" aria-label="Discussion skills">
  {expert.skills.map(skill => <li key={skill.id}>{skill.name}</li>)}
 </ul> : null;
}

function Bookmark({ expert }: { expert: Expert }) {
 const { token, data, refresh } = useNetwork();
 const saved = data.saved_expert_ids.includes(expert.id);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 async function toggle() {
  setBusy(true);
  setError('');
  try {
   await saveExpert(token, expert.id, !saved);
   refresh();
  } catch (cause) {
   setError(errorText(cause, 'Couldn’t update your saved experts. Please try again.'));
  } finally {
   setBusy(false);
  }
 }
 if (!expert.accepting && !saved) return null;
 return <>
  <button type="button" className="network-bookmark" disabled={busy} onClick={toggle}
   aria-pressed={saved} aria-label={saved ? `Remove ${expert.name} from saved` : `Save ${expert.name}`}>
   <Icon name="bookmark"/>
  </button>
  {error && <span role="alert" className="socials-error">{error}</span>}
 </>;
}

function Connect({ expert, withdraw = false }: { expert: Expert; withdraw?: boolean }) {
 const { token, data, refresh } = useNetwork();
 const connection = data.connections.find(row => row.expert_id === expert.id);
 const { run, error, busy } = useChatCommand<ConnectionChange, Connection>(body => changeConnection(token, expert.id, body));
 if (connection?.status === 'connected') return <span className="network-plan"><Icon name="check"/>Connected</span>;
 if (connection?.status === 'declined') return <span className="small">Request declined</span>;
 const pending = connection?.status === 'pending';
 if (pending && !withdraw) return <Link className="btn ghost" href={networkPath('connections')}>Requested</Link>;
 return <>
  <button type="button" className={pending ? 'btn ghost' : 'btn pri'} disabled={busy}
   onClick={() => run({ action: pending ? 'withdraw' : 'request', expected_version: connection?.version ?? 0 },
    refresh, cause => { if (cause instanceof SocialsError && cause.status === 409) refresh(); })}>
   {pending ? 'Withdraw request' : <><Icon name="connect"/>Connect</>}
  </button>
  {error && <span role="alert" className="socials-error">{error}</span>}
 </>;
}

function ProfileLink({ expert, children }: { expert: Expert; children: ReactNode }) {
 const { tab } = useNetwork();
 return <Link href={networkPath(tab, expert.id)} scroll={false}>{children}</Link>;
}

function MessageLink({ expert }: { expert: Expert }) {
 const { data } = useNetwork();
 if (data.connections.some(item => item.expert_id === expert.id && item.status === 'declined')) return null;
 return <Link className="btn ghost sm" href={messagePath('to', expert.id)}><Icon name="message"/>Message</Link>;
}

function Availability({ expert }: { expert: Expert }) {
 return <span className="socials-availability">{expert.open_slots ? `${expert.open_slots} ${expert.open_slots === 1 ? 'time' : 'times'} available` : 'No upcoming times'}</span>;
}

export function BookButton({ expert }: { expert: Expert }) {
 const { book, data } = useNetwork();
 return <button type="button" className="btn ghost sm" disabled={!expert.open_slots || !data.credits} onClick={() => book(expert)}>
  <Icon name="chat"/>Request a chat
 </button>;
}

export function ExpertRow({ expert, mode }: { expert: Expert; mode: 'browse' | 'coffee' | 'connections' | 'saved' | 'pending' }) {
 const { tab } = useNetwork();
 return <article className="network-row">
  <div className="network-person">
   <Avatar name={expert.name}/>
   <div><h3><ProfileLink expert={expert}><ExpertName expert={expert}/></ProfileLink></h3><p>{expert.role} at {expert.organisation}</p></div>
  </div>
  {mode === 'coffee' ? <Availability expert={expert}/> : <Tags expert={expert}/>}
  <div className="network-actions">
   {mode === 'coffee' ? <BookButton expert={expert}/> : mode === 'pending' ? <Connect expert={expert} withdraw/>
    : mode === 'browse' ? <Link className="btn ghost sm" href={networkPath(tab, expert.id)} scroll={false}>View profile</Link>
    : <MessageLink expert={expert}/>}
   {mode !== 'coffee' && mode !== 'pending' && <Bookmark expert={expert}/>}
  </div>
 </article>;
}

export function ExpertCard({ expert, reason, profile = false }: { expert: Expert; reason?: string; profile?: boolean }) {
 const years = expert.years_experience;
 const { data } = useNetwork();
 return <article className="network-card">
  <div className="network-cover" aria-hidden="true"/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={expert.name}/><Bookmark expert={expert}/></div>
   <div>
    <h3>{profile ? <ExpertName expert={expert}/> : <ProfileLink expert={expert}><ExpertName expert={expert}/></ProfileLink>}</h3>
    <p>{expert.role} at {expert.organisation}</p>
    <p className="small">{years === null ? expert.field : `${years === 0 ? 'Under 1 year' : years === 1 ? '1 year' : years + ' years'} of experience`}</p>
   </div>
   <Tags expert={expert}/>
   {expert.bio && <p className="network-bio">{expert.bio}</p>}
   {reason && <p className="network-reason">{reason}</p>}
   {!expert.accepting && <p className="small">Not taking new requests</p>}
   <div className="network-actions">
    <Connect expert={expert} withdraw={profile}/>
    <MessageLink expert={expert}/>
   </div>
   {profile && <>
    <div className="network-split"><Availability expert={expert}/><BookButton expert={expert}/></div>
    {!data.credits && <p className="small">You need a chat credit to book a 30-minute coffee chat.</p>}
    {expert.linkedin_url && <a className="text-link" href={expert.linkedin_url} target="_blank" rel="noreferrer">View LinkedIn profile ↗</a>}
   </>}
  </div>
 </article>;
}

export function ProfileDialog({ expert, close }: { expert: Expert; close: () => void }) {
 return <ChatDialog title="Expert profile" close={close} busy={false}><ExpertCard expert={expert} profile/></ChatDialog>;
}

export function Contacts({ saved }: { saved: boolean }) {
 const { data, refresh } = useNetwork();
 const relations = new Map(data.connections.map(row => [row.expert_id, row.status]));
 const sent = data.experts.filter(expert => relations.get(expert.id) === 'pending');
 const ids = new Set(data.saved_expert_ids);
 const people = data.experts.filter(expert => saved ? ids.has(expert.id) : relations.get(expert.id) === 'connected');
 return <>
  {!saved && sent.length > 0 && <section>
   <h2>Sent requests</h2>
   <div className="network-rows">{sent.map(expert => <ExpertRow key={expert.id} expert={expert} mode="pending"/>)}</div>
  </section>}
  <section>
   <div className="network-split"><h2>{saved ? 'Saved experts' : 'My connections'}</h2>
    <button type="button" className="btn ghost sm" onClick={refresh}><Icon name="refresh"/>Refresh</button>
   </div>
   {people.length ? <div className="network-rows">{people.map(expert => <ExpertRow key={expert.id} expert={expert} mode={saved ? 'saved' : 'connections'}/>)}</div>
    : <div className="network-empty"><p>{saved ? 'Save experts with the bookmark on their profile.' : 'Experts will appear here when they accept your request.'}</p>
     <Link className="btn ghost sm" href={networkPath('discover')}>Discover experts</Link>
    </div>}
  </section>
 </>;
}

function MemberRequest({ item }: { item: IncomingConnection }) {
 const { token, data, refresh, refreshInbox, introductions } = useNetwork();
 const { run, busy, error } = useChatCommand<ConnectionDecision, IncomingConnection>(body => decideConnection(token, item.id, body));
 function decide(decision: ConnectionDecision['decision']) {
  run({ decision, expected_version: item.version }, () => { refresh(); refreshInbox(); }, cause => { if (cause instanceof SocialsError && cause.status === 409) refresh(); });
 }
 return <article className="network-row">
  <div className="network-person"><Avatar name={item.member_name}/><h3>{item.member_name}</h3></div>
  <div className="network-actions">
   {introductions.has(item.id) && <Link className="btn ghost sm" href={messagePath('thread', item.id)}><Icon name="message"/>Read introduction</Link>}
   {item.status === 'connected' && <Link className="btn ghost sm" href={messagePath('thread', item.id)}><Icon name="message"/>Message</Link>}
   {item.status === 'pending' ? <>
    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => decide('decline')}>Decline request</button>
    <button type="button" className="btn pri sm" disabled={busy || data.expert_application_status === 'inactive'} onClick={() => decide('accept')}>Accept request</button>
   </> : <span className="network-plan"><Icon name="check"/>Connected</span>}
   {error && <span role="alert" className="socials-error">{error}</span>}
  </div>
 </article>;
}

export function MemberRequests() {
 const { data } = useNetwork();
 return <>{(['pending', 'connected'] as const).map(status => {
  const rows = data.incoming.filter(item => item.status === status);
  return rows.length ? <section key={status}>
   <h3>{status === 'pending' ? 'Connection requests' : 'Your connections'}</h3>
   <div className="network-rows">{rows.map(item => <MemberRequest item={item} key={item.id}/>)}</div>
  </section> : null;
 })}</>;
}
