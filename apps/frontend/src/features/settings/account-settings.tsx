"use client";
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useBanner } from '@/components/ui/banner';
import { DeleteAccount } from '@/features/account/delete-account';
import { meetsPasswordRules, PasswordRules } from '@/features/auth/password-rules';
import { ProfilePhoto } from '@/features/chats-socials/profile-photo';
import { AccountAvatar, rememberAccountPhoto, useAccountPhoto } from '@/features/profile/account-photo';
import { useProfile } from '@/features/profile/profile-provider';
import { requestPasswordCode, resetPassword, signedInSessions, signOutOtherSessions, signOutSession, type SignedInSession } from '@/lib/api/account';
import { useDisplayName } from '@/features/profile/use-display-name';
import { loadMemberProfile, saveMemberProfile, SocialsError } from '@/lib/api/socials';
import { errorText } from '@/lib/errors';

function PhotoAndName() {
 const { account, token } = useProfile();
 const identity = useDisplayName();
 const photo = useAccountPhoto(token);
 const [choosing, setChoosing] = useState(false);
 const [editingName, setEditingName] = useState(false);
 const [retrying, setRetrying] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [banner, setNotice] = useBanner();
 if (!account || !token) return null;
 const owner = token;
 async function savePhoto(next: string | null) {
  setBusy(true); setError('');
  try {
   const profile = await loadMemberProfile(owner);
   if (profile.photo !== photo && profile.photo !== next) {
    rememberAccountPhoto(owner, profile.photo);
    setError('Check the latest saved photo before trying again.');
    return;
   }
   const saved = profile.photo === next ? profile : await saveMemberProfile(owner, { ...profile, photo: next }, profile.discoverable);
   rememberAccountPhoto(owner, saved.photo);
   setChoosing(false);
   setNotice(next ? 'Photo updated.' : 'Photo removed.');
  } catch (cause) {
   setError(cause instanceof SocialsError && cause.status === 409 ? 'Your profile changed elsewhere. Try again.' : errorText(cause, 'Your photo could not be saved. Try again.'));
  } finally { setBusy(false); }
 }
 async function saveName(event: FormEvent) {
  event.preventDefault();
  if (!identity.name.trim()) { setError('Enter a display name.'); return; }
  setBusy(true); setError('');
  setRetrying(!!identity.pending);
  try {
   const updated = await identity.save();
   if (updated) rememberAccountPhoto(owner, updated.photo);
   setEditingName(false);
   setNotice('Name updated.');
  }
  catch (cause) { setError(errorText(cause, 'Your name could not be saved. Try again.')); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby="account-identity-title">
  <div className="settings-card-copy"><h2 id="account-identity-title">Photo and name</h2>
   <p>Photo changes here save immediately. Your photo appears on your expert listing only when Network discovery is on.</p>
   <p>Your display name updates your account and Network profile. Your reviewed expert listing keeps its own name.</p>
  </div>
  <div className="settings-identity">
   <AccountAvatar name={account.name} photo={photo} className="avatar settings-identity-avatar"/>
   <div className="settings-identity-copy"><strong>{account.name}</strong>{account.email && <span>{account.email}</span>}</div>
   {!choosing && <div className="settings-identity-actions">
    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { setChoosing(true); }}>{photo ? 'Change photo' : 'Add photo'}</button>
    {photo && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void savePhoto(null)}>Remove photo</button>}
   </div>}
  </div>
  {choosing && <fieldset className="socials-form" disabled={busy}><ProfilePhoto change={next => void savePhoto(next)} cancel={() => setChoosing(false)}/></fieldset>}
  {!editingName
   ? <button type="button" className="text-link settings-text-action" disabled={busy} onClick={() => { setEditingName(true); }}>Change display name</button>
   : <form className="settings-form settings-name-form" onSubmit={saveName}>
    <label>Display name<input value={identity.name} maxLength={80} autoComplete="name" onChange={event => identity.setName(event.target.value)} disabled={busy || !!identity.pending} required/></label>
    <div className="settings-form-actions">
     <button type="button" className="btn ghost sm" onClick={() => { identity.setName(null); setEditingName(false); }} disabled={busy || !!identity.pending}>Cancel</button>
     <button aria-busy={busy} type="submit" className="btn pri sm" disabled={busy || !identity.dirty}>{(busy ? retrying : identity.pending) ? 'Retry' : 'Save name'}</button>
    </div>
   </form>}
  {banner}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}

