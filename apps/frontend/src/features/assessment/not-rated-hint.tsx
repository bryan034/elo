"use client";
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';

export function NotRatedHint({ skill, ratingKey }: { skill: string; ratingKey: string }) {
 const [open, setOpen] = useState(false), id = useId();
 const button = useRef<HTMLButtonElement>(null);
 const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 useEffect(() => () => clearTimeout(closeTimer.current), []);
 function show() {
  clearTimeout(closeTimer.current);
  setOpen(true);
 }
 return <span className="ws-rate-hint" onMouseEnter={show}
  onMouseLeave={event => {
   if (!event.currentTarget.contains(document.activeElement)) closeTimer.current = setTimeout(() => setOpen(false), 120);
  }}
  onFocus={show}
  onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
  onKeyDown={event => { if (event.key === 'Escape' && open) { button.current?.focus(); setOpen(false); } }}>
  <button ref={button} type="button" className="ws-info" aria-label={`Why ${skill} isn’t rated`} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
   <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 11v6M12 7.5v.01"/></svg>
  </button>
  {open && <span id={id} role="tooltip" className="ws-rate-pop">
   Pip didn’t find enough in your CV to rate this yet.
   <Link className="ws-mini solid" href={`/cv?rate=${encodeURIComponent(ratingKey)}#your-skills`}>Rate on Skills Profile</Link>
  </span>}
 </span>;
}
