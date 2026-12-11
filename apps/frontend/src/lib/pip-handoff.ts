import { useEffect, useRef } from 'react';

export type PipHandoffTarget = 'career_goal_chat' | 'career_discovery_chat' | 'roadmap_adviser_chat';

const storageKey = 'elo.pip.handoff';
const lifetimeMs = 2 * 60 * 1000;
const handoffEvent = 'elo:pip-handoff';

export function isPipHandoffTarget(target: string): target is PipHandoffTarget {
 return target === 'career_goal_chat' || target === 'career_discovery_chat' || target === 'roadmap_adviser_chat';
}

export function storePipHandoff(target: PipHandoffTarget, message: string) {
 try { sessionStorage.setItem(storageKey, JSON.stringify({ target, message, created_at: new Date().toISOString() })); } catch { return; }
 window.dispatchEvent(new Event(handoffEvent));
}

export function takePipHandoff(target: PipHandoffTarget): string | null {
 try {
  const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
  if (!saved || typeof saved !== 'object' || !('target' in saved) || !('message' in saved) || !('created_at' in saved)) {
   sessionStorage.removeItem(storageKey);
   return null;
  }
  const age = typeof saved.created_at === 'string' ? Date.now() - Date.parse(saved.created_at) : NaN;
  const fresh = age >= 0 && age <= lifetimeMs;
  if (saved.target !== target) {
   if (!fresh) sessionStorage.removeItem(storageKey);
   return null;
  }
  sessionStorage.removeItem(storageKey);
  return fresh && typeof saved.message === 'string' && saved.message.trim() ? saved.message.trim() : null;
 } catch {
  return null;
 }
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
