"use client";
import Image from 'next/image';
import Link from 'next/link';
import { BrandLogo } from '@/components/ui/brand-logo';
import { JourneyVisual } from '@/components/ui/journey-visual';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { LegalConsent, NO_CONSENT } from '@/features/legal/legal-consent';
import { ApiError, profileApi } from '@/lib/api/profile';
import { authorizeLinkedIn, SignInCancelled } from '@/lib/auth/linkedin-sign-in';
import { GoogleSignIn } from '@/lib/auth/google-sign-in';
import { LinkedInIcon } from './provider-icons';
import type { LegalChoice } from '@/lib/api/legal';
import { errorText } from '@/lib/errors';
import { meetsPasswordRules, PasswordRules } from './password-rules';
import { startPage } from '@/lib/preferences';
const TECHNICAL_DETAIL = /^\s*\d{3}\b|bad gateway|service unavailable|traceback|schema|json/i;
export function accessErrorText(cause: unknown, fallback: string): string {
 if (cause instanceof ApiError && cause.status === 503 && cause.message && !TECHNICAL_DETAIL.test(cause.message)) return cause.message;
 return errorText(cause, fallback);
}
type Provider = 'Google' | 'LinkedIn';
let pendingEmail: { email: string; provider?: Provider; destination: string; expires: number } | null = null;
export function AccessFrame({ children, entry = false, cardClass = '' }: { children: ReactNode; entry?: boolean; cardClass?: string }) {
 return <div className={`access-page${entry ? ' access-entry' : ''}`}>
  <a href="#access-content" className="skip-link">Skip to content</a>
  <header className="access-header"><Link href="/" className="brand" aria-label="Elo home"><BrandLogo/></Link><HeaderAction/></header>
  <main id="access-content" className="access-main" tabIndex={-1}>
   <section className="access-intro"><h1>A clearer path<br/>to your next<br/>career move.</h1><p>Bring your experience and ambitions together. Find a direction that feels like you.</p>{entry && <div className="entry-content">{children}</div>}</section>
   {entry ? <div className="access-welcome"><JourneyVisual/><WavingPip className="access-welcome-pip"/><p className="access-welcome-bubble"><strong>Hi, I’m Pip!</strong>Ready to find your next move?</p></div> : <section className={`access-card card${cardClass}`}>{children}</section>}
  </main>
  {entry && <footer className="access-footer"><nav aria-label="Legal"><Link href="/terms">Terms of Service</Link><Link href="/privacy">Privacy Policy</Link></nav></footer>}
 </div>;
}
function WavingPip({ className }: { className: string }) {
 return <Image className={className} src="/brand/pip-the-sprout.svg?pose=wave#wave" alt="" width={190} height={190} unoptimized draggable={false}/>;
}
function HeaderAction() {
 const pathname = usePathname();
 if (pathname === '/') return null;
 return pathname === '/login' ? <Link href="/register" className="btn ghost">Create account</Link> : <Link href="/login" className="btn ghost">Sign in</Link>;
}
function AccessStatus() {
 const { logoutError, retryLogout, configError, reload } = useProfile();
 return <>{configError && <div role="alert"><p className="error">Account access unavailable: {configError}</p><button className="btn ghost" onClick={reload}>Retry connection</button></div>}{logoutError && <div role="alert"><p className="error">{logoutError}</p><button className="btn ghost" onClick={retryLogout}>Retry sign-out</button></div>}</>;
}
export function EntryPage() {
 const session = useProfile(); const router = useRouter(); const pathname=usePathname();
 useEffect(() => { if (pathname==='/' && session.account && session.profile && !session.loading) router.replace(session.profile.onboarding_complete ? startPage() : '/onboarding'); }, [session.account, session.profile, session.loading, pathname, router]);
 if (session.account && !session.loadError) return null;
 return <AccessFrame entry><AccessStatus/>{session.account ? <><p role="status">{session.loadError}</p><button className="btn ghost" onClick={session.reload}>Retry profile</button><button className="btn ghost" onClick={session.signOut}>Sign out</button></> : <div className="access-actions"><Link href="/register" className="btn pri">Create account</Link><Link href="/login" className="btn ghost">Sign in</Link></div>}</AccessFrame>;
}
export function AccessScreen({ intent }: { intent: 'login' | 'register' }) {
 const { mode, googleEnabled, linkedinEnabled, beginLinkedIn, legalVersions, verification, account, profile, loading, configError, loadError, beginAccess, completeAccess, cancelAccess, reload, signOut } = useProfile();
 const router = useRouter(); const pathname=usePathname(); const accessPath=intent==='login'?'/login':'/register'; const [nonce, setNonce] = useState(''); const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
 const [accounts, setAccounts] = useState<{ id: string; name: string; email: string }[]>([]); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [revision, setRevision] = useState(0); const locked = useRef(false);
 const [newHere, setNewHere] = useState<'email' | Provider | null>(null); const [accountExists, setAccountExists] = useState(false); const passwordInput = useRef<HTMLInputElement>(null);
 const [consent, setConsent] = useState(NO_CONSENT); const [marketing, setMarketing] = useState(false);
 const popup = useRef<AbortController | null>(null);
 const [waiting, setWaiting] = useState(false);
 useEffect(() => () => popup.current?.abort(), []);
 const consented = consent.terms && consent.privacy && !!legalVersions;
 const legal = useRef<LegalChoice>(undefined);
 legal.current = intent === 'register' && consented ? { ...legalVersions, marketing_emails: marketing } : undefined;
 useEffect(() => {
  if (pathname!==accessPath) return;
  const handoff = pendingEmail;
  pendingEmail = null;
  if (!handoff || handoff.destination !== accessPath || handoff.expires <= Date.now()) return;
  setEmail(handoff.email);
  if (intent === 'register') setNewHere(handoff.provider || 'email');
 }, [intent, pathname, accessPath]);
 const formShown = !loading && !!mode && !configError && !account && !verification;
 useEffect(() => { if (formShown && newHere === 'email') passwordInput.current?.focus(); }, [formShown, newHere]);
 useEffect(() => {
  if (pathname!==accessPath || account || !mode || configError) return;
  let active = true; setNonce(''); setError(''); setAccountExists(false);
  beginAccess(intent).then(access => { if (active) setNonce(access.nonce); }).catch(e => { if (active) setError(e.message); });
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1' && mode === 'local_test' && intent === 'login') profileApi<{ id: string; name: string; email: string }[]>('/auth/local-accounts').then(list => { if (active) setAccounts(list); }).catch(e => { if (active) setError(e.message); });
  return () => { active = false; cancelAccess(); };
 }, [mode, configError, intent, beginAccess, cancelAccess, revision, account, pathname, accessPath]);
 useEffect(() => { if (pathname===accessPath && account && profile && !loading) router.replace(profile.onboarding_complete ? startPage() : '/onboarding'); }, [account, profile, loading, pathname, accessPath, router]);
 const finish = useCallback(async (provider?: Provider, credential?: string) => {
  if (locked.current) return; locked.current = true; setBusy(true); setError(''); setAccountExists(false);
  try {
   async function send() {
    const agreement = legal.current ? { legal: legal.current } : {};
    if (provider === 'LinkedIn') {
     const controller = new AbortController();
     popup.current = controller; setWaiting(true);
     let linkedin;
     try { linkedin = await authorizeLinkedIn(beginLinkedIn, controller.signal); }
     finally { popup.current = null; setWaiting(false); }
     return completeAccess({ linkedin, ...agreement });
    }
    if (provider === 'Google') return completeAccess({ credential, ...agreement });
    return completeAccess({ ...(intent === 'register' ? { name } : {}), email, password, ...agreement });
   }
   try { await send(); }
   catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409 || !/expired|start again/i.test(e.message)) throw e;
    setNonce((await beginAccess(intent)).nonce);
    if (provider) { setError(`That took a while. Choose Continue with ${provider} again.`); return; }
    await send();
   }
   setPassword(''); setConfirm('');
  } catch (e) {
   if (e instanceof SignInCancelled) return;
   const status = e instanceof ApiError ? e.status : 0;
   if (intent === 'login' && status === 404) {
    pendingEmail = { email: provider ? '' : email, provider, destination: '/register', expires: Date.now() + 60_000 }; cancelAccess(); router.push('/register');
   } else if (status === 401 && !provider) setError('Wrong email address or password.');
   else if (status === 401 || status === 409) { setError((e as ApiError).message); setAccountExists(/already exists/i.test((e as ApiError).message)); }
   else setError(accessErrorText(e, 'That didn’t go through. Try again.'));
  }
  finally { locked.current = false; setBusy(false); }
 }, [intent, name, email, password, completeAccess, beginLinkedIn, beginAccess, cancelAccess, router]);
 function submit(event: FormEvent) { event.preventDefault(); void finish(); }
 if (account && !loadError) return null;
 const nameField = <div className="access-field"><label htmlFor="account-name">Display name <span className="access-optional">(optional)</span></label><input id="account-name" autoComplete="nickname" maxLength={80} value={name} onChange={e => setName(e.target.value)} disabled={busy}/></div>;
 const mismatch = confirm.length > 0 && confirm !== password;
 const passwordField = <div className="access-field"><div className="access-label-row"><label htmlFor="account-password">Password</label>{intent === 'login' && <Link className="text-link small" href="/forgot-password">Forgot password?</Link>}</div><input ref={passwordInput} id="account-password" type="password" autoComplete={intent === 'register' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/></div>;
 const confirmField = <div className="access-field"><label htmlFor="account-confirm">Confirm password</label><input id="account-confirm" type="password" autoComplete="new-password" maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} required aria-invalid={mismatch || undefined} disabled={busy}/></div>;
 const emailField = <div className="access-field"><label htmlFor="account-email">Email address</label><input id="account-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} required disabled={busy}/></div>;
 return <AccessFrame cardClass={intent === 'register' ? ' access-register' : ''}>{intent === 'login' && <WavingPip className="access-card-pip"/>}{(verification || intent === 'login') && <p className="k">{verification ? 'Check your inbox' : 'Welcome back'}</p>}<h2>{verification ? 'Verify your email.' : intent === 'register' ? 'Create your account.' : 'Good to see you again.'}</h2><p className="muted">{verification ? 'One small step to make this account yours.' : intent === 'register' ? 'A fresh start for your next career move.' : 'Your next chapter is right where you left it.'}</p><AccessStatus/>
 {account ? <><p role="status">{loadError}</p><button className="btn ghost" onClick={reload}>Retry profile</button><button className="btn ghost" onClick={signOut}>Sign out</button></> : verification ? <VerificationForm showSpamHint={intent === 'register'}/> : loading || !mode ? <p role="status">Checking account access…</p> : !configError && <>
 {process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1' && mode === 'local_test' && <p className="access-note">Development mode · use a test email and password. Verification messages appear in your local test inbox.</p>}
 {!nonce && !error && <p role="status">Preparing secure access…</p>}
 {newHere && <p className="access-new" role="status"><strong>You’re new here.</strong> {newHere !== 'email' ? `Choose Continue with ${newHere} again to create an account.` : 'No account uses this email yet. Choose a password to create one.'}</p>}
 <form onSubmit={submit} className="access-form">
 {process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1' && mode === 'local_test' && intent === 'login' && accounts.length > 0 && <><label htmlFor="local-account">Choose your development account (optional)</label><select id="local-account" value="" disabled={busy} onChange={e => { const choice=accounts.find(a=>a.id===e.target.value); if(choice) setEmail(choice.email); }}><option value="">Prefill an email</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {a.email}</option>)}</select></>}
 {intent === 'register' ? <div className="access-pair">{nameField}{emailField}</div> : emailField}
 {intent === 'register' ? <><div className="access-pair">{passwordField}{confirmField}</div><PasswordRules password={password}/>{mismatch && <p className="access-mismatch" role="status">Passwords don’t match.</p>}</> : passwordField}
 {intent === 'register' && <><LegalConsent value={consent} onChange={setConsent} marketing={{ checked: marketing, onChange: setMarketing }} disabled={busy}/></>}
 {error && <div role="alert"><p className="error">{error}</p>{accountExists && <Link className="text-link small" href="/login" onClick={() => { pendingEmail = { email, destination: '/login', expires: Date.now() + 60_000 }; cancelAccess(); }}>Sign in instead</Link>}{!nonce && <button type="button" className="btn ghost sm" onClick={() => setRevision(n => n + 1)}>Try again</button>}</div>}
 <button className="btn pri" disabled={busy || !nonce || !email || password.length < 8 || (intent === 'register' && (!meetsPasswordRules(password) || password !== confirm || !consented))}>{busy ? 'Please wait…' : intent === 'register' ? 'Create account' : 'Sign in'}</button></form>
 {(googleEnabled || linkedinEnabled) && nonce && <div className="access-providers">
  <p className="access-or"><span>or continue with</span></p>
  <div className="access-provider-row">
  {googleEnabled && <GoogleSignIn key={nonce} nonce={nonce} onCredential={credential => { void finish('Google', credential); }}/>}
  {linkedinEnabled && <button type="button" className="btn access-linkedin" disabled={busy} onClick={() => void finish('LinkedIn')}><LinkedInIcon/>Continue with LinkedIn</button>}
  </div>
 </div>}
 {busy && <div className="access-wait" role="status"><span className="access-wait-dot" aria-hidden="true"/><span className="access-wait-text"><strong>{waiting ? 'Waiting for LinkedIn…' : 'Finishing account access…'}</strong>{waiting && <small>Complete sign-in in the LinkedIn window.</small>}</span>{waiting && <button type="button" className="btn ghost" aria-label="Cancel LinkedIn sign-in" onClick={() => popup.current?.abort()}>Cancel</button>}</div>}
 <p className="small access-switch">{intent === 'register' ? 'Already have an account?' : 'New to elo?'} <Link className="text-link" href={intent === 'register' ? '/login' : '/register'}>{intent === 'register' ? 'Sign in' : 'Create account'}</Link></p></>}
 </AccessFrame>;
}
function VerificationForm({ showSpamHint }: { showSpamHint: boolean }) {
 const { verification, verifyEmail, resendVerification, cancelAccess }=useProfile();
 const [code,setCode]=useState(''); const [error,setError]=useState(''); const [message,setMessage]=useState(''); const [busy,setBusy]=useState(false); const [clock,setClock]=useState(Date.now()); const locked=useRef(false);
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[]);
 if(!verification)return null;
 const seconds=Math.max(0,Math.ceil((Date.parse(verification.resend_at)-clock)/1000));
 const expired=Date.parse(verification.expires_at)<=clock;
 async function verify(event:FormEvent) {event.preventDefault();if(locked.current)return;locked.current=true;setBusy(true);setError('');setMessage('');try{await verifyEmail(code);}catch(e){setError(e instanceof ApiError && e.status === 409 ? e.message : accessErrorText(e, 'That code didn’t work. Try again.'));}finally{locked.current=false;setBusy(false);}}
 async function resend(){if(locked.current)return;locked.current=true;setBusy(true);setError('');setMessage('');try{const sent = await resendVerification();if(sent){setCode('');setMessage('A new code was sent. Use the latest email.');}}catch(e){setError(e instanceof ApiError && e.status === 409 ? e.message : accessErrorText(e, 'We couldn’t send another code right now. Try again.'));}finally{locked.current=false;setBusy(false);}}
 return <><p>We sent a six-digit code to <strong>{verification.masked_email}</strong>.</p><form className="access-form" onSubmit={verify}>
 {showSpamHint && <p className="small">No code in your inbox? Check your spam folder.</p>}
 <label htmlFor="verification-code">Verification code</label><input id="verification-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))} required disabled={busy}/>
 <p className="small">{expired ? 'This code has expired. Request another code.' : 'Your code is valid for 10 minutes.'}</p>
 <button className="btn pri" disabled={busy||code.length!==6||expired}>{busy?'Please wait…':'Verify email'}</button></form>
 <button type="button" className="btn ghost access-resend" disabled={busy||seconds>0} onClick={()=>void resend()}>{seconds>0?`Resend code in ${seconds}s`:'Resend code'}</button>
 {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status" className="success">{message}</p>}
 <p className="small access-switch"><Link href="/login" className="text-link" onClick={cancelAccess}>Cancel and sign in again</Link></p></>;
}
