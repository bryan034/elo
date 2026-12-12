"use client";
import { useCallback, useEffect, useState } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { disconnectCalendar, loadCalendars, syncCalendars, type CalendarConnection, type CalendarProvider, type CalendarState } from '@/lib/api/calendars';
import { emitWorkspaceChanged } from '@/lib/workspace-events';
import { isAbortError, errorText } from '@/lib/errors';
import { CalendarConnectFlow, providerName } from './calendar-connect-flow';
import '@/styles/calendar-sync.css';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; state: CalendarState };
type Action = 'sync' | `disconnect:${CalendarProvider}`;

const syncedFormat = new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' });
const syncedText = (value: string | null) => value ? `Last synced ${syncedFormat.format(new Date(value))}` : 'Not synced yet';
const countText = (count: number) => `${count} ${count === 1 ? 'calendar' : 'calendars'}`;

function ConnectionRow({ connection, busy, confirming, onRefresh, onAskDisconnect, onCancelDisconnect, onDisconnect }: {
 connection: CalendarConnection; busy: Action | null; confirming: boolean;
 onRefresh: () => void; onAskDisconnect: () => void; onCancelDisconnect: () => void; onDisconnect: () => void;
}) {
 const name = providerName[connection.provider];
 const disconnecting = busy === `disconnect:${connection.provider}`;
 return <li className="cal-sync-row">
  <div className="cal-sync-main">
   <h4>{name}</h4>
   <p>Checking {countText(connection.names.length)} for busy time{connection.names.length > 0 && <>: {connection.names.join(', ')}</>}</p>
   <p>{connection.destination ? `Adding study sessions to ${connection.destination}` : 'Not adding study sessions'}</p>
   <p className="cal-sync-meta">{syncedText(connection.synced_at)}</p>
   {connection.error && <p className="cal-sync-error" role="alert">{connection.error}</p>}
  </div>
  {confirming ? <div className="cal-sync-confirm" role="group" aria-label={`Disconnect ${name}`}>
   <p>elo will stop reading your busy times and updating your calendar. Existing events will stay in your calendar.</p>
   <div className="cal-sync-actions">
    <button type="button" className="btn pri sm" onClick={onDisconnect} disabled={busy !== null}>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</button>
    <button type="button" className="btn ghost sm" onClick={onCancelDisconnect} disabled={disconnecting}>Keep connected</button>
   </div>
  </div> : <div className="cal-sync-actions">
   <button type="button" className="btn ghost sm" onClick={onRefresh} disabled={busy !== null} aria-label={`Refresh ${name}`}>{busy === 'sync' ? 'Refreshing…' : 'Refresh'}</button>
   <button type="button" className="btn ghost sm" onClick={onAskDisconnect} disabled={busy !== null} aria-label={`Disconnect ${name}`}>Disconnect</button>
  </div>}
 </li>;
}

export function CalendarConnections() {
 const { token } = useProfile();
 const [load, setLoad] = useState<Load>({ status: 'loading' });
 const [connecting, setConnecting] = useState<CalendarProvider | null>(null);
 const [confirming, setConfirming] = useState<CalendarProvider | null>(null);
 const [busy, setBusy] = useState<Action | null>(null);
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
   setNotice(action === 'sync' && state.connections.some(item => item.error) ? '' : done);
  } catch (cause) { setFailure(errorText(cause, fallback)); }
  finally { setBusy(null); }
 };

 const state = load.status === 'ready' ? load.state : null;
 const connected = new Set(state?.connections.map(item => item.provider));
 const offered = state?.available.filter(provider => !connected.has(provider)) ?? [];

 return <section className="cal-sync" aria-labelledby="cal-sync-title">
  <h3 id="cal-sync-title">Your other calendars</h3>
  <p className="cal-sync-lead">Optional. elo checks for changes every minute and plans around your events. They appear in elo only as “Busy”.</p>
  {load.status === 'loading' && <p className="cal-sync-note" role="status">Loading your calendar connections…</p>}
  {load.status === 'error' && <div className="cal-sync-error" role="alert"><p>{load.message}</p><button type="button" className="btn ghost sm" onClick={() => fetchState()}>Try again</button></div>}
  {state && state.connections.length > 0 && <ul className="cal-sync-list">{state.connections.map(connection => <ConnectionRow key={connection.provider} connection={connection} busy={busy} confirming={confirming === connection.provider}
   onRefresh={() => void run('sync', () => syncCalendars(token!), 'Calendars refreshed.', 'We couldn’t refresh your calendars. Try again.')}
   onAskDisconnect={() => { setConfirming(connection.provider); setNotice(''); setFailure(''); }}
   onCancelDisconnect={() => setConfirming(null)}
   onDisconnect={() => void run(`disconnect:${connection.provider}`, () => disconnectCalendar(token!, connection.provider), `${providerName[connection.provider]} disconnected.`, `We couldn’t disconnect ${providerName[connection.provider]}. Try again.`)} />)}</ul>}
  {state && connecting && token && <CalendarConnectFlow provider={connecting} token={token}
   onCancel={() => setConnecting(null)}
   onConnected={next => { emitWorkspaceChanged('roadmap'); setLoad({ status: 'ready', state: next }); setConnecting(null); setNotice(`${providerName[connecting]} connected.`); }} />}
  {state && !connecting && offered.length > 0 && <div className="cal-sync-actions">{offered.map(provider => <button key={provider} type="button" className="btn ghost sm" disabled={busy !== null} onClick={() => { setNotice(''); setFailure(''); setConnecting(provider); }}>Connect {providerName[provider]}</button>)}</div>}
  {state && state.available.length === 0 && state.connections.length === 0 && <p className="cal-sync-note">Calendar connections aren’t available right now.</p>}
  <p className="cal-sync-live" role="status" aria-live="polite">{notice}</p>
  {failure && <p className="cal-sync-error" role="alert">{failure}</p>}
 </section>;
}