function Password() {
 const { account, signOut } = useProfile();
 const [challenge, setChallenge] = useState('');
 const [code, setCode] = useState('');
 const [password, setPassword] = useState('');
 const [message, setMessage] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 if (!account) return null;
 const email = account.provider === 'email' && !!account.email;
 async function submit(event: FormEvent) {
  event.preventDefault();
  if (!account?.email) return;
  setBusy(true); setError('');
  try {
   if (!challenge) {
    const receipt = await requestPasswordCode(account.email);
    setChallenge(receipt.challenge_id); setMessage(receipt.message);
   } else {
    await resetPassword(challenge, code, password);
    setPassword(''); setCode('');
    signOut();
   }
  } catch (cause) { setError(errorText(cause, 'Your password could not be changed. Try again.')); }
  finally { setBusy(false); }
 }
 return <section className="card settings-card" aria-labelledby="account-password-title">
  <div className="settings-card-copy">
   <h2 id="account-password-title">Password</h2>
   <p>{email ? 'We’ll email a code to confirm it’s you. Changing your password signs you out everywhere, including here.'
    : `You sign in with ${account.provider === 'google' ? 'Google' : account.provider === 'linkedin' ? 'LinkedIn' : 'a test account'}, so there’s no elo password to change.`}</p>
  </div>
  {email && <form className="settings-form" onSubmit={submit}>
   {challenge && <>
    {message && <p role="status" className="small">{message}</p>}
    <label>Code from your email<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/[^0-9]/g, ''))} required disabled={busy}/></label>
    <label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} required disabled={busy}/></label>
    <PasswordRules password={password}/>
   </>}
   <div className="settings-form-actions">
    {challenge && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { setChallenge(''); setCode(''); setPassword(''); setMessage(''); }}>Cancel</button>}
    <button type="submit" className="btn ghost sm" disabled={busy || (!!challenge && !meetsPasswordRules(password))}>{busy ? 'Please wait…' : challenge ? 'Change password' : 'Email me a code'}</button>
   </div>
  </form>}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}

const signedInDate = (value: string | null) => value
 ? new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Singapore' }).format(new Date(value))
 : null;

function Devices() {
 const { token } = useProfile();
 const [sessions, setSessions] = useState<SignedInSession[] | null>(null);
 const [busy, setBusy] = useState('');
 const [error, setError] = useState('');
 const load = useCallback(async (signal?: AbortSignal) => {
  if (!token) return;
  try { const value = await signedInSessions(token, signal); if (!signal?.aborted) { setSessions(value); setError(''); } }
  catch (cause) { if (!signal?.aborted) setError(errorText(cause, 'Your signed-in devices could not be loaded.')); }
 }, [token]);
 useEffect(() => {
  const controller = new AbortController();
  void load(controller.signal);
  return () => controller.abort();
 }, [load]);
 async function run(key: string, action: () => Promise<unknown>) {
  setBusy(key); setError('');
  try { await action(); await load(); }
  catch (cause) { setError(errorText(cause, 'That device could not be signed out. Try again.')); }
  finally { setBusy(''); }
 }
 const others = sessions?.filter(session => !session.current) ?? [];
 return <section className="card settings-card" aria-labelledby="account-devices-title">
  <div className="settings-card-copy"><h2 id="account-devices-title">Signed-in devices</h2><p>Sign out anywhere you no longer use elo.</p></div>
  {sessions && <ul className="settings-devices">
   {sessions.map(session => <li key={session.id}>
    <span><strong>{session.device}{session.current && <span className="settings-device-current">This device</span>}</strong>
     <span>{signedInDate(session.signed_in_at) ? `Signed in ${signedInDate(session.signed_in_at)}` : 'Signed in earlier'}</span></span>
    {!session.current && token && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => void run(session.id, () => signOutSession(token, session.id))}>{busy === session.id ? 'Signing out…' : 'Sign out'}</button>}
   </li>)}
  </ul>}
  {others.length > 1 && token && <div className="settings-form-actions"><button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => void run('others', () => signOutOtherSessions(token))}>{busy === 'others' ? 'Signing out…' : 'Sign out of all other devices'}</button></div>}
  {!sessions && !error && <p className="small" role="status">Loading…</p>}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}

export function AccountSettings() {
 const { account, token } = useProfile();
 return <>
  <PhotoAndName key={`${account?.id}:${token}`}/>
  <Password/>
  <Devices/>
  <DeleteAccount/>
 </>;
}
