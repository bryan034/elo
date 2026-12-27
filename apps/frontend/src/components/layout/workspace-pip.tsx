'use client';

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import Image from 'next/image';
import { onSideChatChange, SideChatChoice } from '@/components/ui/side-chat';
import { useToast } from '@/components/ui/toast';
import { isPhoneLayout } from '@/components/ui/use-phone-layout';
import { useProfile } from '@/features/profile/profile-provider';
import { errorText } from '@/lib/errors';
import { PipHelperChat } from './pip-helper-chat';
import { notifyPipChatsChanged, onPageSideChatOpened, onPipChatOpen, onPipChatSaveFailed, setPipChatOpen } from './pip-chat-events';
import { CareerApiError, deletePipChat, type PipChatSummary } from '@/lib/api/career';
import { pipShown, prefersReducedMotion, usePreference } from '@/lib/preferences';

const sizes = ['small', 'medium', 'large'] as const;
type PipSize = (typeof sizes)[number];
const sizeOptions = [{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }] as const satisfies readonly { value: PipSize; label: string }[];
type Position = { x: number; y: number };
type Preferences = { position: Position | null; size: PipSize };
const home: Position = { x: 1, y: 1 };
const defaults: Preferences = { position: null, size: 'medium' };
const storageKey = 'elo.pip.preferences';
const clamp = (value: number) => Math.min(1, Math.max(0, value));
type Box = { width: number; height: number };

export function movePosition(origin: Position, dx: number, dy: number, area: Box, pip: Box): Position {
 const width = Math.max(1, area.width - pip.width), height = Math.max(1, area.height - pip.height);
 return { x: clamp(origin.x + dx / width), y: clamp(origin.y + dy / height) };
}
const dockGap = 12;
type Dock = number | 'no-room' | null;

