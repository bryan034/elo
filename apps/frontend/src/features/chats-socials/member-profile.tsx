import { useState } from 'react';
import { loadMemberProfile, saveMemberProfile, SocialsError, type Member, type MemberProfile, type WorkExperience } from '@/lib/api/socials';
import { loadNetworkExperience } from '@/lib/api/network-experience';
import { useSection } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';
import { ChatDialog } from './chat-controls';
import { useNetwork } from './network-context';
import { Avatar, Cover } from './network-art';
import { ProfilePhoto } from './profile-photo';
import '@/styles/member-profile.css';

export function MemberCard({ member }: { member: Member }) {
 return <article className="network-card">
  <Cover/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={member.name} photo={member.photo}/></div>
   <div><h3>{member.name}</h3><p>{member.headline}</p></div>
   {member.experiences.map((work, i) => <div className="member-position" key={i}>
    <strong>{[work.role, work.company].filter(Boolean).join(' at ')}</strong>
    <p className="small">{work.dates}</p><p>{work.description}</p>
   </div>)}
  </div>
 </article>;
}

type Edit = { index: number; work: WorkExperience };
const blank = { role: '', company: '', dates: '', description: '' };

function ExperienceForm({ edit, save, cancel }: { edit: Edit; save: (entry: WorkExperience) => void; cancel: () => void }) {
 const [work, setWork] = useState(edit.work);
 return <form className="socials-form" onSubmit={event => {
  event.preventDefault();
  save({ role: work.role.trim(), company: work.company.trim(), dates: work.dates.trim(), description: work.description.trim() });
 }}>
  {(['role','company','dates'] as const).map(key => <label key={key}>
   {{ role: 'Job title', company: 'Company', dates: 'Dates' }[key]}
   <input value={work[key]} maxLength={key === 'dates' ? 80 : 120} onChange={e => setWork({ ...work, [key]: e.target.value })}/>
  </label>)}
  <label>Description<textarea maxLength={1000} rows={4} value={work.description} onChange={e => setWork({ ...work, description: e.target.value })}/></label>
  <p className="small">Keep contact details private. Changes here only affect Network.</p>
  <div className="network-actions">
   <button type="button" className="btn ghost" onClick={cancel}>Cancel</button>
   <button type="submit" className="btn pri" disabled={!work.role.trim() && !work.company.trim()}>Use experience</button>
  </div>
 </form>;
}

