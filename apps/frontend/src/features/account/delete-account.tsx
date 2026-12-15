"use client";
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useProfile } from '@/features/profile/profile-provider';
import { deleteAccount } from '@/lib/api/account';
import { errorText } from '@/lib/errors';

function DeleteAccountDialog({ premium, paid, token, onDeleted, onClose }: {
 premium: boolean; paid: boolean; token: string; onDeleted: (feedbackToken: string) => void; onClose: () => void;
}) {
 const [typed, setTyped] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const ready = typed === 'DELETE';
 async function confirm() {
  if (!ready || busy) return;
  setBusy(true); setError('');
  try { onDeleted((await deleteAccount(token)).feedback_token); }
  catch (reason) { setError(errorText(reason, 'We couldn’t delete your account. Try again.')); setBusy(false); }
 }
 return <ConfirmDialog tone="danger" title="Delete your account?" body="This permanently deletes:"
  confirmLabel={busy ? 'Deleting…' : error ? 'Try again' : 'Delete forever'} cancelLabel="Keep my account"
  confirmDisabled={!ready} busy={busy} error={error} onConfirm={() => void confirm()} onCancel={onClose}>
  <ul className="confirm-dialog-list">
   <li>Your profile and sign-in</li>
   <li>CVs, career goal and chats</li>
   <li>Evaluations, roadmaps and study progress</li>
   <li>Job applications, coffee chats and messages</li>
  </ul>
  <p className="confirm-dialog-note"><strong>Nothing can be recovered.</strong> Events already added to your own calendar stay there.</p>
  {premium && <p className="confirm-dialog-note warn">{paid
   ? 'Premium ends immediately. You won’t be charged again, and remaining time and extra weeks aren’t refunded.'
   : 'You’ll lose your Premium access and any extra weeks.'}</p>}
  <label className="confirm-dialog-field"><span>Type <strong>DELETE</strong> to confirm</span>
   <input value={typed} onChange={event => setTyped(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void confirm(); } }}
    autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} />
  </label>
 </ConfirmDialog>;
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