function useChatDock(area: RefObject<HTMLDivElement | null>, toggle: RefObject<HTMLButtonElement | null>): Dock {
 const [dock, setDock] = useState<Dock>(null);
 useEffect(() => {
  let chat: Element | null = null;
  const measure = () => {
   const box = area.current, pip = toggle.current;
   if (!chat || !box || !pip) { setDock(null); return; }
   const bounds = box.getBoundingClientRect();
   const left = chat.getBoundingClientRect().left - dockGap - pip.offsetWidth - bounds.left;
   setDock(left < 0 ? 'no-room' : Math.min(left, Math.max(0, bounds.width - pip.offsetWidth)));
  };
  const sizes = new ResizeObserver(measure);
  if (area.current) sizes.observe(area.current);
  if (toggle.current) sizes.observe(toggle.current);
  const syncPanel = () => {
   if (chat) sizes.unobserve(chat);
   chat?.removeEventListener('animationend', measure);
   chat = document.querySelector('.side-chat.helper-open .adviser-conversation');
   if (chat) sizes.observe(chat);
   chat?.addEventListener('animationend', measure);
   measure();
  };
  syncPanel();
  const unsubscribe = onSideChatChange(syncPanel);
  window.addEventListener('resize', measure);
  return () => {
   unsubscribe();
   sizes.disconnect();
   chat?.removeEventListener('animationend', measure);
   window.removeEventListener('resize', measure);
  };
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

function DeleteChatAction({ chat, onDelete }: { chat: PipChatSummary | null; onDelete: (chat: PipChatSummary) => Promise<void> }) {
 const [confirming, setConfirming] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 if (!confirming) return <button type="button" className="side-chat-menu-action danger" disabled={!chat} onClick={() => setConfirming(true)}>Delete chat</button>;
 return <div className="side-chat-menu-confirm" role="group" aria-label="Delete this chat">
  <p>Delete this chat and its history? This can’t be undone.</p>
  {error && <p role="alert">{error}</p>}
  <div>
   <button type="button" disabled={busy} onClick={() => { setConfirming(false); setError(''); }}>Cancel</button>
   <button type="button" className="danger" disabled={busy || !chat} onClick={async () => {
    if (!chat) return;
    setBusy(true);
    setError('');
    try { await onDelete(chat); } catch (cause) { setError(errorText(cause, 'We couldn’t delete this chat. Try again.')); setBusy(false); }
   }}>{busy ? 'Deleting…' : 'Delete'}</button>
  </div>
 </div>;
}

export function WorkspacePip() {
 const shown = usePreference(pipShown, false);
 const [toast, showToast] = useToast();
 const [announced, setAnnounced] = useState(false);
 const announce = useCallback((message: string) => {
  setAnnounced(true);
  showToast(message);
 }, [showToast]);
 useEffect(() => onPipChatSaveFailed(() => announce('Couldn’t save this conversation to Pip chats.')), [announce]);
 return <>{shown && <FloatingPip announce={announce}/>}{announced && toast}</>;
}

function FloatingPip({ announce }: { announce: (message: string) => void }) {
 const { token } = useProfile();
 const area = useRef<HTMLDivElement>(null);
 const toggle = useRef<HTMLButtonElement>(null);
 const restorePhoneFocus = useRef(false);
 const drag = useRef<{ id: number; start: Position; position: Position; moved: boolean } | null>(null);
 const suppressClick = useRef(false);
 const [preferences, setPreferences] = useState(defaults);
 const [dragPosition, setDragPosition] = useState<Position | null>(null);
 const [hovering, setHovering] = useState(false);
 const dock = useChatDock(area, toggle);
 const dockMaxX = typeof dock === 'number' ? dock : null;
 const position = dragPosition ?? preferences.position;
 const dragging = dragPosition !== null;
 const reducedMotion = usePreference(prefersReducedMotion, true);
 const pose = hovering && !dragging ? 'wave' : 'idle';
 const imageSource = reducedMotion ? '/brand/pip-the-sprout.svg' : `/brand/pip-the-sprout.svg?pose=${pose}#${pose}`;
 const chatId = useId();
 const [chatOpen, setChatOpen] = useState(false);
 const [conversation, setConversation] = useState<{ key: number; saved: PipChatSummary | null }>({ key: 0, saved: null });
 const startConversation = (saved: PipChatSummary | null) => setConversation(current => ({ key: current.key + 1, saved }));
 async function deleteChat(chat: PipChatSummary) {
  if (!token) throw new Error('Sign in again to delete this chat.');
  try { await deletePipChat(chat.id, token); } catch (cause) { if (!(cause instanceof CareerApiError && cause.status === 404)) throw cause; }
  notifyPipChatsChanged();
  startConversation(null);
  announce('Chat deleted');
 }
 const showChat = () => { restorePhoneFocus.current = false; setPipChatOpen(true); setChatOpen(true); };
 useEffect(() => onPipChatOpen(saved => { startConversation(saved); showChat(); }), []);
 useEffect(() => {
  if (chatOpen || !restorePhoneFocus.current || dock === 'no-room') return;
  restorePhoneFocus.current = false;
  (document.querySelector<HTMLButtonElement>('.phone-pip') ?? toggle.current)?.focus();
 }, [chatOpen, dock]);
 useEffect(() => onPageSideChatOpened(() => closeChat(false)), []);
 useEffect(() => () => setPipChatOpen(false), []);

 const [settled, setSettled] = useState(false);
 useEffect(() => {
  setPreferences(readPreferences());
  const frame = requestAnimationFrame(() => setSettled(true));
  return () => cancelAnimationFrame(frame);
 }, []);

 function save(value: Preferences) {
  setPreferences(value);
  try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
 }

 function offset(origin: Position, dx: number, dy: number, button: HTMLButtonElement): Position {
  if (!area.current) return origin;
  const pip = { width: button.offsetWidth, height: button.offsetHeight };
  const width = dockMaxX === null ? area.current.clientWidth : dockMaxX + pip.width;
  return movePosition(origin, dockMaxX === 0 ? 0 : dx, dy, { width, height: area.current.clientHeight }, pip);
 }

 function resting(button: HTMLButtonElement): Position {
  if (position || !area.current) return position ?? home;
  const bounds = area.current.getBoundingClientRect(), box = button.getBoundingClientRect();
  const maxX = dockMaxX ?? area.current.clientWidth - button.offsetWidth;
  return {
   x: maxX > 0 ? clamp((box.left - bounds.left) / maxX) : home.x,
   y: clamp((box.top - bounds.top) / Math.max(1, area.current.clientHeight - button.offsetHeight)),
  };
 }

 function startDrag(event: PointerEvent<HTMLButtonElement>) {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick.current = false;
  drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, position: resting(event.currentTarget), moved: false };
  event.currentTarget.setPointerCapture(event.pointerId);
 }

 function moveDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  const dx = event.clientX - active.start.x, dy = event.clientY - active.start.y;
  if (!active.moved && Math.hypot(dx, dy) < 6) return;
  active.moved = true;
  setDragPosition(offset(active.position, dx, dy, event.currentTarget));
 }

 function endDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  if (!active.moved) return;
  suppressClick.current = true;
  setDragPosition(null);
  save({ ...preferences, position: offset(active.position, event.clientX - active.start.x, event.clientY - active.start.y, event.currentTarget) });
 }

 function cancelDrag(event: PointerEvent<HTMLButtonElement>) {
  const active = drag.current;
  if (!active || active.id !== event.pointerId) return;
  drag.current = null;
  setDragPosition(null);
 }

 function closeChat(returnFocus: boolean) {
  setPipChatOpen(false);
  setChatOpen(false);
  startConversation(null);
  restorePhoneFocus.current = returnFocus && isPhoneLayout();
  if (returnFocus && !restorePhoneFocus.current) requestAnimationFrame(() => toggle.current?.focus());
 }

 function moveWithKeys(event: KeyboardEvent<HTMLButtonElement>) {
  const dx = event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0;
  const dy = event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0;
  if (!dx && !dy) return;
  event.preventDefault();
  save({ ...preferences, position: offset(resting(event.currentTarget), dx, dy, event.currentTarget) });
 }

 const style: CSSProperties & Record<'--pip-x' | '--pip-y', number> & { '--pip-max-x'?: string } = {
  '--pip-x': (position ?? home).x,
  '--pip-y': (position ?? home).y,
  '--pip-max-x': dockMaxX === null ? undefined : `${dockMaxX}px`,
 };

 return <>
  <div className="workspace-pip" ref={area} data-size={preferences.size} data-placed={position !== null || undefined} data-docked={dock === 'no-room' ? 'no-room' : dockMaxX !== null ? 'beside' : undefined} style={style}>
   <button ref={toggle} type="button" className="workspace-pip-toggle" aria-label="Open Pip"
    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" aria-expanded={chatOpen} aria-controls={chatOpen ? chatId : undefined}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHovering(true); }}
    onPointerLeave={() => setHovering(false)}
    data-dragging={dragging} data-settled={settled} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
    onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} onKeyDown={moveWithKeys}
    onClick={event => {
     if (event.detail && suppressClick.current) return;
     if (chatOpen) closeChat(false);
     else showChat();
    }}
   >
    <Image src={imageSource} alt="" width={152} height={152} unoptimized draggable={false} />
   </button>
  </div>
  {chatOpen && <PipHelperChat key={conversation.key} id={chatId} savedChat={conversation.saved} onClose={closeChat} menu={chat => <>
   <button type="button" className="side-chat-menu-action" onClick={() => startConversation(null)}>New chat</button>
   <DeleteChatAction key={chat?.id ?? 'none'} chat={chat} onDelete={deleteChat} />
   <SideChatChoice label="Mascot size" value={preferences.size} options={sizeOptions} onChange={size => save({ ...preferences, size })} />
  </>} />}
 </>;
}
