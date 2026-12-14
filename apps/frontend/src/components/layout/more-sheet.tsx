'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Cross } from '@/components/ui/premium-plans';

export function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
 const titleId = useId();
 const sheet = useRef<HTMLDivElement>(null);
 const close = useRef<HTMLButtonElement>(null);
 useEffect(() => close.current?.focus(), []);
 return <div className="workspace-more-veil" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
  <div ref={sheet} className="workspace-more-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}
   onClick={event => { if ((event.target as HTMLElement).closest('a')) onClose(); }}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(sheet.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []);
    if (!focusable.length) return;
    event.preventDefault();
    const index = focusable.indexOf(document.activeElement as HTMLElement);
    focusable[(index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length].focus();
   }}>
   <div className="workspace-more-head">
    <h2 id={titleId}>More</h2>
    <button ref={close} type="button" className="workspace-more-close" aria-label="Close" onClick={onClose}><Cross /></button>
   </div>
   {children}
  </div>
 </div>;
}
