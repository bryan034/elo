"use client";
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { disconnectCalendar, loadCalendars, removeCalendar, syncCalendars, type CalendarConnection, type CalendarProvider, type CalendarRef, type CalendarState } from '@/lib/api/calendars';
import { emitWorkspaceChanged } from '@/lib/workspace-events';
import { isAbortError, errorText } from '@/lib/errors';
import { CalendarConnectFlow, providerName, type FlowMode } from './calendar-connect-flow';
import '@/styles/calendar-sync.css';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; state: CalendarState };
type Action = 'sync' | `disconnect:${CalendarProvider}` | `remove:${CalendarProvider}:${string}`;

const syncedFormat = new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' });
const syncedText = (value: string | null) => value ? `Last synced ${syncedFormat.format(new Date(value))}` : 'Not synced yet';
const TITLE = 'Your synced Calendars [Optional]';
const countText = (count: number) => `${count} ${count === 1 ? 'calendar' : 'calendars'}`;

const PROVIDERS: CalendarProvider[] = ['google', 'apple'];

const logos: Record<CalendarProvider, ReactNode> = {
 google: <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.8-6.8C35.7 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" /><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z" /><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" /><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" /></svg>,
 apple: <svg width="17" height="20" viewBox="0 0 384 512" fill="currentColor"><path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" /></svg>,
};

const ProviderLogo = ({ provider }: { provider: CalendarProvider }) => <span className="cal-sync-logo" aria-hidden="true">{logos[provider]}</span>;

function ConnectionCard({ connection, busy, locked, confirming, flow, onRefresh, onAskDisconnect, onCancelDisconnect, onDisconnect, onRemove, onOpenFlow }: {
 connection: CalendarConnection; busy: Action | null; locked: boolean; confirming: boolean; flow: ReactNode;
 onRefresh: () => void; onAskDisconnect: () => void; onCancelDisconnect: () => void; onDisconnect: () => void;
 onRemove: (calendar: CalendarRef) => void; onOpenFlow: () => void;
}) {
 const { provider, calendars, destination } = connection;
 const name = providerName[provider];
 const disconnecting = busy === `disconnect:${provider}`;
 const choosing = provider === 'google' && !!flow;
 return <li className={`cal-sync-card${flow ? ' is-open' : ''}`}>
  <div className="cal-sync-row">
   <ProviderLogo provider={provider} />
   <div className="cal-sync-main">
    <div className="cal-sync-title"><h4>{name}</h4><span>Connected</span></div>
    <p>{`Busy time from ${countText(calendars.length)}${provider === 'apple' ? ' · read only' : ''}`}</p>
    {provider === 'google' && <p>{destination ? `Adding study sessions to ${destination}` : 'Not adding study sessions'}</p>}
    {connection.error && <p className="cal-sync-error" role="alert">{connection.error}</p>}
   </div>
   {confirming ? <div className="cal-sync-confirm" role="group" aria-label={`Disconnect ${name}`}>
    <p>elo will stop reading your busy times and updating your calendar. Existing events will stay in your calendar.</p>
    <div className="cal-sync-actions">
     <button type="button" className="btn cal-sync-go sm" onClick={onDisconnect} disabled={locked}>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</button>
     <button type="button" className="btn ghost sm" onClick={onCancelDisconnect} disabled={disconnecting}>Keep connected</button>
    </div>
   </div> : <div className="cal-sync-actions">
    <button type="button" className="btn ghost sm" onClick={onRefresh} disabled={locked} aria-label={`Refresh ${name}`}>{busy === 'sync' ? 'Refreshing…' : 'Refresh'}</button>
    <button type="button" className="btn ghost sm" onClick={onAskDisconnect} disabled={locked} aria-label={`Disconnect ${name}`}>Disconnect</button>
   </div>}
  </div>
  <ul className="cal-sync-calendars" aria-label={`${name} calendars`}>{calendars.map(calendar => <li key={calendar.id}>
   <span className="cal-sync-dot" aria-hidden="true" />
   <span className="cal-sync-name">{calendar.name}</span>
   <span className="cal-sync-status">Connected</span>
   <button type="button" className="cal-sync-remove" onClick={() => onRemove(calendar)} disabled={locked || choosing} aria-label={`Remove ${calendar.name}`}>{busy === `remove:${provider}:${calendar.id}` ? 'Removing…' : 'Remove'}</button>
  </li>)}</ul>
  <div className="cal-sync-more">{flow || <button type="button" className="btn ghost sm" onClick={onOpenFlow} disabled={locked}>{provider === 'apple' ? '+ Add another calendar' : 'Choose calendars'}</button>}</div>
  <p className="cal-sync-meta">{syncedText(connection.synced_at)}</p>
 </li>;
}

