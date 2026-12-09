"use client";
import Link from 'next/link';
import { useId, useState, type FocusEvent } from 'react';

export function NotRatedHint({ skill }: { skill: string }) {
 const [open, setOpen] = useState(false), id = useId();
 const leave = (event: FocusEvent<HTMLSpanElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); };
 return <span className="ws-rate-hint" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={leave}
  onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
  <button type="button" className="ws-info" aria-label={`Why ${skill} isn’t rated`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 11v6M12 7.5v.01"/></svg>
  </button>
  {open && <span id={id} role="tooltip" className="ws-rate-pop">
   Pip didn’t find enough in your CV to rate this yet.
   <Link className="ws-mini solid" href="/cv#your-skills">Rate on Skills Profile</Link>
  </span>}
 </span>;
}
