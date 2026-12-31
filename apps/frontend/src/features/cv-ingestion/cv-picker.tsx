"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { cvApi, CvApiError } from '@/lib/api/cv';
import { useBanner } from '@/components/ui/banner';
import { errorText } from '@/lib/errors';
import type { CvDetail, CvSummary } from './types';

const nameOf = (cv: CvSummary) => cv.display_name ?? cv.file_name;
const reviewed = (cv: CvSummary) => cv.profile_reviewed_effective_version === cv.effective_version;
const reviewState = (cv: CvSummary) => cv.status === 'failed' ? 'Processing failed' : cv.status !== 'ready' ? 'Processing' : reviewed(cv) ? 'Reviewed' : 'Review not finished';
function uploadedOn(value: string) {
 const date = new Date(value);
 if (Number.isNaN(date.getTime())) return value;
 const year = (when: Date) => when.toLocaleDateString('en-GB', { year: 'numeric', timeZone: 'Asia/Singapore' });
 return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year(date) === year(new Date()) ? {} : { year: 'numeric' }), timeZone: 'Asia/Singapore' });
}

function FileTile({ cv, small = false }: { cv: CvSummary; small?: boolean }) {
 return <span className={`cv-pick-tile${small ? ' sm' : ''}`} aria-hidden="true">{cv.file_type.toUpperCase()}</span>;
}

function CurrentCv({ cv, active }: { cv: CvSummary; active: boolean }) {
 return <>
  <FileTile cv={cv}/>
  <span className="cv-pick-text">
   <span className="cv-pick-name">{nameOf(cv)}</span>
   <span className="cv-pick-meta">{active && <i className="cv-pick-dot" aria-hidden="true"/>}{[active ? 'Active' : null, reviewState(cv), `Uploaded ${uploadedOn(cv.created_at)}`, cv.display_name && cv.display_name !== cv.file_name ? cv.file_name : null].filter(Boolean).join(' · ')}</span>
  </span>
 </>;
}

function DownloadOriginal({ cv, token, busy }: { cv: CvSummary; token: string; busy: boolean }) {
 const [state, setState] = useState<'idle' | 'loading' | 'missing' | 'failed'>('idle');
 const pending = useRef<AbortController | null>(null);
 useEffect(() => () => pending.current?.abort(), []);
 async function download() {
  const controller = new AbortController();
  pending.current = controller;
  setState('loading');
  try {
   const file = await cvApi.download(cv.id, cv.file_type, token, controller.signal);
   if (controller.signal.aborted) return;
   const link = document.createElement('a');
   link.href = URL.createObjectURL(file);
   link.download = `CV.${cv.file_type}`;
   try { link.click(); }
   finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
   setState('idle');
  } catch (cause) {
   if (!controller.signal.aborted) setState(cause instanceof CvApiError && cause.status === 404 ? 'missing' : 'failed');
  }
 }
 if (state === 'missing') return <span role="status" className="cv-pick-note">Original file unavailable</span>;
 return <>
  <button type="button" disabled={busy || state === 'loading'} onClick={download}>{state === 'loading' ? 'Downloading…' : 'Download CV'}</button>
  {state === 'failed' && <span role="alert" className="cv-error">Couldn’t download this CV. Try again.</span>}
 </>;
}

function RenameForm({ cv, token, saved, refresh, close }: { cv: CvSummary; token: string; saved: (cv: CvDetail) => void; refresh: () => Promise<void>; close: () => void }) {
 const [, show] = useBanner();
 const [title, setTitle] = useState(nameOf(cv)), [saving, setSaving] = useState(false), [error, setError] = useState('');
 const controller = useRef(new AbortController()), pending = useRef<{ title: string; version: number; id: string } | null>(null);
 useEffect(() => { if (controller.current.signal.aborted) controller.current = new AbortController(); return () => controller.current.abort(); }, []);
 async function rename(event: FormEvent) {
  event.preventDefault(); const value = title.trim(); if (!value || saving) return;
  if (pending.current?.title !== value) pending.current = { title: value, version: cv.version, id: crypto.randomUUID() };
  const request = pending.current; setSaving(true); setError('');
  try { const result = await cvApi.rename(cv.id, { display_name: request.title, expected_version: request.version, mutation_id: request.id }, token, controller.current.signal); if (controller.current.signal.aborted) return; saved(result); show('CV title saved'); pending.current = null; close(); }
  catch (cause) { if (controller.current.signal.aborted) return; setError(errorText(cause, 'Could not rename this CV. Try again.')); if (cause instanceof CvApiError && cause.status === 409) { pending.current = null; await refresh(); } }
  finally { if (!controller.current.signal.aborted) setSaving(false); }
 }
 return <form className="cv-rename-form" onSubmit={rename}>
  <label>CV title<input autoFocus maxLength={200} required value={title} disabled={saving} onChange={event => setTitle(event.target.value)}/></label>
  <div className="row"><button aria-busy={saving} className="btn pri sm" disabled={saving || !title.trim()}>Save title</button><button type="button" className="btn ghost sm" disabled={saving} onClick={close}>Cancel</button></div>
  {error && <p role="alert" className="cv-error">{error}</p>}
 </form>;
}

type Props = {
 cvs: CvSummary[]; activeId: string | null; shownId: string | null; busy: boolean; token: string;
 preview: (id: string) => void; makeActive: (id: string) => void; review: (cv: CvSummary) => void; results: (id: string) => void; remove: (cv: CvSummary) => void;
 saved: (cv: CvDetail) => void; refresh: () => Promise<void>;
 more?: { load: () => void; loading: boolean } | null;
};

