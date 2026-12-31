import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { loadMemberProfile, saveMemberProfile, SocialsError, type Member, type MemberProfile, type WorkExperience } from '@/lib/api/socials';
import { loadNetworkExperience } from '@/lib/api/network-experience';
import { useSection } from '@/lib/api/workspace-summary';
import { useBanner } from '@/components/ui/banner';
import { errorText } from '@/lib/errors';
import { ChatDialog } from './chat-controls';
import { Avatar, Cover } from './network-art';
import { useNetwork } from './network-context';
import { ProfilePhoto } from './profile-photo';
import '@/styles/chats-socials.css';
import '@/styles/network-directory.css';
import '@/styles/member-profile.css';
import { rememberAccountPhoto } from '@/features/profile/account-photo';
import { useDisplayName } from '@/features/profile/use-display-name';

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
const DESCRIPTION_LIMIT = 1000;
const blank = { role: '', company: '', dates: '', description: '' };

function ExperienceForm({ edit, save, cancel }: { edit: Edit; save: (entry: WorkExperience) => void; cancel: () => void }) {
 const [work, setWork] = useState(edit.work);
 const length = Array.from(work.description).length;
 const overflow = length > DESCRIPTION_LIMIT;
 return <form className="socials-form member-dialog" onSubmit={event => {
  event.preventDefault();
  event.stopPropagation();
  if (overflow) return;
  save({ role: work.role.trim(), company: work.company.trim(), dates: work.dates.trim(), description: work.description.trim() });
 }}>
  {(['role','company','dates'] as const).map(key => <label key={key}>
   {{ role: 'Job title', company: 'Company', dates: 'Dates' }[key]}
   <input value={work[key]} maxLength={key === 'dates' ? 80 : 120} onChange={e => setWork({ ...work, [key]: e.target.value })}/>
  </label>)}
  <label>Description<textarea rows={4} value={work.description} aria-invalid={overflow} aria-describedby="member-count" onChange={e => setWork({ ...work, description: e.target.value })}/></label>
  <p id="member-count" className={overflow ? 'small socials-error' : 'small member-char-count'} aria-live="polite">
   {length}/{DESCRIPTION_LIMIT}{overflow && ' · Shorten the description to 1,000 characters or fewer.'}
  </p>
  <p className="small">Keep contact details private. Changes here only affect Network.</p>
  <div className="network-actions">
   <button type="button" className="btn ghost" onClick={cancel}>Cancel</button>
   <button type="submit" className="btn pri" disabled={overflow || (!work.role.trim() && !work.company.trim())}>Use experience</button>
  </div>
 </form>;
}

type Recovery =
 | { stage: 'check'; attempted: MemberProfile; removal: boolean; conflict: boolean }
 | { stage: 'review'; latest: MemberProfile };

function sameDetails(left: MemberProfile, right: MemberProfile) {
 return left.discoverable === right.discoverable && left.headline.trim() === right.headline.trim()
  && left.photo === right.photo && sameExperience(left.experiences, right.experiences);
}

function sameExperience(left: WorkExperience[], right: WorkExperience[]) {
 return left.length === right.length && left.every((entry, index) => {
  const other = right[index];
  return entry.role === other.role && entry.company === other.company && entry.dates === other.dates && entry.description === other.description;
 });
}

