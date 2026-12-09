"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

export type ConfirmOptions = {
 title: string;
 body?: string;
 confirmLabel: string;
 cancelLabel: string;
 tone?: 'danger' | 'default';
};

type ConfirmDialogProps = ConfirmOptions & { onConfirm: () => void; onCancel: () => void };

export function ConfirmDialog({ title, body, confirmLabel, cancelLabel, tone = 'default', onConfirm, onCancel }: ConfirmDialogProps) {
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
 return <div className="confirm-dialog-veil" onClick={event => { if (event.target === event.currentTarget) onCancel(); }}>
  <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={body ? bodyId : undefined}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); }
    if (event.key === 'Tab') {
     event.preventDefault();
     const next = document.activeElement === cancel.current ? confirm.current : cancel.current;
     next?.focus();
    }
   }}>
   <h2 id={titleId}>{title}</h2>
   {body && <p id={bodyId}>{body}</p>}
   <div className="confirm-dialog-actions">
    <button ref={cancel} type="button" className="confirm-dialog-cancel" onClick={onCancel}>{cancelLabel}</button>
    <button ref={confirm} type="button" className={`confirm-dialog-confirm${tone === 'danger' ? ' danger' : ''}`} onClick={onConfirm}>{confirmLabel}</button>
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