export function CvPicker({ cvs, activeId, shownId, busy, token, preview, makeActive, review, results, remove, saved, refresh, more }: Props) {
 const newest = (list: CvSummary[]) => [...list].sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
 const shown = cvs.find(cv => cv.id === shownId) ?? cvs.find(cv => cv.id === activeId) ?? newest(cvs)[0] ?? null;
 const [open, setOpen] = useState(false), [renaming, setRenaming] = useState<string | null>(null);
 const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLUListElement>(null);
 const menuId = useId();
 const choosable = cvs.length > 1 || Boolean(more);
 const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? []);
 useEffect(() => {
  if (!open) return;
  const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
  const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { setOpen(false); trigger.current?.focus(); } };
  document.addEventListener('pointerdown', away);
  document.addEventListener('keydown', escape);
  return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
 }, [open]);
 useEffect(() => {
  if (open) menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
 }, [open]);
 if (!shown) return null;
 function close() { setOpen(false); trigger.current?.focus(); }
 function moveFocus(event: KeyboardEvent) {
  const items = menuItems(), index = items.indexOf(document.activeElement as HTMLElement);
  const target = event.key === 'ArrowDown' ? items[(index + 1) % items.length] : event.key === 'ArrowUp' ? items[(index - 1 + items.length) % items.length]
   : event.key === 'Home' ? items[0] : event.key === 'End' ? items[items.length - 1] : null;
  if (target) { event.preventDefault(); target.focus(); }
  else if (event.key === 'Escape') { event.preventDefault(); close(); }
  else if (event.key === 'Tab') setOpen(false);
 }
 const sorted = newest(cvs);
 const isActive = (cv: CvSummary) => cv.id === activeId;
 return <div className={`cv-pick${open ? ' is-open' : ''}`} ref={root} data-shown-cv={shown.id} data-active-cv={activeId ?? undefined}>
  <p className="cv-pick-label"><span>CV shown</span><span>{cvs.length}{more ? '+' : ''} saved {cvs.length === 1 && !more ? 'CV' : 'CVs'}</span></p>
  {choosable ? <div className="cv-pick-anchor">
   <button type="button" ref={trigger} className="cv-pick-trigger" data-analytics="Switch CV" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
    onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } else if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); } }}>
    <CurrentCv cv={shown} active={isActive(shown)}/>
    <span className="cv-pick-switch">Switch CV<svg className="cv-pick-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg></span>
   </button>
   {open && <ul className="cv-pick-menu" id={menuId} role="menu" aria-label="Saved CVs" ref={menu} onKeyDown={moveFocus}>
    {sorted.map(cv => <li key={cv.id} role="none" className={cv.id === shown.id ? 'is-shown' : undefined}>
     <button type="button" role="menuitemradio" aria-checked={cv.id === shown.id} tabIndex={-1} className="cv-pick-option" data-analytics="Show saved CV" data-cv-id={cv.id} onClick={() => { close(); if (cv.id !== shown.id) preview(cv.id); }}>
      <FileTile cv={cv} small/>
      <span className="cv-pick-text"><span className="cv-pick-name">{nameOf(cv)}</span><span className="cv-pick-meta">Uploaded {uploadedOn(cv.created_at)} · {isActive(cv) ? 'Active' : reviewState(cv)}</span></span>
      {cv.id === shown.id && <span className="cv-pick-tick" aria-hidden="true">✓</span>}
     </button>
     {!isActive(cv) && cv.status === 'ready' && <button type="button" role="menuitem" tabIndex={-1} className="cv-pick-make" disabled={busy} aria-label={`Make active: ${nameOf(cv)}`} onClick={() => { close(); makeActive(cv.id); }}>Make active</button>}
    </li>)}
    {more && <li role="none"><button type="button" role="menuitem" tabIndex={-1} className="cv-pick-more" disabled={more.loading} onClick={more.load}>{more.loading ? 'Loading older CVs…' : 'Show more saved CVs'}</button></li>}
   </ul>}
  </div> : <div className="cv-pick-current"><CurrentCv cv={shown} active={isActive(shown)}/></div>}
  {renaming === shown.id ? <RenameForm key={shown.id} cv={shown} token={token} saved={saved} refresh={refresh} close={() => setRenaming(null)}/> : <div className="cv-pick-links">
   {shown.status === 'ready' ? <>
    <button type="button" disabled={busy} onClick={() => results(shown.id)}>View details</button>
    <button type="button" disabled={busy} onClick={() => review(shown)}>{reviewed(shown) ? 'Refine CV' : 'Review CV'}</button>
    {!isActive(shown) && <button type="button" disabled={busy} onClick={() => makeActive(shown.id)}>Make active</button>}
   </> : <button type="button" disabled={busy} onClick={() => review(shown)}>View processing status</button>}
   {shown.source_available && <DownloadOriginal key={shown.id} cv={shown} token={token} busy={busy}/>}
   <button type="button" disabled={busy} onClick={() => setRenaming(shown.id)}>Rename</button>
   <button type="button" className="is-danger" disabled={busy} onClick={() => remove(shown)}>Delete CV</button>
  </div>}
  {!shown.source_available && <p className="cv-pick-note">Original file unavailable</p>}
  {shown.error && <p className="cv-pick-note">{shown.error.message}</p>}
 </div>;
}