export function useMemberProfileEdit(token: string | undefined) {
 const loaded = useSection(loadMemberProfile, token);
 const cv = useSection(loadNetworkExperience, token);
 const identity = useDisplayName();
 const [saved, setSaved] = useState<MemberProfile | null>(null);
 const [draft, setDraft] = useState<MemberProfile | null>(null);
 const [adultDraft, setAdult] = useState<boolean | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [recovery, setRecovery] = useState<Recovery | null>(null);
 const [preview, setPreview] = useState(false);
 const base = saved ?? (loaded.state.status === 'ready' ? loaded.state.data : null);
 const profile = draft ?? base;
 const adult = adultDraft ?? base?.discoverable ?? false;
 const needsAge = !!profile?.discoverable && !adult;
 const changed = !!(draft && base && !sameDetails(draft, base));
 const editedExperience = !!(draft && base && !sameExperience(draft.experiences, base.experiences));
 const experienceConflict = recovery?.stage === 'review' && editedExperience && draft && base
  && !sameExperience(recovery.latest.experiences, base.experiences)
  && !sameExperience(recovery.latest.experiences, draft.experiences);
 const dirty = changed || identity.dirty;
 const visibility = recovery?.stage === 'review' ? recovery.latest.discoverable : base?.discoverable;
 const sharing = recovery?.stage === 'check' ? 'Discovery status unconfirmed. Check your saved profile.'
  : visibility === profile?.discoverable ? (visibility ? 'Discovery is on.' : 'Discovery is off.')
  : visibility ? 'Discovery is on. Save to turn it off.' : 'Discovery is off. Save to turn it on.';

 function accept(next: MemberProfile, removal: boolean) {
  setSaved(next);
  if (token) rememberAccountPhoto(token, next.photo);
  setRecovery(null);
  setError('');
  if (removal) {
   setDraft(current => current && { ...current, photo: null, version: next.version });
  } else {
   setDraft(null);
   setAdult(null);
  }
 }

 async function checkSaved(owner: string, attempt: Extract<Recovery, { stage: 'check' }>) {
  const { attempted, conflict, removal } = attempt;
  const latest = await loadMemberProfile(owner).catch(() => null);
  if (!latest) {
   setRecovery(attempt);
   setError('We couldn’t confirm your Network changes. Check the saved profile before trying again.');
   return false;
  }
  if (!conflict && sameDetails(latest, attempted)) {
   accept(latest, removal);
   return true;
  }
  if (conflict || latest.version !== attempted.version) {
   setRecovery({ stage: 'review', latest });
   setError(conflict ? 'Your Network profile changed elsewhere. Compare both versions before saving.'
    : 'Check the saved profile and your draft before saving again.');
  } else {
   setRecovery(null);
   setError(removal ? 'Could not remove your photo. Try again.' : 'Could not save your Network profile. Try again.');
  }
  return false;
 }

 async function write(owner: string, attempted: MemberProfile, removal: boolean) {
  try {
   const next = await saveMemberProfile(owner, attempted, attempted.discoverable && (removal || adult));
   accept(next, removal);
   return true;
  } catch (cause) {
   const status = cause instanceof SocialsError ? cause.status : 0;
   if (!status || status >= 500 || status === 409) {
    return checkSaved(owner, { stage: 'check', attempted, removal, conflict: status === 409 });
   }
   setError(errorText(cause, removal ? 'Could not remove your photo. Try again.' : 'Could not save your Network profile. Try again.'));
   return false;
  }
 }

 async function save() {
  if (!token || busy || recovery || needsAge) return false;
  setBusy(true);
  setError('');
  try {
   const refreshed = await identity.save();
   if (!changed || !profile) {
    if (refreshed) accept(refreshed, false);
    return true;
   }
   if (refreshed && refreshed.version !== profile.version) {
    setRecovery({ stage: 'review', latest: refreshed });
    setError('Display name saved. Your Network profile changed elsewhere. Compare both versions before saving.');
    return false;
   }
   const ok = await write(token, profile, false);
   if (!ok && refreshed) setError(message => 'Display name saved. ' + message);
   return ok;
  } catch (cause) {
   setError(errorText(cause, 'Could not save your display name. Try again.'));
   return false;
  } finally {
   setBusy(false);
  }
 }

 async function removePhoto() {
  if (!token || !base?.photo || busy || recovery) return false;
  setBusy(true);
  setError('');
  try { return await write(token, { ...base, photo: null }, true); }
  finally { setBusy(false); }
 }

 async function retryCheck() {
  if (!token || recovery?.stage !== 'check') return false;
  setBusy(true);
  try { return await checkSaved(token, recovery); }
  finally { setBusy(false); }
 }

 function review(choice: 'saved' | 'keep-edits' | 'latest-list' | 'draft-list') {
  if (recovery?.stage !== 'review') return;
  if (experienceConflict && choice === 'keep-edits') return;
  const { latest } = recovery;
  accept(latest, false);
  if (choice !== 'saved' && draft && base) {
   setDraft({
    ...latest,
    headline: draft.headline === base.headline ? latest.headline : draft.headline,
    photo: draft.photo === base.photo ? latest.photo : draft.photo,
    experiences: editedExperience && choice !== 'latest-list' ? draft.experiences : latest.experiences,
    discoverable: draft.discoverable === base.discoverable ? latest.discoverable : draft.discoverable,
   });
  }
 }

 function discard() {
  setDraft(null);
  setAdult(null);
  identity.setName(null);
  setError('');
 }

 return {
  profile, base, status: loaded.state.status, message: loaded.state.status === 'error' ? loaded.state.message : '',
  retry: loaded.retry, dirty, setProfile: setDraft, name: identity.name, setName: identity.setName, pendingName: identity.pending,
  adult, setAdult, needsAge, sharing, busy, error, recovery, retryCheck, review, experienceConflict, cv, removePhoto,
  preview, setPreview, save, discard,
 };
}
export type MemberProfileEdit = ReturnType<typeof useMemberProfileEdit>;

