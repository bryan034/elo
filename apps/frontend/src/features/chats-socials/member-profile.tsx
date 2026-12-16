import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { loadMemberProfile, saveMemberProfile, SocialsError, type Member, type MemberProfile, type WorkExperience } from '@/lib/api/socials';
import { loadNetworkExperience } from '@/lib/api/network-experience';
import { useSection } from '@/lib/api/workspace-summary';
import { useToast } from '@/components/ui/toast';
import { errorText } from '@/lib/errors';
import { ChatDialog } from './chat-controls';
import { Avatar, Cover } from './network-art';
import { useNetwork } from './network-context';
import { ProfilePhoto } from './profile-photo';
import '@/styles/chats-socials.css';
import '@/styles/network-directory.css';
import '@/styles/member-profile.css';
import { rememberAccountPhoto } from '@/features/profile/account-photo';

export function MemberCard({ member }: { member: Member }) {
 return <article className="network-card">
  <Cover/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={member.name} photo={member.photo}/></div>
   <div><h3>{member.name}</h3><p>{member.headline}</p></div>
   {member.experiences.map((work, i) => <MemberPosition work={work} key={i}/>)}
  </div>
 </article>;
}

function MemberPosition({ work }: { work: WorkExperience }) {
 const [open, setOpen] = useState(false);
 return <div className="member-position">
  <strong>{[work.role, work.company].filter(Boolean).join(' at ')}</strong>
  <p className="small">{work.dates}</p>
  {work.description && open && <p>{work.description}</p>}
  {work.description && <button type="button" className="member-position-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide description' : 'Show description'}</button>}
 </div>;
}

type Edit = { index: number; work: WorkExperience };
const DESCRIPTION_LIMIT = 120;
const blank = { role: '', company: '', dates: '', description: '' };

function ExperienceForm({ edit, save, cancel }: { edit: Edit; save: (entry: WorkExperience) => void; cancel: () => void }) {
 const [work, setWork] = useState({ ...edit.work, description: Array.from(edit.work.description).slice(0, DESCRIPTION_LIMIT).join('') });
 return <form className="socials-form" onSubmit={event => {
  event.preventDefault();
  save({ role: work.role.trim(), company: work.company.trim(), dates: work.dates.trim(), description: work.description.trim() });
 }}>
  {(['role','company','dates'] as const).map(key => <label key={key}>
   {{ role: 'Job title', company: 'Company', dates: 'Dates' }[key]}
   <input value={work[key]} maxLength={key === 'dates' ? 80 : 120} onChange={e => setWork({ ...work, [key]: e.target.value })}/>
  </label>)}
  <label>Description<textarea maxLength={DESCRIPTION_LIMIT} rows={4} value={work.description} onChange={e => setWork({ ...work, description: e.target.value })}/></label>
  <p className="small member-char-count" aria-live="polite">{Array.from(work.description).length}/{DESCRIPTION_LIMIT}</p>
  <p className="small">Keep contact details private. Changes here only affect Network.</p>
  <div className="network-actions">
   <button type="button" className="btn ghost" onClick={cancel}>Cancel</button>
   <button type="submit" className="btn pri" disabled={!work.role.trim() && !work.company.trim()}>Use experience</button>
  </div>
 </form>;
}

export type MemberIdentity = { name: string; rename: (name: string) => Promise<void> };

export function useMemberProfileEdit(token: string | undefined, identity?: MemberIdentity) {
 const loaded = useSection(loadMemberProfile, token);
 const [saved, setSaved] = useState<MemberProfile | null>(null);
 const [draft, setDraft] = useState<MemberProfile | null>(null);
 const [adultDraft, setAdultDraft] = useState<boolean | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [stale, setStale] = useState(false);
 const [preview, setPreview] = useState(false);
 const [nameDraft, setNameDraft] = useState<string | null>(null);
 const [flagged, setFlagged] = useState(false);
 const base = saved ?? (loaded.state.status === 'ready' ? loaded.state.data : null);
 const profile = draft ?? base;
 const adult = adultDraft ?? base?.discoverable ?? false;
 const savedName = identity?.name ?? profile?.name ?? '';
 const name = nameDraft ?? savedName;
 const nameDirty = !!identity && nameDraft !== null && nameDraft.trim() !== savedName;
 const profileDirty = draft !== null;
 const cv = useSection(loadNetworkExperience, token);
 function reload() {
  setSaved(null); setDraft(null); setAdultDraft(null); setNameDraft(null); setStale(false); setError('');
  loaded.retry();
 }
 function check() {
  if (nameDirty && !name.trim()) return 'Enter a display name.';
  return profile?.discoverable && !adult ? 'Confirm you are 18 or older to show your profile in Discover.' : '';
 }
 async function save() {
  const owner = token;
  if (!owner || (!profile && !nameDirty)) return true;
  const problem = check();
  if (problem) { setError(problem); setFlagged(true); return false; }
  setBusy(true);
  setError('');
  try {
   if (nameDirty && identity) {
    await identity.rename(name.trim());
    setNameDraft(null);
    if (!profileDirty || !profile) return true;
   }
   if (!profile) return true;
   const next = await saveMemberProfile(owner, profile, profile.discoverable && adult);
   setSaved(next);
   rememberAccountPhoto(owner, next.photo);
   setDraft(null);
   setAdultDraft(null);
   setStale(false);
   return true;
  } catch (cause) {
   const conflict = cause instanceof SocialsError && cause.status === 409;
   setStale(conflict);
   setError(conflict ? 'Your profile changed elsewhere. Review your edits here before reloading the saved version.' : errorText(cause, 'Could not save your profile. Try again.'));
   return false;
  } finally {
   setBusy(false);
  }
 }
 async function removePhoto() {
  const owner = token;
  if (!owner || !base) return false;
  setBusy(true);
  setError('');
  try {
   const next = await saveMemberProfile(owner, { ...base, photo: null }, base.discoverable);
   setSaved(next);
   rememberAccountPhoto(owner, null);
   setDraft(current => current && { ...current, photo: null, version: next.version });
   setStale(false);
   return true;
  } catch (cause) {
   const conflict = cause instanceof SocialsError && cause.status === 409;
   setStale(conflict);
   setError(conflict ? 'Your profile changed elsewhere. Review your edits here before reloading the saved version.' : errorText(cause, 'Could not remove your photo. Try again.'));
   return false;
  } finally {
   setBusy(false);
  }
 }
 return {
  profile, status: loaded.state.status, message: loaded.state.status === 'error' ? loaded.state.message : '',
  retry: loaded.retry, dirty: profileDirty || nameDirty, setProfile: setDraft, name, setName: setNameDraft, adult, setAdult: (value: boolean) => { setAdultDraft(value); setFlagged(false); }, flagged, flag: () => setFlagged(true), busy, error, stale, cv, removePhoto,
  preview, setPreview, reload, check, save, discard: () => { setDraft(null); setAdultDraft(null); setNameDraft(null); setFlagged(false); setError(''); setStale(false); },
 };
}

export type MemberProfileEdit = ReturnType<typeof useMemberProfileEdit>;

export function PreviewCardButton({ edit, className = 'btn ghost' }: { edit: MemberProfileEdit; className?: string }) {
 return <button type="button" className={className} disabled={!edit.profile} onClick={() => edit.setPreview(true)}>Preview card</button>;
}

function Section({ variant, title, desc, action, children }: { variant: 'rows' | 'cards'; title: string; desc: string; action?: ReactNode; children: ReactNode }) {
 if (variant === 'rows') return <div className="member-row">
  <div className="member-row-head"><h3>{title}</h3><p>{desc}</p></div>
  <div className="member-row-body">{children}{action}</div>
 </div>;
 return <section className="member-block">
  <div className="network-split"><h2>{title}</h2>{action}</div>
  <p className="member-desc">{desc}</p>
  {children}
 </section>;
}

export function MemberProfileFields({ edit, variant }: { edit: MemberProfileEdit; variant: 'rows' | 'cards' }) {
 const { profile, setProfile, cv } = edit;
 const [toast, showToast] = useToast();
 const [item, setItem] = useState<Edit>();
 const [photo, setPhoto] = useState(false);
 if (!profile) return null;
 const rows = profile.experiences;
 const suggestions = cv.state.status === 'ready' ? cv.state.data.experiences.filter(work =>
  !rows.some(row => row.role === work.role && row.company === work.company && row.dates === work.dates)) : [];
 const full = rows.length >= 20;
 const add = <button type="button" className="btn ghost sm" disabled={full} onClick={() => setItem({ index: rows.length, work: blank })}>Add experience</button>;
 return <>
 <fieldset className={`socials-form member-editor member-${variant}`} disabled={edit.busy}>
  <Section variant={variant} title={variant === 'rows' ? 'Identity' : 'Photo and headline'} desc="Your photo and headline appear on your card.">
   <div className="network-person">
    <Avatar name={edit.name} photo={profile.photo}/>
    <div className="member-name-row">
     <input aria-label="Display name" maxLength={80} value={edit.name} onChange={e => edit.setName(e.target.value)}/>
     <div className="network-actions">
      <button type="button" className="btn ghost sm" onClick={() => setPhoto(true)}>{profile.photo ? 'Change photo' : 'Add photo'}</button>
      {profile.photo && <button type="button" className="btn ghost sm" onClick={async () => { if (await edit.removePhoto()) showToast('Photo removed'); }}>Remove photo</button>}
     </div>
    </div>
   </div>
   <label>Headline<input maxLength={220} placeholder="Your current role or field" value={profile.headline} onChange={e => setProfile({ ...profile, headline: e.target.value })}/></label>
  </Section>
  <Section variant={variant} title="Experience" desc="Shown on your card. Keep contact details private." action={add}>
   {rows.map((work, i) => <div className="network-split member-position" key={i}>
    <div><strong>{[work.role, work.company].filter(Boolean).join(' at ')}</strong><p className="small">{work.dates}</p></div>
    <div className="network-actions">
     <button type="button" className="btn ghost sm" onClick={() => setItem({ index: i, work })}>Edit</button>
     <button type="button" className="btn ghost sm" onClick={() => setProfile({ ...profile, experiences: rows.filter((_, n) => n !== i) })}>Remove</button>
    </div>
   </div>)}
   {full && <p className="small">You can list up to 20 roles.</p>}
   {cv.state.status === 'loading' && <p role="status">Checking your selected CV…</p>}
   {cv.state.status === 'error' && <button type="button" className="btn ghost sm" onClick={cv.retry}>Retry CV suggestions</button>}
   {!!suggestions.length && <div className="member-suggestions"><h4>From your selected CV</h4>
    <p className="small">Review each role before adding it. Your original file stays private.</p>
    {suggestions.map((work, i) => <div className="network-split" key={i}>
     <span>{[work.role, work.company, work.dates].filter(Boolean).join(' · ')}</span>
     <button type="button" className="btn ghost sm" disabled={full} onClick={() => setItem({ index: rows.length, work })}>Review</button>
    </div>)}
   </div>}
  </Section>
  <Section variant={variant} title="Visibility" desc="Control who can find you.">
   <label className="member-visibility"><input type="checkbox" checked={profile.discoverable} onChange={e => setProfile({ ...profile, discoverable: e.target.checked })}/> Show my profile in Discover</label>
   <p className="small">Eligible members can see your name, photo, headline and listed experience and send connection requests. Your saved Network entries stay here if you delete the CV.</p>
   {profile.discoverable && <label className="member-visibility">
    <input type="checkbox" aria-invalid={(edit.flagged && !edit.adult) || undefined} checked={edit.adult} onChange={e => edit.setAdult(e.target.checked)}/> I confirm I am 18 or older
   </label>}
  </Section>
  {edit.error && <p role="alert" className="socials-error form-error">{edit.error}</p>}
  {edit.stale && <button type="button" className="btn ghost" onClick={edit.reload}>Discard edits and reload</button>}
 </fieldset>
 {createPortal(<>
  {item && <ChatDialog title="Edit experience" busy={false} close={() => setItem(undefined)}>
   <ExperienceForm edit={item} cancel={() => setItem(undefined)} save={work => {
    const experiences = [...rows];
    experiences[item.index] = work;
    setProfile({ ...profile, experiences });
    setItem(undefined);
   }}/>
  </ChatDialog>}
  {photo && <ChatDialog title="Profile photo" busy={false} close={() => setPhoto(false)}>
   <ProfilePhoto cancel={() => setPhoto(false)} change={next => { setProfile({ ...profile, photo: next }); setPhoto(false); }}/>
  </ChatDialog>}
  {edit.preview && <ChatDialog title="Preview card" busy={false} centered close={() => edit.setPreview(false)}>
   <div className="member-preview"><MemberCard member={{ ...profile, name: edit.name }}/></div>
  </ChatDialog>}
 </>, document.body)}
 {toast}
 </>;
}

export function MyProfile() {
 const { token } = useNetwork();
 const { state } = useSection(loadMemberProfile, token);
 return <Link className="btn ghost member-button" href="/chats-socials/profile">
  {state.status === 'ready' && <Avatar name={state.data.name} photo={state.data.photo}/>}My profile
 </Link>;
}
