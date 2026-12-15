"use client";
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { BrandLogo } from '@/components/ui/brand-logo';
import { FEEDBACK_LIMIT, GOODBYE_TOKEN, sendAccountFeedback } from '@/lib/api/account';
import { errorText } from '@/lib/errors';
import '@/styles/goodbye.css';

export function Goodbye() {
 const [token, setToken] = useState<string | null>(null);
 const [feedback, setFeedback] = useState('');
 const [busy, setBusy] = useState(false);
 const [sent, setSent] = useState(false);
 const [error, setError] = useState('');
 useEffect(() => { setToken(sessionStorage.getItem(GOODBYE_TOKEN)); }, []);
 function close() { sessionStorage.removeItem(GOODBYE_TOKEN); setToken(null); }
 async function send(event: FormEvent) {
  event.preventDefault();
  if (!token || !feedback.trim()) return;
  setBusy(true); setError('');
  try { await sendAccountFeedback(token, feedback.trim()); setSent(true); close(); }
  catch (reason) { setError(errorText(reason, 'We couldn’t send your feedback. Try again.')); }
  finally { setBusy(false); }
 }
 return <div className="goodbye">
  <header><Link href="/" className="brand" aria-label="Elo home"><BrandLogo/></Link></header>
  <main>
   <Image className="goodbye-pip" src="/brand/pip-the-sprout.svg?pose=thank-you#thank-you" alt="Pip holding a thank you sign" width={200} height={200} unoptimized draggable={false}/>
   <h1>Thanks for using elo!</h1>
   {token ? <>
    <p>Your account and information have been deleted.</p>
    <form className="card goodbye-feedback" onSubmit={send}>
     <h2 id="goodbye-feedback-title">Any feedback for us?</h2>
     <p id="goodbye-feedback-note">What made you leave, or what could be better? We keep your feedback with your old account ID, how long you had the account and whether you had Premium. Please don’t include personal details.</p>
     <textarea value={feedback} onChange={event => setFeedback(event.target.value)} maxLength={FEEDBACK_LIMIT} rows={4} placeholder="Optional" aria-labelledby="goodbye-feedback-title" aria-describedby="goodbye-feedback-note"/>
     {error && <p className="goodbye-error" role="alert">{error}</p>}
     <div>
      <button type="button" className="btn ghost" disabled={busy} onClick={close}>Skip</button>
      <button type="submit" className="btn pri" disabled={busy || !feedback.trim()}>{busy ? 'Sending…' : 'Send feedback'}</button>
     </div>
    </form>
   </> : <>
    <p role="status">{sent ? 'Thanks for your feedback. All the best with your career.' : 'All the best with your career.'}</p>
    <Link href="/" className="btn pri">Back to home</Link>
   </>}
  </main>
 </div>;
}