export function AgeReminder() {
 return <button type="button" className="member-reminder" onClick={() => {
  const checkbox = document.getElementById('member-adult');
  checkbox?.scrollIntoView({ block: 'center' });
  checkbox?.focus({ preventScroll: true });
 }}>Confirm you’re 18 or older to save</button>;
}

export function DisplayName({ edit, className }: { edit: MemberProfileEdit; className?: string }) {
 return <div>
  <label className={className}>Display name<input type="text" maxLength={80} value={edit.name} required disabled={!!edit.pendingName} onChange={e => edit.setName(e.target.value)}/></label>
  <p className="small">This updates your account and Network name. Your reviewed expert listing keeps its own name.</p>
 </div>;
}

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

export function MemberProfileFields({ edit, variant, disabled = false }: { edit: MemberProfileEdit; variant: 'rows' | 'cards'; disabled?: boolean }) {
 const { profile, setProfile, cv } = edit;
 const [banner, showBanner] = useBanner();
 const [item, setItem] = useState<Edit>();
 const [photo, setPhoto] = useState(false);
 if (!profile) return null;
 const rows = profile.experiences;
 const suggestions = cv.state.status === 'ready' ? cv.state.data.experiences.filter(work =>
  !rows.some(row => row.role === work.role && row.company === work.company && row.dates === work.dates)) : [];
 const full = rows.length >= 20;
 const add = <button type="button" className="btn ghost sm" disabled={full} onClick={() => setItem({ index: rows.length, work: blank })}>Add experience</button>;
 return <>
 <fieldset className={`socials-form member-editor member-${variant}`} disabled={disabled || edit.busy || !!edit.recovery}>
  <Section variant={variant} title={variant === 'rows' ? 'Photo and headline' : 'About you'} desc="Your photo appears on your expert listing only when Network discovery is on.">
   {variant === 'cards' && <DisplayName edit={edit}/>}
   <div className="network-person">
    <Avatar name={edit.name} photo={profile.photo}/>
    <div className="member-name-row">
     <div className="network-actions">
      <button type="button" className="btn ghost sm" onClick={() => setPhoto(true)}>{profile.photo ? 'Change photo' : 'Add photo'}</button>
      {profile.photo !== edit.base?.photo && <button type="button" className="btn ghost sm" onClick={() => setProfile({ ...profile, photo: edit.base?.photo ?? null })}>Undo photo change</button>}
      {edit.base?.photo && <button type="button" className="btn ghost sm" onClick={async () => { if (await edit.removePhoto()) showBanner('Photo removed'); }}>Remove saved photo now</button>}
     </div>
     {edit.base?.photo && <p className="small">Removing your photo takes effect immediately. Discard can’t bring it back.</p>}
    </div>
   </div>
   <label>Headline<input maxLength={220} placeholder="Business student exploring data analytics" value={profile.headline} onChange={e => setProfile({ ...profile, headline: e.target.value })}/></label>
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
  <Section variant={variant} title="Visibility" desc="A relevant role or employer helps elo suggest your profile. Turning discovery on doesn’t guarantee a match.">
   <p className="member-notice" role="status">{edit.sharing}</p>
   <label className="member-visibility"><input type="checkbox" checked={profile.discoverable} onChange={e => setProfile({ ...profile, discoverable: e.target.checked })}/> Show my profile in Discover</label>
   <p className="small">When discovery is on, eligible members can see your card and request a connection. When it’s off, existing connections see only your name. An active expert listing still appears in place of your member card.</p>
   <p className="small">Deleting your CV won’t remove experience you’ve saved here.</p>
   {profile.discoverable && <label className="member-visibility">
    <input id="member-adult" type="checkbox" checked={edit.adult} onChange={e => edit.setAdult(e.target.checked)}/> I confirm I am 18 or older
   </label>}
  </Section>
 </fieldset>
 {edit.error && <p role="alert" className="socials-error form-error">{edit.error}</p>}
 {edit.recovery?.stage === 'check' && <button type="button" className="btn ghost" disabled={edit.busy} onClick={async () => {
  if (await edit.retryCheck()) showBanner(edit.recovery?.stage === 'check' && edit.recovery.removal ? 'Photo removed' : 'Network profile saved');
 }}>Check saved profile</button>}
 {edit.recovery?.stage === 'review' && <section className="member-block">
  <div className="member-comparison">
   <div><h3>Latest saved profile</h3><p>Discovery {edit.recovery.latest.discoverable ? 'on' : 'off'}</p><MemberCard member={edit.recovery.latest}/></div>
   <div><h3>Your draft</h3><p>Discovery {profile.discoverable ? 'on' : 'off'}</p><MemberCard member={{ ...profile, name: edit.name }}/></div>
  </div>
  {edit.experienceConflict ? <p>Both versions changed your experience. Choose one complete list to keep with your other edits. Replacing the saved list can restore deleted roles or remove recent changes. Review your draft before saving.</p>
   : <p>Keeping your edits uses the latest saved values for fields you left alone. Review the result before saving.</p>}
  <div className="network-actions">
   {edit.experienceConflict ? <>
    <button type="button" className="btn pri" onClick={() => edit.review('latest-list')}>Keep latest experience list</button>
    <button type="button" className="btn ghost" onClick={() => edit.review('draft-list')}>Replace with my full draft list</button>
   </> : <button type="button" className="btn pri" onClick={() => edit.review('keep-edits')}>Keep my edits</button>}
   <button type="button" className="btn ghost" onClick={() => edit.review('saved')}>Use saved profile</button>
  </div>
 </section>}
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
   <div className="member-preview"><p>{edit.dirty ? 'Draft preview. ' : ''}{edit.sharing}</p><MemberCard member={{ ...profile, name: edit.name }}/></div>
  </ChatDialog>}
 </>, document.body)}
 {banner}
 </>;
}

export function MyProfile() {
 const { token } = useNetwork();
 const { state } = useSection(loadMemberProfile, token);
 return <Link className="btn ghost member-button" href="/chats-socials/profile">
  {state.status === 'ready' && <Avatar name={state.data.name} photo={state.data.photo}/>}My profile
 </Link>;
}
