"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

type Saved = { startedAt: number | null; elapsedMs: number };
type Tone = 'ok' | 'warn' | 'late';
type Phase = Tone | 'over';

const key = (sessionId: string) => `elo.roadmap.timer.${sessionId}`;

function load(sessionId: string): Saved | null {
 try {
  const raw = window.localStorage.getItem(key(sessionId));
  if (!raw) return null;
  const value = JSON.parse(raw) as Partial<Saved>;
  if (typeof value.elapsedMs !== 'number' || !Number.isFinite(value.elapsedMs) || value.elapsedMs < 0) return null;
  if (value.startedAt !== null && (typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt))) return null;
  return { startedAt: value.startedAt ?? null, elapsedMs: value.elapsedMs };
 } catch { return null; }
}

function store(sessionId: string, saved: Saved | null) {
 try {
  if (saved) window.localStorage.setItem(key(sessionId), JSON.stringify(saved));
  else window.localStorage.removeItem(key(sessionId));
 } catch { return; }
 window.dispatchEvent(new CustomEvent('elo:session-timer', { detail: sessionId }));
}

function subscribeTimers(refresh: () => void) {
 window.addEventListener('elo:session-timer', refresh);
 window.addEventListener('storage', refresh);
 return () => {
  window.removeEventListener('elo:session-timer', refresh);
  window.removeEventListener('storage', refresh);
 };
}

export function useRunningSession(ids: string[]) {
 return useSyncExternalStore(subscribeTimers, () => {
  let latest: string | undefined;
  let time = -1;
  for (const id of ids) {
   const start = load(id)?.startedAt;
   if (start != null && start > time) { latest = id; time = start; }
  }
  return latest;
 }, () => undefined);
}

export function startSessionTimer(sessionId: string) {
 const saved = load(sessionId);
 if (saved?.startedAt != null) return saved;
 const running = { startedAt: Date.now(), elapsedMs: saved?.elapsedMs ?? 0 };
 store(sessionId, running);
 return running;
}

export function formatCountdown(seconds: number) {
 const sign = seconds < 0 ? '-' : '';
 const total = Math.abs(seconds);
 const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), rest = total % 60;
 const pair = (value: number) => String(value).padStart(2, '0');
 return hours ? `${sign}${hours}:${pair(minutes)}:${pair(rest)}` : `${sign}${pair(minutes)}:${pair(rest)}`;
}

export const timerTone = (secondsLeft: number): Tone => secondsLeft <= 300 ? 'late' : secondsLeft <= 600 ? 'warn' : 'ok';
const announcements: Record<Phase, string> = { ok: '', warn: '10 minutes left', late: '5 minutes left', over: 'Time is up' };

export function useSessionTimer(sessionId: string, minutes: number) {
 const [saved, setSaved] = useState<Saved | null>(() => load(sessionId));
 const [now, setNow] = useState(() => Date.now());
 useEffect(() => {
  const refresh = () => { setSaved(load(sessionId)); setNow(Date.now()); };
  const changed = (event: Event) => { if ((event as CustomEvent).detail === sessionId) refresh(); };
  const storage = (event: StorageEvent) => { if (event.key === key(sessionId)) refresh(); };
  window.addEventListener('elo:session-timer', changed);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener('elo:session-timer', changed); window.removeEventListener('storage', storage); };
 }, [sessionId]);
 const [note, setNote] = useState('');
 const running = saved?.startedAt != null;
 const lastPhase = useRef<Phase | null>(null);
 const elapsed = saved ? saved.elapsedMs + (saved.startedAt != null ? Math.max(now - saved.startedAt, 0) : 0) : 0;
 const secondsLeft = Math.round((minutes * 60000 - elapsed) / 1000);
 const tone = timerTone(secondsLeft);
 const phase: Phase = secondsLeft < 0 ? 'over' : tone;

 useEffect(() => {
  if (!running) return;
  setNow(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 1000);
  return () => clearInterval(timer);
 }, [running]);

 useEffect(() => {
  if (!running) { lastPhase.current = null; return; }
  if (lastPhase.current !== null && lastPhase.current !== phase) setNote(announcements[phase]);
  lastPhase.current = phase;
 }, [running, phase]);

 const write = (next: Saved | null, message: string) => { setSaved(next); store(sessionId, next); setNote(message); };
 const start = () => { setNow(Date.now()); setSaved(startSessionTimer(sessionId)); setNote('Timer started'); };
 const toggle = () => {
  if (!saved) return;
  if (running) write({ startedAt: null, elapsedMs: saved.elapsedMs + Math.max(Date.now() - saved.startedAt!, 0) }, 'Timer paused');
  else { setNow(Date.now()); write({ startedAt: Date.now(), elapsedMs: saved.elapsedMs }, 'Timer resumed'); }
 };
 const reset = () => write(null, 'Timer reset');

 return { saved, running, secondsLeft, tone, note, start, toggle, reset };
}

export function TaskTimer({ sessionId, minutes }: { sessionId: string; minutes: number }) {
 const { saved, running, secondsLeft, tone, note, start, toggle, reset } = useSessionTimer(sessionId, minutes);
 return <>
  {saved
   ? <span className={`tm-timer ${tone}${running ? '' : ' paused'}`}>
    <button type="button" className="tm-timer-main" aria-label={running ? 'Pause timer' : 'Resume timer'} onClick={toggle}>
     <svg className="phone-countdown" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="46" pathLength="1" strokeDasharray={`${Math.max(0, secondsLeft) / Math.max(1, minutes * 60)} 1`} />
     </svg>
     <span aria-hidden="true" className="tm-timer-icon">{running ? '❚❚' : '▶'}</span>
     <span className="tm-timer-time">{formatCountdown(secondsLeft)}</span>
    </button>
    <button type="button" className="tm-timer-reset" aria-label="Reset timer" onClick={reset}><span aria-hidden="true">↺</span></button>
   </span>
   : <button type="button" className="rv-btn sm" onClick={start}>Start timer</button>}
  <span className="visually-hidden" role="status" aria-live="polite">{note}</span>
 </>;
}
