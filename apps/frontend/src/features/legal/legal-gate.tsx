'use client';
import { useState, type FormEvent } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { acceptLegal } from '@/lib/api/legal';
import { ApiError } from '@/lib/api/profile';
import { errorText } from '@/lib/errors';
import { LEGAL_CONTACT } from './documents';
import { LegalConsent, NO_CONSENT } from './legal-consent';

export function LegalGate() {
 const { token, legalVersions, refreshSession, signOut } = useProfile();
 const [consent, setConsent] = useState(NO_CONSENT);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 async function accept(event: FormEvent) {
  event.preventDefault();
  if (!token || !legalVersions) return;
  setBusy(true); setError('');
  try {
   await acceptLegal(token, legalVersions);
   await refreshSession();
  } catch (cause) {
   setError(cause instanceof ApiError && cause.status === 409 ? cause.message : errorText(cause, 'Your acceptance couldn’t be saved. Try again.'));
  } finally { setBusy(false); }
 }
 return <main className="legal-gate">
  <form className="card legal-gate-card" onSubmit={accept}>
   <p className="k">Before you continue</p>
   <h1>We’ve updated our terms.</h1>
   <p className="legal-gate-intro">Open and accept the Terms of Service and Privacy Policy to keep using elo. Your saved work is unchanged.</p>
   <LegalConsent value={consent} onChange={setConsent} disabled={busy}/>
   {error && <p role="alert" className="error">{error}</p>}
   <button className="btn pri" disabled={busy || !legalVersions || !consent.terms || !consent.privacy}>{busy ? 'Please wait…' : 'Continue to elo'}</button>
   <p className="small legal-gate-exit">Don’t want to continue? <a className="legal-link" href={`mailto:${LEGAL_CONTACT}`}>Ask us to delete your account</a> · <button type="button" className="legal-link" onClick={signOut}>Sign out</button></p>
  </form>
 </main>;
}
