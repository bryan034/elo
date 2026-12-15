"use client";
import { useEffect, useRef, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { deleteAccount } from '@/lib/api/account';
import { errorText } from '@/lib/errors';

function DeleteAccountDialog({ premium, paid, token, onDeleted, onClose }: {
 premium: boolean; paid: boolean; token: string; onDeleted: (feedbackToken: string) => void; onClose: () => void;
}) {
 const dialog = useRef<HTMLDialogElement>(null);
 const [typed, setTyped] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
 async function confirm() {
  setBusy(true); setError('');
  try { onDeleted((await deleteAccount(token)).feedback_token); }
  catch (reason) { setError(errorText(reason, 'We couldn’t delete your account. Try again.')); setBusy(false); }
 }
 return <dialog ref={dialog} className="premium-dialog cancel-plan-dialog delete-account-dialog" aria-labelledby="delete-account-title"
   aria-describedby="delete-account-description" onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
  <h2 id="delete-account-title">Delete your account?</h2>
  <div id="delete-account-description">
   <p className="premium-dialog-sub">This permanently deletes:</p>
   <ul>
    <li>Your profile and sign-in</li>
    <li>CVs, career goal and chats</li>
    <li>Evaluations, roadmaps and study progress</li>
    <li>Job applications, coffee chats and messages</li>
   </ul>
   <p><strong>Nothing can be recovered.</strong> Events already added to your own calendar stay there.</p>
  </div>
  {premium && <p className="delete-account-warning">{paid
   ? 'Premium ends immediately. You won’t be charged again, and remaining time and extra weeks aren’t refunded.'
   : 'You’ll lose your Premium access and any extra weeks.'}</p>}
  {error && <p className="delete-account-error" role="alert">{error}</p>}
  <form onSubmit={event => { event.preventDefault(); if (typed === 'DELETE' && !busy) void confirm(); }}>
   <label><span>Type <strong>DELETE</strong> to confirm</span>
    <input value={typed} onChange={event => setTyped(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} />
   </label>
   <div className="premium-dialog-actions">
    <button type="submit" className="delete-account-confirm" disabled={typed !== 'DELETE' || busy}>{busy ? 'Deleting…' : error ? 'Try again' : 'Delete forever'}</button>
    <button type="button" className="premium-dialog-upgrade" autoFocus disabled={busy} onClick={onClose}>Keep my account</button>
   </div>
  </form>
 </dialog>;
}

export function DeleteAccountLink({ className }: { className?: string }) {
 const { account, token, paymentsEnabled, forgetDeletedAccount } = useProfile();
 const [open, setOpen] = useState(false);
 if (!account || !token) return null;
 return <>
  <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>Delete account</button>
  {open && <DeleteAccountDialog premium={account.account_type === 'premium'} paid={paymentsEnabled !== false} token={token}
   onDeleted={forgetDeletedAccount} onClose={() => setOpen(false)} />}
 </>;
}

export function DeleteAccount() {
 const { account, token, paymentsEnabled, forgetDeletedAccount } = useProfile();
 const [open, setOpen] = useState(false);
 if (!account || !token) return null;
 return <section className="card delete-account" aria-labelledby="delete-account-heading">
  <div className="settings-card-copy">
   <h2 id="delete-account-heading">Delete account</h2>
   <p>Permanently deletes your account and everything in it. This can’t be undone.</p>
  </div>
  <button type="button" className="btn ghost delete-account-open" onClick={() => setOpen(true)}>Delete account</button>
  {open && <DeleteAccountDialog premium={account.account_type === 'premium'} paid={paymentsEnabled !== false} token={token}
   onDeleted={forgetDeletedAccount} onClose={() => setOpen(false)} />}
 </section>;
}
