'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import Image from 'next/image';
import { SideChatChoice } from '@/components/ui/side-chat';
import { PipHelperChat } from './pip-helper-chat';
import { onPipChatOpen } from './pip-chat-events';
import type { PipChatSummary } from '@/lib/api/career';

const sizes = ['small', 'medium', 'large'] as const;
type PipSize = (typeof sizes)[number];
const sizeOptions = [{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }] as const satisfies readonly { value: PipSize; label: string }[];
type Position = { x: number; y: number };
type Preferences = { position: Position | null; size: PipSize };
const home: Position = { x: 1, y: 1 };
const defaults: Preferences = { position: null, size: 'medium' };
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
type Box = { width: number; height: number };

export function movePosition(origin: Position, dx: number, dy: number, area: Box, pip: Box): Position {
 const width = Math.max(1, area.width - pip.width), height = Math.max(1, area.height - pip.height);
 return { x: clamp(origin.x + dx / width), y: clamp(origin.y + dy / height) };
}
const dockGap = 12;
const openChat = '.side-chat .helper-open .adviser-conversation, .side-chat.helper-open .adviser-conversation';
type Dock = { x: number } | 'no-room' | null;

function useChatDock(area: RefObject<HTMLDivElement | null>, toggle: RefObject<HTMLButtonElement | null>): Dock {
 const [dock, setDock] = useState<Dock>(null);
 useEffect(() => {
  const measure = () => {
   const chat = document.querySelector(openChat);
   const box = area.current, pip = toggle.current;
   let next: Dock = null;
   if (chat && box && pip) {
    const bounds = box.getBoundingClientRect();
    const left = chat.getBoundingClientRect().left - dockGap - pip.offsetWidth - bounds.left;
    next = left < 0 ? 'no-room' : { x: clamp(left / Math.max(1, bounds.width - pip.offsetWidth)) };
   }
   setDock(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
  };
  measure();
  const mutations = new MutationObserver(measure);
  mutations.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  const sizes = new ResizeObserver(measure);
  if (area.current) sizes.observe(area.current);
  if (toggle.current) sizes.observe(toggle.current);
  window.addEventListener('resize', measure);
  document.addEventListener('animationend', measure);
  return () => { mutations.disconnect(); sizes.disconnect(); window.removeEventListener('resize', measure); document.removeEventListener('animationend', measure); };
 }, [area, toggle]);
 return dock;
}

function readPreferences(): Preferences {
 try {
  const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  if (!saved || typeof saved !== 'object' || !('size' in saved) || !('position' in saved)) return defaults;
  const size = sizes.find(option => option === saved.size) ?? defaults.size;
  const position = saved.position;
  if (position === null) return { ...defaults, size };
  if (!position || typeof position !== 'object' || !('x' in position) || !('y' in position)
   || typeof position.x !== 'number' || typeof position.y !== 'number'
   || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return { ...defaults, size };
  return { position: { x: clamp(position.x), y: clamp(position.y) }, size };
 } catch {
  return defaults;
 }
}

export function WorkspacePip() {
 const area = useRef<HTMLDivElement>(null);
 const toggle = useRef<HTMLButtonElement>(null);
 const drag = useRef<{ id: number; start: Position; position: Position; previous: Position | null; moved: boolean } | null>(null);
 const suppressClick = useRef(false);
 const [preferences, setPreferences] = useState(defaults);
 const [dragging, setDragging] = useState(false);
 const [hovering, setHovering] = useState(false);
 const dock = useChatDock(area, toggle);
 const dockX = dock && dock !== 'no-room' ? dock.x : null;
 const docked = dockX !== null;
 const [dockedPosition, setDockedPosition] = useState<Position | null>(null);
 const placed = preferences.position !== null || dockedPosition !== null;
 const position = docked ? dockedPosition ?? { x: dockX, y: preferences.position?.y ?? home.y } : preferences.position ?? home;
 const reducedMotion = useSyncExternalStore(subscribeToMotionPreference, prefersReducedMotion, serverReducedMotion);
 const pose = hovering && !dragging ? 'wave' : 'idle';
 const imageSource = reducedMotion ? '/brand/pip-the-sprout.svg' : `/brand/pip-the-sprout.svg?pose=${pose}#${pose}`;
 const chatId = useId();
 const [chatOpen, setChatOpen] = useState(false);
 const [conversation, setConversation] = useState<{ key: number; saved: PipChatSummary | null }>({ key: 0, saved: null });
 const startConversation = (saved: PipChatSummary | null) => setConversation(current => ({ key: current.key + 1, saved }));
 useEffect(() => onPipChatOpen(saved => { startConversation(saved); setChatOpen(true); }), []);

 const [settled, setSettled] = useState(false);
 useEffect(() => {
  setPreferences(readPreferences());
  const frame = requestAnimationFrame(() => setSettled(true));
  return () => cancelAnimationFrame(frame);
 }, []);
 useEffect(() => { if (!docked) setDockedPosition(null); }, [docked]);

 function save(value: Preferences) {
  setPreferences(value);
  try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
 }

 function place(value: Position) {
  if (docked) setDockedPosition(value);
  else save({ ...preferences, position: value });
 }

 function offset(origin: Position, dx: number, dy: number, button: HTMLButtonElement): Position {
  if (!area.current) return origin;
  return movePosition(origin, dx, dy, { width: area.current.clientWidth, height: area.current.clientHeight }, { width: button.offsetWidth, height: button.offsetHeight });
 }

 function resting(button: HTMLButtonElement): Position {
  if (placed || !area.current) return position;
  const bounds = area.current.getBoundingClientRect(), box = button.getBoundingClientRect();
  return {
   x: clamp((box.left - bounds.left) / Math.max(1, area.current.clientWidth - button.offsetWidth)),
   y: clamp((box.top - bounds.top) / Math.max(1, area.current.clientHeight - button.offsetHeight)),
  };
 }

 function startDrag(event: PointerEvent<HTMLButtonElement>) {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick.current = false;
  drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, position: resting(event.currentTarget), previous: docked ? dockedPosition : preferences.position, moved: false };
  event.currentTarget.setPointerCapture(event.pointerId);
 }

 function moveDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  const dx = event.clientX - active.start.x, dy = event.clientY - active.start.y;
  if (!active.moved && Math.hypot(dx, dy) < 6) return;
  active.moved = true;
  setDragging(true);
  const next = offset(active.position, dx, dy, event.currentTarget);
  if (docked) setDockedPosition(next);
  else setPreferences(current => ({ ...current, position: next }));
 }

 function endDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  if (!active.moved) return;
  suppressClick.current = true;
  setDragging(false);
  place(offset(active.position, event.clientX - active.start.x, event.clientY - active.start.y, event.currentTarget));
 }

 function cancelDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  setDragging(false);
  if (docked) setDockedPosition(active.previous);
  else setPreferences(current => ({ ...current, position: active.previous }));
 }

 function closeChat(returnFocus: boolean) {
  setChatOpen(false);
  startConversation(null);
  if (returnFocus) requestAnimationFrame(() => toggle.current?.focus());
 }

 function moveWithKeys(event: KeyboardEvent<HTMLButtonElement>) {
  const dx = event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0;
  const dy = event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0;
  if (!dx && !dy) return;
  event.preventDefault();
  place(offset(resting(event.currentTarget), dx, dy, event.currentTarget));
 }

 const style: CSSProperties & Record<'--pip-x' | '--pip-y', number> = {
  '--pip-x': position.x,
  '--pip-y': position.y,
 };

 return <>
  <div className="workspace-pip" ref={area} data-size={preferences.size} data-placed={placed || undefined} data-docked={dock === 'no-room' ? 'no-room' : docked ? 'beside' : undefined} style={style}>
   <button ref={toggle} type="button" className="workspace-pip-toggle" aria-label="Open Pip"
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" aria-expanded={chatOpen} aria-controls={chatOpen ? chatId : undefined}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHovering(true); }}
    onPointerLeave={() => setHovering(false)}
    data-dragging={dragging} data-settled={settled} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
    onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} onKeyDown={moveWithKeys}
    onClick={event => {
     if (event.detail && suppressClick.current) return;
     if (chatOpen) closeChat(false);
     else setChatOpen(true);
    }}
   >
    <Image src={imageSource} alt="" width={152} height={152} unoptimized draggable={false} />
   </button>
  </div>
  {chatOpen && <PipHelperChat key={conversation.key} id={chatId} savedChat={conversation.saved} onClose={closeChat} menu={<>
   <button type="button" className="side-chat-menu-action" onClick={() => startConversation(null)}>New chat</button>
   <SideChatChoice label="Mascot size" value={preferences.size} options={sizeOptions} onChange={size => save({ ...preferences, size })} />
  </>} />}
 </>;
}
