'use client';
import { useState, type FormEvent } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { acceptLegal } from '@/lib/api/legal';
import { ApiError } from '@/lib/api/profile';
import { errorText } from '@/lib/errors';
import { BrandLogo } from '@/components/ui/brand-logo';
import { DeleteAccountLink } from '@/features/account/delete-account';
import { LEGAL_VERSIONS } from './documents';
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
   await acceptLegal(token, LEGAL_VERSIONS);
   await refreshSession();
  } catch (cause) {
   setError(cause instanceof ApiError && cause.status === 409 ? cause.message : errorText(cause, 'Your acceptance couldn’t be saved. Try again.'));
  } finally { setBusy(false); }
 }
 return <main className="legal-gate">
  <form className="card legal-gate-card" onSubmit={accept}>
   <BrandLogo/>
   <div><p className="k">Before you continue</p>
   <h1>Agree to our terms.</h1></div>
   <p className="legal-gate-intro">Accept the Terms of Service and Privacy Policy to continue to elo.</p>
   <LegalConsent value={consent} onChange={setConsent} disabled={busy}/>
   {error && <p role="alert" className="error">{error}</p>}
   <button className="btn pri" disabled={busy || !legalVersions || !consent.terms || !consent.privacy}>{busy ? 'Please wait…' : 'Continue to elo'}</button>
   <p className="small legal-gate-exit">Don’t want to continue? <DeleteAccountLink className="legal-link danger"/><button type="button" className="legal-link" onClick={signOut}>Sign out</button></p>
  </form>
 </main>;
}
