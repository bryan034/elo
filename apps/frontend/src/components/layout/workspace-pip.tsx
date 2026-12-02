'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { PipAvatar } from '@/components/ui/pip-chat';

const conversations = [
 { href: '/career-goal/chat', label: 'Discuss your career goal' },
 { href: '/cv?review=manual', label: 'Add skills by chat' },
 { href: '/roadmap?chat=1', label: 'Plan your roadmap' },
];

const sizes = ['small', 'medium', 'large'] as const;
type PipSize = (typeof sizes)[number];
type Position = { x: number; y: number };
type Preferences = { position: Position; size: PipSize };
const defaults: Preferences = { position: { x: 1, y: 1 }, size: 'medium' };
const storageKey = 'elo.pip.preferences';
const motionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToMotionPreference(notify: () => void) {
 const media = window.matchMedia(motionQuery);
 media.addEventListener('change', notify);
 return () => media.removeEventListener('change', notify);
}

const prefersReducedMotion = () => window.matchMedia(motionQuery).matches;
const serverReducedMotion = () => true;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

function readPreferences(): Preferences {
 try {
  const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  if (!saved || typeof saved !== 'object' || !('size' in saved) || !('position' in saved)) return defaults;
  const size = sizes.find(option => option === saved.size) ?? defaults.size;
  const position = saved.position;
  if (!position || typeof position !== 'object' || !('x' in position) || !('y' in position)
   || typeof position.x !== 'number' || typeof position.y !== 'number'
   || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return { ...defaults, size };
  return { position: { x: clamp(position.x), y: clamp(position.y) }, size };
 } catch {
  return defaults;
 }
}

export function WorkspacePip() {
 const panel = useRef<HTMLElement>(null);
 const area = useRef<HTMLDivElement>(null);
 const drag = useRef<{ id: number; start: Position; position: Position; moved: boolean } | null>(null);
 const suppressClick = useRef(false);
 const [preferences, setPreferences] = useState(defaults);
 const [dragging, setDragging] = useState(false);
 const [hovering, setHovering] = useState(false);
 const reducedMotion = useSyncExternalStore(subscribeToMotionPreference, prefersReducedMotion, serverReducedMotion);
 const pose = hovering && !dragging ? 'wave' : 'idle';
 const imageSource = reducedMotion ? '/brand/pip-the-sprout.svg' : `/brand/pip-the-sprout.svg?pose=${pose}#${pose}`;
 const panelId = useId();
 const titleId = useId();

 useEffect(() => { setPreferences(readPreferences()); }, []);

 function save(value: Preferences) {
  setPreferences(value);
  try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
 }

 function offset(origin: Position, dx: number, dy: number, button: HTMLButtonElement): Position {
  if (!area.current) return origin;
  const width = Math.max(1, area.current.clientWidth - button.offsetWidth);
  const height = Math.max(1, area.current.clientHeight - button.offsetHeight);
  return { x: clamp(origin.x + dx / width), y: clamp(origin.y + dy / height) };
 }

 function startDrag(event: PointerEvent<HTMLButtonElement>) {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick.current = false;
  drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, position: preferences.position, moved: false };
  event.currentTarget.setPointerCapture(event.pointerId);
 }

 function moveDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  const dx = event.clientX - active.start.x, dy = event.clientY - active.start.y;
  if (!active.moved && Math.hypot(dx, dy) < 6) return;
  active.moved = true;
  setDragging(true);
  const position = offset(active.position, dx, dy, event.currentTarget);
  setPreferences(current => ({ ...current, position }));
 }

 function endDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  if (!active.moved) return;
  suppressClick.current = true;
  setDragging(false);
  const position = offset(active.position, event.clientX - active.start.x, event.clientY - active.start.y, event.currentTarget);
  save({ ...preferences, position });
 }

 function cancelDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  setDragging(false);
  setPreferences(current => ({ ...current, position: active.position }));
 }

 function moveWithKeys(event: KeyboardEvent<HTMLButtonElement>) {
  const dx = event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0;
  const dy = event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0;
  if (!dx && !dy) return;
  event.preventDefault();
  save({ ...preferences, position: offset(preferences.position, dx, dy, event.currentTarget) });
 }

 const style: CSSProperties & Record<'--pip-x' | '--pip-y', number> = {
  '--pip-x': preferences.position.x,
  '--pip-y': preferences.position.y,
 };

 return <div className="workspace-pip" ref={area} data-size={preferences.size} style={style}>
  <button type="button" className="workspace-pip-toggle" aria-label="Open Pip"
   aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" popoverTarget={panelId}
   onPointerEnter={event => { if (event.pointerType !== 'touch') setHovering(true); }}
   onPointerLeave={() => setHovering(false)}
   data-dragging={dragging} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
   onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} onKeyDown={moveWithKeys}
   onClick={event => { if (event.detail && suppressClick.current) event.preventDefault(); }}
  >
   <Image src={imageSource} alt="" width={152} height={152} unoptimized draggable={false} />
  </button>
  <section ref={panel} id={panelId} popover="auto" className="workspace-pip-panel" aria-labelledby={titleId}>
   <header>
    <PipAvatar />
    <h2 id={titleId}>Chat with Pip</h2>
    <button className="btn ghost sm" type="button" popoverTarget={panelId} popoverTargetAction="hide" aria-label="Close Pip">Close</button>
   </header>
   <p>What would you like to work on?</p>
   <ul>{conversations.map(({ href, label }) =>
    <li key={href}><Link href={href} onNavigate={() => panel.current?.hidePopover()}>{label}</Link></li>
   )}</ul>
   <label className="workspace-pip-size">Mascot size
    <select value={preferences.size} onChange={event => {
     const size = sizes.find(option => option === event.target.value);
     if (size) save({ ...preferences, size });
    }}>
     <option value="small">Small</option>
     <option value="medium">Medium</option>
     <option value="large">Large</option>
    </select>
   </label>
  </section>
 </div>;
}