function Editor({ initial, close, reload }: { initial: MemberProfile; close: () => void; reload: () => void }) {
 const { token, refresh } = useNetwork();
 const [profile, setProfile] = useState(initial);
 const [edit, setEdit] = useState<Edit>();
 const [mode, setMode] = useState<'photo' | 'preview' | 'profile'>('profile');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [adult, setAdult] = useState(initial.discoverable);
 const [stale, setStale] = useState(false);
 const cv = useSection(loadNetworkExperience, token);
 const rows = profile.experiences;
 const suggestions = cv.state.status === 'ready' ? cv.state.data.experiences.filter(work =>
  !rows.some(row => row.role === work.role && row.company === work.company && row.dates === work.dates)) : [];
 const full = rows.length >= 20;
 async function save() {
  setBusy(true);
  setError('');
  try {
   await saveMemberProfile(token, profile, profile.discoverable && adult);
   refresh();
   close();
  } catch (cause) {
   const conflict = cause instanceof SocialsError && cause.status === 409;
   setStale(conflict);
   setError(conflict ? 'Your profile changed elsewhere. Review your edits here before reloading the saved version.' : errorText(cause, 'Could not save your profile. Try again.'));
   setBusy(false);
  }
 }
 if (edit) return <ChatDialog title="Edit experience" busy={false} close={() => setEdit(undefined)}>
  <ExperienceForm edit={edit} cancel={() => setEdit(undefined)} save={work => {
   const experiences = [...rows];
   experiences[edit.index] = work;
   setProfile({ ...profile, experiences });
   setEdit(undefined);
  }}/>
 </ChatDialog>;
 if (mode !== 'profile') return <ChatDialog title={mode === 'photo' ? 'Profile photo' : 'Profile preview'} busy={false} close={() => setMode('profile')}>
  {mode === 'photo' ? <ProfilePhoto cancel={() => setMode('profile')} change={photo => {
   setProfile({ ...profile, photo });
   setMode('profile');
  }}/> : <MemberCard member={profile}/>}
 </ChatDialog>;
 return <ChatDialog title="My profile" busy={busy} close={close}>
  <fieldset className="socials-form member-editor" disabled={busy}>
   <div className="network-person">
    <Avatar name={profile.name} photo={profile.photo}/>
    <div><h3>{profile.name}</h3><div className="network-actions">
     <button className="text-link" onClick={() => setMode('photo')}>{profile.photo ? 'Change photo' : 'Add photo'}</button>
     {profile.photo && <button className="text-link" onClick={() => setProfile({ ...profile, photo: null })}>Remove photo</button>}
    </div></div>
   </div>
   <label>Headline<input maxLength={220} placeholder="Your current role or field" value={profile.headline} onChange={e => setProfile({ ...profile, headline: e.target.value })}/></label>
   <div className="network-split"><h3>Experience</h3>
    <button className="btn ghost sm" disabled={full} onClick={() => setEdit({ index: rows.length, work: blank })}>Add experience</button>
   </div>
   {rows.map((work, i) => <div className="network-split member-position" key={i}>
    <div><strong>{[work.role, work.company].filter(Boolean).join(' at ')}</strong><p className="small">{work.dates}</p></div>
    <div className="network-actions">
     <button className="text-link" onClick={() => setEdit({ index: i, work })}>Edit</button>
     <button className="text-link" onClick={() => setProfile({ ...profile, experiences: rows.filter((_, n) => n !== i) })}>Remove</button>
    </div>
   </div>)}
   {full && <p className="small">You can list up to 20 roles.</p>}
   {cv.state.status === 'loading' && <p role="status">Checking your selected CV…</p>}
   {cv.state.status === 'error' && <button className="text-link" onClick={cv.retry}>Retry CV suggestions</button>}
   {!!suggestions.length && <div className="member-suggestions"><h4>From your selected CV</h4>
    <p className="small">Review each role before adding it. Your original file stays private.</p>
    {suggestions.map((work, i) => <div className="network-split" key={i}>
     <span>{[work.role, work.company, work.dates].filter(Boolean).join(' · ')}</span>
     <button className="btn ghost sm" disabled={full} onClick={() => setEdit({ index: rows.length, work })}>Review</button>
    </div>)}
   </div>}
   <label className="member-visibility"><input type="checkbox" checked={profile.discoverable} onChange={e => setProfile({ ...profile, discoverable: e.target.checked })}/> Show my profile in Discover</label>
   <p className="small">Eligible members can see your name, photo, headline and listed experience and send connection requests. Your saved Network entries stay here if you delete the CV.</p>
   {profile.discoverable && <label className="member-visibility">
    <input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)}/> I confirm I am 18 or older
   </label>}
   {error && <p role="alert" className="socials-error">{error}</p>}
   {stale && <button className="btn ghost" onClick={reload}>Discard edits and reload</button>}
   <div className="network-split">
    <button className="btn ghost" onClick={() => setMode('preview')}>Preview card</button>
    <button className="btn pri" disabled={stale || (profile.discoverable && !adult)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save profile'}</button>
   </div>
  </fieldset>
 </ChatDialog>;
}

export function MyProfile() {
 const { token } = useNetwork();
 const [open, setOpen] = useState(false);
 const { state, retry } = useSection(loadMemberProfile, token);
 const close = () => { setOpen(false); retry(); };
 return <>
  <button type="button" className="btn ghost member-button" onClick={() => setOpen(true)}>
   {state.status === 'ready' && <Avatar name={state.data.name} photo={state.data.photo}/>}My profile
  </button>
  {open && (state.status === 'ready' ? <Editor key={state.data.version} initial={state.data} close={close} reload={retry}/>
   : <ChatDialog title="My profile" busy={false} close={close}>
    {state.status === 'loading' ? <p role="status">Loading profile…</p> : <><p role="alert">{state.message}</p><button className="btn ghost" onClick={retry}>Try again</button></>}
   </ChatDialog>)}
 </>;
}
