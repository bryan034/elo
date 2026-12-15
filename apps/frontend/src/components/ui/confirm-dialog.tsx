"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

export type ConfirmOptions = {
 title: string;
 body?: string;
 confirmLabel: string;
 cancelLabel: string;
 tone?: 'danger' | 'default';
};

type ConfirmDialogProps = ConfirmOptions & {
 onConfirm: () => void;
 onCancel: () => void;
 children?: ReactNode;
 confirmDisabled?: boolean;
 busy?: boolean;
 error?: string;
};

const FOCUSABLE = 'button:not(:disabled),input:not(:disabled),a[href]';

export function ConfirmDialog({ title, body, confirmLabel, cancelLabel, tone = 'default', children, confirmDisabled, busy, error, onConfirm, onCancel }: ConfirmDialogProps) {
 const titleId = useId();
 const bodyId = useId();
 const cancel = useRef<HTMLButtonElement>(null);
 const confirm = useRef<HTMLButtonElement>(null);
 const returnTo = useRef<HTMLElement | null>(null);
 useEffect(() => {
  if (document.activeElement instanceof HTMLElement) returnTo.current = document.activeElement;
  (tone === 'danger' ? cancel : confirm).current?.focus();
  return () => {
   if (returnTo.current?.isConnected) returnTo.current.focus();
  };
 }, [tone]);
 return <div className="confirm-dialog-veil" onClick={event => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
  <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={body ? bodyId : undefined}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onCancel(); }
    if (event.key === 'Tab') {
     const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
     if (!stops.length) return;
     event.preventDefault();
     const at = stops.indexOf(document.activeElement as HTMLElement);
     const step = event.shiftKey ? -1 : 1;
     stops[(at + step + stops.length) % stops.length].focus();
    }
   }}>
   <h2 id={titleId}>{title}</h2>
   {body && <p id={bodyId}>{body}</p>}
   {children}
   {error && <p className="confirm-dialog-error" role="alert">{error}</p>}
   <div className="confirm-dialog-actions">
    <button ref={cancel} type="button" className="confirm-dialog-cancel" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
    <button ref={confirm} type="button" className={`confirm-dialog-confirm${tone === 'danger' ? ' danger' : ''}`} disabled={confirmDisabled || busy} onClick={onConfirm}>{confirmLabel}</button>
   </div>
  </div>
 </div>;
}

/** Returns a promise-based `confirm` and the `dialog` node that must be rendered once by the caller. */
export function useConfirm(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode } {
 const [options, setOptions] = useState<ConfirmOptions | null>(null);
 const pending = useRef<((value: boolean) => void) | null>(null);
 const settle = useCallback((value: boolean) => {
  pending.current?.(value);
  pending.current = null;
  setOptions(null);
 }, []);
 const confirm = useCallback((next: ConfirmOptions) => new Promise<boolean>(resolve => {
  pending.current?.(false);
  pending.current = resolve;
  setOptions(next);
 }), []);
 useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
 const dialog = options ? <ConfirmDialog {...options} onConfirm={() => settle(true)} onCancel={() => settle(false)} /> : null;
 return { confirm, dialog };
}
