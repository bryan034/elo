"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { connectCalendar, discoverCalendars, loadCalendarChoices, startGoogleCalendar, type CalendarProvider, type CalendarState, type Discovery } from '@/lib/api/calendars';
import { errorText } from '@/lib/errors';

export const providerName: Record<CalendarProvider, string> = { google: 'Google Calendar', apple: 'Apple iCloud Calendar' };
const OAUTH_MESSAGE = 'elo-calendar-oauth';
const POPUP_CLOSED_GRACE_MS = 400;

type Pending = { popup: Window; state: string; url: string };
type Step = 'consent' | 'loading' | 'waiting' | 'choose';

function oauthResult(data: unknown, pending: Pending) {
 if (!data || typeof data !== 'object') return null;
 const message = data as Record<string, unknown>;
 if (message.type !== OAUTH_MESSAGE || message.state !== pending.state) return null;
 return { code: typeof message.code === 'string' ? message.code : '', error: typeof message.error === 'string' ? message.error : '' };
}

export type FlowMode = 'connect' | 'add' | 'choose';
type FlowProps = { provider: CalendarProvider; token: string; mode?: FlowMode; onConnected: (state: CalendarState) => void; onCancel: () => void; onWorkingChange: (working: boolean) => void };

export function CalendarConnectFlow({ provider, token, mode = 'connect', onConnected, onCancel, onWorkingChange }: FlowProps) {
 const id = useId();
 const name = providerName[provider];
 const [step, setStep] = useState<Step>(mode === 'choose' ? 'loading' : 'consent');
 const [edit, setEdit] = useState(false);
 const [link, setLink] = useState('');
 const [discovery, setDiscovery] = useState<Discovery | null>(null);
 const [selected, setSelected] = useState<string[]>([]);
 const [destination, setDestination] = useState<string | null>(null);
 const [working, setWorking] = useState(false);
 const [error, setError] = useState('');
 const [pending, setPending] = useState<Pending | null>(null);
 const popup = useRef<Window | null>(null);
 const finished = useRef(false);
 const requested = useRef(false);

 useEffect(() => {
  onWorkingChange(working);
  return () => onWorkingChange(false);
 }, [working, onWorkingChange]);

 useEffect(() => {
  finished.current = false;
  return () => { finished.current = true; popup.current?.close(); };
 }, []);

 useEffect(() => {
  if (!pending) return;
  let closedTimer: ReturnType<typeof setTimeout> | undefined;
  const channel = window.BroadcastChannel ? new BroadcastChannel('elo-calendar-' + pending.state) : null;
  let received = false;
  const settle = () => { channel?.close(); clearInterval(watch); clearTimeout(closedTimer); window.removeEventListener('message', onMessage); };
  const onMessage = (event: MessageEvent) => {
   if (received || event.origin !== window.location.origin || (event.target !== channel && event.source !== pending.popup)) return;
   const result = oauthResult(event.data, pending);
   if (!result) return;
   received = true;
   settle();
   pending.popup.close();
   setPending(null);
   if (result.error || !result.code) { setStep('consent'); setError('Google didn’t grant access. Try connecting again.'); return; }
   void discover({ provider: 'google', code: result.code, state: pending.state });
  };
  const watch = setInterval(() => {
   if (!pending.popup.closed || closedTimer) return;
   closedTimer = setTimeout(() => { settle(); setPending(null); setStep('consent'); setError('The Google window was closed before access was granted.'); }, channel ? 600_000 : POPUP_CLOSED_GRACE_MS);
  }, 400);
  window.addEventListener('message', onMessage);
  channel?.addEventListener('message', onMessage);
  pending.popup.location.href = pending.url;
  return settle;
 }, [pending]);

 async function discover(body: Parameters<typeof discoverCalendars>[1]) {
  setWorking(true); setError('');
  try {
   const found = await discoverCalendars(token, body);
   if (finished.current) return;
   setDiscovery(found);
   setSelected(found.calendars.length === 1 ? [found.calendars[0].id] : []);
   setDestination(null);
   setStep('choose');
  } catch (cause) {
   if (finished.current) return;
   setStep('consent');
   setError(errorText(cause, `We couldn’t read your ${name} calendars. Try again.`));
  } finally { if (!finished.current) setWorking(false); }
 }

 async function loadChoices() {
  setWorking(true); setError('');
  try {
   const found = await loadCalendarChoices(token);
   if (finished.current) return;
   setDiscovery(found);
   setSelected(found.calendars.filter(calendar => calendar.selected).map(calendar => calendar.id));
   setDestination(found.calendars.find(calendar => calendar.destination && calendar.writable)?.id ?? null);
   setEdit(found.calendars.some(calendar => calendar.writable));
   setStep('choose');
  } catch (cause) {
   if (!finished.current) setError(errorText(cause, `We couldn’t read your ${name} calendars. Try again.`));
  } finally { if (!finished.current) setWorking(false); }
 }

 // The server keeps one selection ticket per account, so a repeated mount must not request a second one.
 useEffect(() => {
  if (mode !== 'choose' || requested.current) return;
  requested.current = true;
  void loadChoices();
 }, []);

 const beginGoogle = async () => {
  setError('');
  const opened = window.open('', 'elo-google-calendar', 'popup,width=520,height=720');
  if (!opened) { setError('Your browser blocked the Google window. Allow pop-ups for elo, then try again.'); return; }
  popup.current = opened;
  setWorking(true); setStep('waiting');
  try {
   const start = await startGoogleCalendar(token, edit);
   if (finished.current) { opened.close(); return; }
   setPending({ popup: opened, ...start });
  } catch (cause) {
   opened.close();
   if (finished.current) return;
   setStep('consent');
   setError(errorText(cause, 'We couldn’t start the Google connection. Try again.'));
  } finally { if (!finished.current) setWorking(false); }
 };

 const connectApple = async () => {
  setWorking(true); setError('');
  try {
   const found = await discoverCalendars(token, { provider: 'apple', url: link.trim() });
   if (finished.current) return;
   const state = await connectCalendar(token, { ticket: found.ticket, selected: found.calendars.map(calendar => calendar.id), destination: null });
   if (!finished.current) onConnected(state);
  } catch (cause) {
   if (!finished.current) { setError(errorText(cause, 'We couldn’t read that link. Check the calendar is shared as Public, then try again.')); setWorking(false); }
  }
 };

 const submitConsent = (event: FormEvent) => {
  event.preventDefault();
  if (working) return;
  if (provider === 'google') void beginGoogle();
  else void connectApple();
 };

 const toggle = (calendar: string, on: boolean) => {
  setSelected(current => on ? [...current, calendar] : current.filter(item => item !== calendar));
  if (!on && destination === calendar) setDestination(null);
 };

 const finish = async (event: FormEvent) => {
  event.preventDefault();
  if (!discovery || working || !selected.length) return;
  setWorking(true); setError('');
  try {
   const state = await connectCalendar(token, { ticket: discovery.ticket, selected, destination: edit ? destination : null });
   if (!finished.current) onConnected(state);
  } catch (cause) {
   if (!finished.current) { setError(errorText(cause, `We couldn’t connect ${name}. Try again.`)); setWorking(false); }
  }
 };

 const cancel = () => { popup.current?.close(); onCancel(); };
 const feedback = error && <p className="cal-sync-error" role="alert">{error}</p>;
 const writable = discovery?.calendars.filter(calendar => calendar.writable && selected.includes(calendar.id)) ?? [];

 if (step === 'loading') return <div className="cal-sync-flow" aria-busy={working}>
  {feedback || <p role="status">Loading your calendars…</p>}
  <div className="cal-sync-actions">
   {error && <button type="button" className="btn ghost sm" onClick={() => void loadChoices()}>Try again</button>}
   <button type="button" className="btn ghost sm" onClick={cancel}>Cancel</button>
  </div>
 </div>;

 if (step === 'waiting') return <div className="cal-sync-flow" aria-busy="true">
  <p role="status">Waiting for you to allow access in the Google window…</p>
  <p className="cal-sync-note">Don’t see it? Check that your browser didn’t block the pop-up.</p>
  <button type="button" className="btn ghost sm" onClick={cancel}>Cancel</button>
 </div>;

 if (step === 'choose' && discovery) return <form className="cal-sync-flow" onSubmit={finish} aria-label={`Choose ${name} calendars`}>
  <fieldset className="cal-sync-fieldset">
   <legend>Calendars to check for busy time</legend>
   {discovery.calendars.length ? discovery.calendars.map(calendar => <label key={calendar.id} className="cal-sync-check">
    <input type="checkbox" checked={selected.includes(calendar.id)} onChange={event => toggle(calendar.id, event.target.checked)} />
    <span>{calendar.name}</span>
   </label>) : <p className="cal-sync-note">This account has no calendars to read.</p>}
  </fieldset>
  {edit && <div className="cal-sync-field">
   <label htmlFor={`${id}-destination`}>Add elo sessions to</label>
   <select id={`${id}-destination`} value={destination ?? ''} onChange={event => setDestination(event.target.value || null)}>
    <option value="">Don’t add sessions</option>
    {writable.map(calendar => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}
   </select>
   <p className="cal-sync-note">To keep sessions separate, create a new calendar in {name}, then {mode === 'choose' ? 'choose calendars' : 'connect'} again.</p>
  </div>}
  {feedback}
  <div className="cal-sync-actions">
   <button type="submit" className="btn cal-sync-go sm" disabled={working || !selected.length}>{mode === 'choose' ? (working ? 'Saving…' : 'Save') : (working ? 'Connecting…' : 'Connect')}</button>
   <button type="button" className="btn ghost sm" onClick={cancel} disabled={working}>Cancel</button>
  </div>
 </form>;

 const adding = mode === 'add';

 return <form className={`cal-sync-flow${adding ? ' cal-sync-add' : ''}`} onSubmit={submitConsent} aria-label={adding ? `Add another ${name}` : `Connect ${name}`}>
  {provider === 'google' ? <fieldset className="cal-sync-fieldset">
   <legend className="cal-sync-hidden">What can elo do in {name}?</legend>
   <label className="cal-sync-choice">
    <input type="radio" name={`${id}-access`} checked={!edit} onChange={() => setEdit(false)} />
    <span><b>Read only</b>Plan study around your events.</span>
   </label>
   <label className="cal-sync-choice">
    <input type="radio" name={`${id}-access`} checked={edit} onChange={() => setEdit(true)} />
    <span><b>Read and add study sessions</b>Adds to one calendar you pick. Your moves and deletes sync back.</span>
   </label>
   <p className="cal-sync-note">You sign in on Google’s own page. elo never sees or stores your Google password.</p>
  </fieldset> : <div className="cal-sync-field">
   <label htmlFor={`${id}-link`}>iCloud calendar link</label>
   <input id={`${id}-link`} type="url" inputMode="url" autoFocus={adding} autoComplete="off" spellCheck={false} required placeholder="webcal://p00-caldav.icloud.com/published/2/…" value={link} onChange={event => setLink(event.target.value)} />
   <p className="cal-sync-note">{adding ? 'Share each calendar as Public in Apple Calendar. One link per calendar, no Apple password needed.' : 'In Apple Calendar, share a calendar as Public and paste its link. Anyone with the link can view that calendar. Read only, and no Apple password needed.'}</p>
  </div>}
  {feedback}
  <div className="cal-sync-actions">
   <button type="submit" className="btn cal-sync-go sm" disabled={working || (provider === 'apple' && !link.trim())}>{adding ? (working ? 'Adding…' : 'Add') : working ? 'Connecting…' : provider === 'google' ? 'Continue to Google' : 'Connect'}</button>
   <button type="button" className="btn ghost sm" onClick={cancel} disabled={working}>Cancel</button>
  </div>
 </form>;
}
