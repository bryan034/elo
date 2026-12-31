"use client";

import { useDraftGuard } from '@/components/ui/use-draft-guard';
import Link from 'next/link';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { useBanner } from '@/components/ui/banner';
import { Avatar, Cover } from './network-art';
import { AgeReminder, MemberProfileFields, PreviewCardButton, useMemberProfileEdit } from './member-profile';

function ProfilePage({ token }: { token: string }) {
 const edit = useMemberProfileEdit(token);
 const [banner, showBanner] = useBanner();
 const { profile } = edit;
 const guard = useDraftGuard(edit.dirty);
 return <div className="page on socials-page member-page">
  {guard}{banner}
  <Link className="btn ghost member-back" href="/chats-socials">← Network</Link>
  <header className="member-page-head"><h1>My profile</h1><PreviewCardButton edit={edit}/></header>
  {edit.status === 'loading' && <PageSkeleton label="Loading profile"/>}
  {edit.status === 'error' && <div className="card socials-panel"><p role="alert">{edit.message}</p>
   <button type="button" className="btn ghost sm" onClick={edit.retry}>Try again</button></div>}
  {profile && <>
   <section className="member-hero" aria-label="Network card">
    <Cover/>
    <p>{edit.dirty ? 'Draft preview' : 'Your Network card'}</p>
    <div className="member-hero-body">
     <Avatar name={edit.name} photo={profile.photo}/>
     <div>
      <h2>{edit.name}</h2>
      <p className="member-hero-headline">{profile.headline || 'Add a headline'}</p>
      <span className="member-status">{edit.sharing}</span>
     </div>
    </div>
   </section>
   <MemberProfileFields edit={edit} variant="cards"/>
   <div className="member-bar">
    {edit.needsAge ? <AgeReminder/> : <span>{edit.dirty ? 'Unsaved changes' : ''}</span>}
    <div className="network-actions">
     <button type="button" className="btn ghost" disabled={!edit.dirty || edit.busy || !!edit.recovery || !!edit.pendingName} onClick={edit.discard}>Discard</button>
     <button aria-busy={edit.busy} type="button" className="btn pri" disabled={!edit.dirty || !!edit.recovery || edit.busy || edit.needsAge}
      onClick={() => void edit.save().then(ok => { if (ok) showBanner('Changes saved'); })}>{edit.pendingName ? 'Retry save' : 'Save profile'}</button>
    </div>
   </div>
  </>}
 </div>;
}

export function MyProfilePage() {
 const { account, token } = useProfile();
 return account && token ? <ProfilePage key={`${account.id}:${token}`} token={token}/> : <PageSkeleton label="Loading profile"/>;
}
