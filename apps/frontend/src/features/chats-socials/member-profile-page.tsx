"use client";

import Link from 'next/link';
import { useState } from 'react';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { Avatar, Cover } from './network-art';
import { MemberProfileFields, PreviewCardButton, useMemberProfileEdit } from './member-profile';

function ProfilePage({ token }: { token: string }) {
 const edit = useMemberProfileEdit(token);
 const [notice, setNotice] = useState('');
 const { profile } = edit;
 return <div className="page on socials-page member-page">
  <Link className="btn ghost member-back" href="/chats-socials">← Network</Link>
  <header className="member-page-head"><h1>My profile</h1><PreviewCardButton edit={edit}/></header>
  {edit.status === 'loading' && <PageSkeleton label="Loading profile"/>}
  {edit.status === 'error' && <div className="card socials-panel"><p role="alert">{edit.message}</p>
   <button type="button" className="btn ghost sm" onClick={edit.retry}>Try again</button></div>}
  {profile && <>
   <section className="member-hero" aria-label="How members see you">
    <Cover/>
    <p>How members see you</p>
    <div className="member-hero-body">
     <Avatar name={profile.name} photo={profile.photo}/>
     <div>
      <h2>{profile.name}</h2>
      <p className="member-hero-headline">{profile.headline || 'Add a headline'}</p>
      <span className="member-status">{profile.discoverable ? 'Visible in Discover' : 'Hidden from Discover'}</span>
     </div>
    </div>
   </section>
   <MemberProfileFields edit={edit} variant="cards"/>
   {notice && <p role="status" className="member-notice">{notice}</p>}
   <div className="member-bar">
    <span>{edit.dirty ? 'Unsaved changes' : ''}</span>
    <div className="network-actions">
     <button type="button" className="btn ghost" disabled={!edit.dirty || edit.busy} onClick={() => { edit.discard(); setNotice(''); }}>Discard</button>
     <button type="button" className="btn pri" disabled={!edit.dirty || edit.stale || edit.busy || !!edit.check()}
      onClick={() => void edit.save().then(ok => setNotice(ok ? 'Profile saved.' : ''))}>{edit.busy ? 'Saving…' : 'Save profile'}</button>
    </div>
   </div>
  </>}
 </div>;
}

export function MyProfilePage() {
 const { account, token } = useProfile();
 return account && token ? <ProfilePage key={`${account.id}:${token}`} token={token}/> : <PageSkeleton label="Loading profile"/>;
}
