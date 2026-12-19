import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { loadListing, updateListing, type HostListing, type ListingChange } from '@/lib/api/expert-listings';
import { useSection } from '@/lib/api/workspace-summary';
import { ChatDialog, useChatCommand } from './chat-controls';
import { BioField, DiscussionSkills } from './expert-fields';
import { ExpertIdentity, expertPhotoSharing } from './expert-identity';
import { useNetwork } from './network-context';
import '@/styles/expert-application.css';
import '@/styles/expert-listing.css';

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const starts = Array.from({ length: 47 }, (_, offset) => `${String(Math.floor(offset / 2)).padStart(2, '0')}:${offset % 2 ? '30' : '00'}`);
function clock(value: string) {
 const [hour, minute] = value.split(':');
 return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? 'pm' : 'am'}`;
}

type Action = ListingChange['action'];

function ListingDialog({ listing, action, close, saved }: {
 listing: HostListing; action: Action; close: () => void; saved: () => void;
}) {
 const { token } = useNetwork();
 const { expert, weekly, version } = listing;
 const [bio, setBio] = useState(expert.bio);
 const [years, setYears] = useState(String(expert.years_experience ?? ''));
 const [skills, setSkills] = useState(expert.skills.filter(item => !item.id.startsWith('custom.')).map(item => item.id));
 const [custom, setCustom] = useState(expert.skills.filter(item => item.id.startsWith('custom.')).map(item => item.name));
 const [open, setOpen] = useState(expert.accepting);
 const [recurring, setRecurring] = useState(Boolean(weekly));
 const [weekday, setDay] = useState(weekly?.weekday ?? 1);
 const [time, setTime] = useState(weekly?.time ?? '18:00');
 const command = useChatCommand<ListingChange, HostListing>(body => updateListing(token, { ...body, expected_version: version }));
 const profile = action === 'listing';
 return <ChatDialog title={profile ? 'Edit expert profile' : 'Manage availability'} close={close} busy={command.busy}>
  <form className="expert-page network-settings" onSubmit={event => {
   event.preventDefault();
   command.run(profile ? { action: 'listing', bio: bio.trim(), years_experience: Number(years), skill_ids: skills, custom_skills: custom }
    : { action: 'availability', accepting: open, weekly: recurring ? { weekday, time } : null }, saved);
  }}>
   <fieldset className="expert-body" disabled={command.busy}>
    {profile ? <>
     <p className="small">Contact the elo team to change the name, role or organisation on your expert listing.</p>
     <BioField value={bio} change={setBio}/>
     <label>Years of experience<input type="number" min={0} max={100} step={1} required value={years} onChange={event => setYears(event.target.value)}/></label>
     <DiscussionSkills skills={listing.skills} selected={skills} custom={custom} select={(ids, own) => { setSkills(ids); setCustom(own); }}/>
    </> : <>
     <label className="expert-attestation"><input type="checkbox" checked={open} onChange={event => setOpen(event.target.checked)}/>Open to new requests</label>
     <p className="small">Pausing removes you from discovery. You can still reply to existing connections and manage bookings.</p>
     <label className="expert-attestation"><input type="checkbox" checked={recurring} disabled={!open} onChange={event => setRecurring(event.target.checked)}/>Offer a weekly coffee chat</label>
     <p className="small">Offer a 30-minute window each week for the next four weeks. New weeks appear automatically. Times that overlap existing bookings are excluded.</p>
     <label>Day<select disabled={!open || !recurring} value={weekday} onChange={event => setDay(Number(event.target.value))}>
      {days.map((day, index) => <option value={index} key={day}>{day}</option>)}
     </select></label>
     <label>Time in Singapore<select disabled={!open || !recurring} value={time} onChange={event => setTime(event.target.value)}>
      {starts.map(value => <option key={value} value={value}>{clock(value)}</option>)}
     </select></label>
    </>}
    {command.error && <p role="alert" className="socials-error">{command.error}</p>}
    <button type="submit" className="btn pri expert-save" disabled={profile && (!bio.trim() || skills.length + custom.length === 0)}>{profile ? 'Save expert profile' : 'Save availability'}</button>
   </fieldset>
  </form>
 </ChatDialog>;
}

function ListingSummary({ listing }: { listing: HostListing }) {
 const { expert, weekly } = listing;
 return <aside className="network-card network-summary" aria-label="Your expert listing">
  <ExpertIdentity person={expert}>
   <div className="network-hours">
    <Icon name="chat"/><div>
     <span className={expert.accepting ? 'network-plan' : 'socials-state is-requested'}>{expert.accepting ? 'Open to requests' : 'Listing paused'}</span>
     {weekly && expert.accepting && <p>{days[weekly.weekday]}s · {clock(weekly.time)} SGT</p>}
     {expert.accepting && <p>{expert.open_slots ? `${expert.open_slots} upcoming ${expert.open_slots === 1 ? 'time' : 'times'}` : 'No open times'}</p>}
    </div>
   </div>
   <div className="network-photo">
    <p className="small">{expertPhotoSharing}</p>
    <p className="small">With discovery off, members can’t find you as a peer and your peer connections see only your name. Your expert listing stays in place.</p>
    <Link className="text-link" href="/chats-socials/profile">Manage Network photo</Link>
   </div>
  </ExpertIdentity>
 </aside>;
}

export function ExpertListing({ children, reload }: { children: ReactNode; reload: () => void }) {
 const { token, data, refresh, refreshInbox } = useNetwork();
 const { state, retry } = useSection(loadListing, token);
 const [dialog, setDialog] = useState<{ action: Action; listing: HostListing } | null>(null);
 const [notice, setNotice] = useState('');
 const listing = state.status === 'ready' ? state.data : undefined;
 function refreshAll() { refresh(); refreshInbox(); retry(); reload(); }
 return <section aria-labelledby="expert-inbox" className="network-stack">
  {state.status === 'loading' && <CardSkeleton label="Loading your listing"/>}
  {state.status === 'error' && <p className="socials-error" role="alert">{state.message}</p>}
  <div className="network-split network-host-heading">
   <h2 id="expert-inbox">Expert inbox</h2>
   <div className="network-actions">
    <button type="button" className="btn ghost sm" onClick={() => { setNotice(''); refreshAll(); }}><Icon name="refresh"/>Refresh requests</button>
    {listing?.active && <>
     <button type="button" className="btn ghost sm" onClick={() => setDialog({ action: 'listing', listing })}><Icon name="edit"/>Edit expert profile</button>
     <button type="button" className="btn pri sm" onClick={() => setDialog({ action: 'availability', listing })}><Icon name="cal"/>Availability</button>
    </>}
   </div>
  </div>
  {notice && <p className="socials-notice" role="status">{notice}</p>}
  {data.expert_application_status === 'inactive' && <p className="socials-notice">The elo team has paused your listing. You can still manage existing bookings.</p>}
  <div className="network-host">
   <div className="network-stack">{children}</div>
   {listing && <ListingSummary listing={listing}/>}
  </div>
  {data.access === 'locked' && <p className="small">Replying to members is free. Discovery requires Premium.</p>}
  {dialog && <ListingDialog {...dialog} close={() => setDialog(null)} saved={() => {
   setNotice(dialog.action === 'listing' ? 'Expert profile updated.' : 'Availability saved.');
   setDialog(null);
   refreshAll();
  }}/>}
 </section>;
}
