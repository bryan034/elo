import { useEffect, useRef } from 'react';

export type PipHandoffTarget = 'career_goal_chat' | 'career_discovery_chat';

let pending: { target: PipHandoffTarget; message: string; created: number } | null = null;
const lifetimeMs = 2 * 60 * 1000;
const handoffEvent = 'elo:pip-handoff';

export function isPipHandoffTarget(target: string): target is PipHandoffTarget {
 return target === 'career_goal_chat' || target === 'career_discovery_chat';
}

export function clearPipHandoff() {
 pending = null;
}

export function storePipHandoff(target: PipHandoffTarget, message: string) {
 pending = { target, message, created: Date.now() };
 window.dispatchEvent(new Event(handoffEvent));
}

export function takePipHandoff(target: PipHandoffTarget): string | null {
 if (!pending) return null;
 const age = Date.now() - pending.created;
 if (age < 0 || age > lifetimeMs) {
  clearPipHandoff();
  return null;
 }
 if (pending.target !== target) return null;
 const message = pending.message.trim();
 clearPipHandoff();
 return message || null;
}

/** Delivers a handoff for this chat on mount and whenever Pip stores one while the chat is already open. */
export function usePipHandoff(target: PipHandoffTarget, receive: (message: string) => void, ready = true) {
 const latest = useRef(receive);
 latest.current = receive;
 useEffect(() => {
  if (!ready) return;
  const take = () => { const message = takePipHandoff(target); if (message) latest.current(message); };
  take();
  window.addEventListener(handoffEvent, take);
  return () => window.removeEventListener(handoffEvent, take);
 }, [target, ready]);
}
