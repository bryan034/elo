"use client";
import { useEffect, useRef } from 'react';
import '@/styles/settings.css';

type Props = { date: string; busy: boolean; error: string; onConfirm: () => void; onClose: () => void };

export function CancelPlanDialog({ date, busy, error, onConfirm, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="premium-dialog cancel-plan-dialog" aria-labelledby="cancel-plan-title"
    aria-describedby="cancel-plan-description" onClose={onClose}>
    <h2 id="cancel-plan-title">Cancel Premium?</h2>
    <p id="cancel-plan-description" className="premium-dialog-sub">You keep every Premium feature until {date}. After that you move to Free, and you won’t be charged again.</p>
    {error && <p role="alert">{error}</p>}
    <div className="premium-dialog-actions">
      <button type="button" className="premium-dialog-later" disabled={busy} onClick={onConfirm}>{busy ? 'Cancelling…' : 'Cancel plan'}</button>
      <button type="button" className="premium-dialog-upgrade" autoFocus onClick={onClose}>Keep Premium</button>
    </div>
  </dialog>;
}