export function CalendarConnections({ heading = true }: { heading?: boolean }) {
 const { token } = useProfile();
 const [load, setLoad] = useState<Load>({ status: 'loading' });
 const [connecting, setConnecting] = useState<CalendarProvider | null>(null);
 const [confirming, setConfirming] = useState<CalendarProvider | null>(null);
 const [busy, setBusy] = useState<Action | null>(null);
 const [flowWorking, setFlowWorking] = useState(false);
 const [notice, setNotice] = useState('');
 const [failure, setFailure] = useState('');

 const fetchState = useCallback((signal?: AbortSignal) => {
  if (!token) return;
  setLoad({ status: 'loading' });
  loadCalendars(token, signal)
   .then(state => setLoad({ status: 'ready', state }))
   .catch(cause => { if (!isAbortError(cause)) setLoad({ status: 'error', message: errorText(cause, 'We couldn’t load your calendar connections.') }); });
 }, [token]);

 useEffect(() => {
  const controller = new AbortController();
  fetchState(controller.signal);
  return () => controller.abort();
 }, [fetchState]);

 const run = async (action: Action, work: () => Promise<CalendarState>, done: string, fallback: string) => {
  if (busy) return;
  setBusy(action); setNotice(''); setFailure('');
  try {
   const state = await work();
   emitWorkspaceChanged('roadmap');
   setLoad({ status: 'ready', state });
   setConfirming(null);
   setConnecting(current => current && connected.has(current) && !state.connections.some(item => item.provider === current) ? null : current);
   setNotice(action === 'sync' && state.connections.some(item => item.error) ? '' : done);
  } catch (cause) { setFailure(errorText(cause, fallback)); }
  finally { setBusy(null); }
 };

 const state = load.status === 'ready' ? load.state : null;
 const connected = new Set(state?.connections.map(item => item.provider));
 const googleSoon = process.env.NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON === 'true';
 const listed = PROVIDERS.filter(provider => connected.has(provider) || state?.available.includes(provider) || (provider === 'google' && googleSoon));

 const openFlow = (provider: CalendarProvider) => { setNotice(''); setFailure(''); setConfirming(null); setConnecting(provider); };
 const flow = (provider: CalendarProvider, mode: FlowMode, done: string) => connecting === provider && token
  ? <CalendarConnectFlow provider={provider} token={token} mode={mode} onWorkingChange={setFlowWorking}
   onCancel={() => setConnecting(null)}
   onConnected={next => { emitWorkspaceChanged('roadmap'); setLoad({ status: 'ready', state: next }); setConnecting(null); setNotice(done); }} />
  : null;

 return <section className="cal-sync" aria-labelledby={heading ? 'cal-sync-title' : undefined} aria-label={heading ? undefined : TITLE}>
  {heading && <h3 id="cal-sync-title">{TITLE}</h3>}
  <p className="cal-sync-lead">Pip plans around the events in your synced calendars, never adding sessions that clash with them.</p>
  {load.status === 'loading' && <p className="cal-sync-note" role="status">Loading your calendar connections…</p>}
  {load.status === 'error' && <div className="cal-sync-error" role="alert"><p>{load.message}</p><button type="button" className="btn ghost sm" onClick={() => fetchState()}>Try again</button></div>}
  {state && listed.length > 0 && <ul className="cal-sync-list">{listed.map(provider => {
   const name = providerName[provider];
   const connection = state.connections.find(item => item.provider === provider);
   if (connection) return <ConnectionCard key={provider} connection={connection} busy={busy} locked={busy !== null || flowWorking} confirming={confirming === provider}
    flow={provider === 'apple' ? flow(provider, 'add', 'Calendar added.') : flow(provider, 'choose', 'Calendars updated.')}
    onOpenFlow={() => openFlow(provider)}
    onRefresh={() => void run('sync', () => syncCalendars(token!), 'Calendars refreshed.', 'We couldn’t refresh your calendars. Try again.')}
    onAskDisconnect={() => { setConfirming(provider); setNotice(''); setFailure(''); }}
    onCancelDisconnect={() => setConfirming(null)}
    onDisconnect={() => void run(`disconnect:${provider}`, () => disconnectCalendar(token!, provider), `${name} disconnected.`, `We couldn’t disconnect ${name}. Try again.`)}
    onRemove={calendar => void run(`remove:${provider}:${calendar.id}`, () => removeCalendar(token!, provider, calendar.id), `${calendar.name} removed.`, `We couldn’t remove ${calendar.name}. Try again.`)} />;
   const soon = provider === 'google' && googleSoon;
   const form = soon ? null : flow(provider, 'connect', `${name} connected.`);
   return <li key={provider} className={`cal-sync-card${form ? ' is-open' : ''}${soon ? ' is-soon' : ''}`}>
    <div className="cal-sync-head">
     <ProviderLogo provider={provider} />
     <h4>{soon ? `${name} (coming soon)` : name}</h4>
     {!form && <button type="button" className="btn ghost sm" aria-label={`Connect ${name}`} disabled={soon || busy !== null || flowWorking} onClick={() => openFlow(provider)}>Connect</button>}
    </div>
    {form}
   </li>;
  })}</ul>}
  {state && listed.length === 0 && <p className="cal-sync-note">Calendar connections aren’t available right now.</p>}
  <p className="cal-sync-live" role="status" aria-live="polite">{notice}</p>
  {failure && <p className="cal-sync-error" role="alert">{failure}</p>}
 </section>;
}
