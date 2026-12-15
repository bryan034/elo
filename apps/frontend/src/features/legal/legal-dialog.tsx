'use client';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Cross } from '@/components/ui/premium-plans';
import { useProfile } from '@/features/profile/profile-provider';
import { legalDocuments, type LegalDocumentId } from './documents';
import { LegalDocument, LegalVersionLine } from './legal-document';
import '@/styles/legal.css';

export function LegalDialog({ doc, onClose }: { doc: LegalDocumentId; onClose: () => void }) {
 const { legalVersions } = useProfile();
 const titleId = useId();
 const dialog = useRef<HTMLDivElement>(null);
 const close = useRef<HTMLButtonElement>(null);
 useEffect(() => {
  const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  close.current?.focus();
  return () => returnTo?.focus();
 }, []);
 const { title } = legalDocuments[doc];
 return createPortal(<div className="legal-dialog-veil">
  <div ref={dialog} className="legal-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]') ?? []);
    if (!focusable.length) return;
    event.preventDefault();
    const index = focusable.indexOf(document.activeElement as HTMLElement);
    const next = index < 0 ? (event.shiftKey ? focusable.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
    focusable[next].focus();
   }}>
   <header className="legal-dialog-head">
    <div>
     <div className="legal-title"><h2 id={titleId}>{title}</h2><span className="legal-beta">Beta</span></div>
     <LegalVersionLine version={legalVersions?.[`${doc}_version`]}/>
    </div>
    <button ref={close} type="button" className="legal-dialog-close" aria-label="Close" onClick={onClose}><Cross/></button>
   </header>
   <div className="legal-dialog-body" tabIndex={0} role="region" aria-label={`${title} text`}><LegalDocument doc={doc} heading="h3"/></div>
   <footer className="legal-dialog-foot">
    <a className="legal-link" href={`/${doc}`} target="_blank" rel="noopener noreferrer">Open full page <span aria-hidden="true">↗</span></a>
    <button type="button" className="btn pri" onClick={onClose}>Done</button>
   </footer>
  </div>
 </div>, document.body);
}
