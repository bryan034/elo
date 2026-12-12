"use client";
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';

export type UnretrievedSection = { title: string; items: string[] };

const SEEN_PREFIX = 'elo:unretrieved-seen:';

function seen(key: string) {
 try { return window.localStorage.getItem(SEEN_PREFIX + key) === '1'; } catch { return false; }
}

function remember(key: string) {
 try { window.localStorage.setItem(SEEN_PREFIX + key, '1'); } catch { return; }
}

/** Opens once per `runKey` when a finished run reports information it could not retrieve, and never again for that run once shown. */
export function useUnretrievedNotice(runKey: string | null | undefined, sections: UnretrievedSection[]) {
 return useRunNotice(runKey, sections.some(section => section.items.length > 0));
}

export function useRunNotice(runKey: string | null | undefined, ready = true) {
 const [open, setOpen] = useState<string | null>(null);
 useEffect(() => {
  if (!runKey || !ready || open === runKey || seen(runKey)) return;
  remember(runKey);
  setOpen(runKey);
 }, [runKey, ready, open]);
 const dismiss = () => setOpen(null);
 return { open: !!open && open === runKey, dismiss };
}

export function UnretrievedDialog({ event, sections, onClose, title = 'Pip missed out these fields!', description }: { event: string; sections: UnretrievedSection[]; onClose: () => void; title?: string; description?: string }) {
 const filled = sections.filter(section => section.items.length > 0);
 if (!filled.length) return null;
 return <PipNoticeDialog title={title} description={description ?? <>Pip was unable to retrieve the following information while extracting <strong>{event}</strong>. Everything else has been saved!</>} onClose={onClose}>
  {filled.map(section => <section key={section.title} className="unretrieved-dialog-section" aria-label={section.title}>
   <h3>{section.title}</h3>
   <ul>{section.items.map(item => <li key={item}>{item}</li>)}</ul>
  </section>)}
 </PipNoticeDialog>;
}

export function PipNoticeDialog({ title, description, onClose, children }: { title: string; description: ReactNode; onClose: () => void; children?: ReactNode }) {
 const close = useRef<HTMLButtonElement>(null);
 const returnTo = useRef<HTMLElement | null>(null);
 useEffect(() => {
  if (document.activeElement instanceof HTMLElement) returnTo.current = document.activeElement;
  close.current?.focus();
  return () => returnTo.current?.focus();
 }, []);
 return <div className="unretrieved-dialog-veil" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
  <div className="unretrieved-dialog" role="dialog" aria-modal="true" aria-labelledby="unretrieved-dialog-title" aria-describedby="unretrieved-dialog-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    if (event.key === 'Tab') { event.preventDefault(); close.current?.focus(); }
   }}>
   <Image className="unretrieved-dialog-pip" src="/brand/pip-the-sprout.svg?pose=gentle-wave#gentle-wave" alt="" width={64} height={64} unoptimized draggable={false} />
   <h2 id="unretrieved-dialog-title">{title}</h2>
   <p id="unretrieved-dialog-description">{description}</p>
   {children}
   <div className="unretrieved-dialog-actions">
    <button ref={close} type="button" className="unretrieved-dialog-ok" onClick={onClose}>Got it</button>
   </div>
  </div>
 </div>;
}
