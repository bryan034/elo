"use client";
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { eventInvitation } from '@/lib/event-links';
import { useRef, useState, type FormEvent } from 'react';
import { requestPasswordCode, resetPassword } from '@/lib/api/account';
import { AccessFrame, accessErrorText } from './access-screen';
import { meetsPasswordRules, PasswordRules } from './password-rules';

export function PasswordRecovery() {
 const query = eventInvitation(useSearchParams().get('event'))?.query ?? '';
 const [email, setEmail] = useState('');
 const [challenge, setChallenge] = useState('');
 const [code, setCode] = useState('');
 const [password, setPassword] = useState('');
 const [message, setMessage] = useState('');
 const [error, setError] = useState('');
 const [busy, setBusy] = useState(false);
 const [done, setDone] = useState(false);
 const locked = useRef(false);
 async function submit(event: FormEvent) {
  event.preventDefault();
  if (locked.current) return;
  locked.current = true; setBusy(true); setError('');
  try {
   if (challenge) {
    await resetPassword(challenge, code, password);
    setPassword(''); setCode(''); setChallenge(''); setDone(true);
    setMessage('Your password has been reset. Sign in with your new password.');
   } else {
    const receipt = await requestPasswordCode(email);
    setChallenge(receipt.challenge_id); setMessage(receipt.message);
   }
  } catch (e) { setError(accessErrorText(e, challenge ? 'We couldn’t reset your password. Try again.' : 'We couldn’t send a reset code right now. Try again.')); }
  finally { locked.current = false; setBusy(false); }
 }
 return <AccessFrame><p className="k">Account recovery</p><h2>{done ? 'Password reset.' : 'Forgot your password?'}</h2>
 <p className="muted">{challenge ? 'Enter the six-digit code from your email (check your spam folder if you don’t see it) and choose a new password. The code expires in 10 minutes.' : !done ? 'Enter your account’s email address to receive a password reset code.' : 'Your saved details are ready when you sign in.'}</p>
 {message && <p role="status">{message}</p>}
 {!done && <form className="access-form" onSubmit={submit}>
 {!challenge ? <><label htmlFor="reset-email">Email address</label><input id="reset-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} required disabled={busy}/></> : <>
 <label htmlFor="reset-code">Reset code</label><input id="reset-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g, ''))} required disabled={busy}/>
 <label htmlFor="reset-password">New password</label><input id="reset-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/>
 <p className="small">Your password needs:</p><PasswordRules password={password}/></>}
 <button className="btn pri" disabled={busy || (!!challenge && !meetsPasswordRules(password))}>{busy ? 'Please wait…' : challenge ? 'Reset password' : 'Send reset code'}</button>
 </form>}
 {error && <p className="error" role="alert">{error}</p>}
 {challenge && <button className="btn ghost" disabled={busy} onClick={()=>{setChallenge('');setCode('');setPassword('');setMessage('');setError('');}}>Request another code or change email</button>}
 <p className="small access-switch"><Link className="text-link" href={'/login'+query}>Back to sign in</Link></p></AccessFrame>;
}
