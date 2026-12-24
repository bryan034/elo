"use client";

import { useCallback, useEffect, useState } from 'react';
import { loadChatSlots, requestChat, SocialsError, type ChatBooking, type ChatDuration, type ChatSlot, type Expert } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { ChatDialog, chatTime, useChatCommand } from './chat-controls';
import { clearChatRequest, rememberChatRequest, type PendingChatRequest } from './pending-chat-request';

type Choice = { slot: ChatSlot; duration: ChatDuration };
type Attempt = Pick<PendingChatRequest, 'payload' | 'time'>;
type RequestState =
 | { kind: 'choosing'; choice?: Choice }
 | { kind: 'taken' }
 | { kind: 'paused' | 'missing' }
 | ({ kind: 'unconfirmed' } & Attempt);

function TimePicker({ token, expertId, choice, select, busy, refresh }: {
 token: string; expertId: string; choice?: Choice; select: (choice?: Choice) => void; busy: boolean; refresh: () => void;
}) {
 const load = useCallback((marker: string, signal: AbortSignal) => loadChatSlots(marker, expertId, signal), [expertId]);
 const { state, retry } = useSection(load, token);
 const [preferred, setPreferred] = useState<ChatDuration>(30);
 const empty = state.status === 'ready' && state.data.length === 0;
 useEffect(() => { if (empty) refresh(); }, [empty, refresh]);
 if (state.status === 'loading') return <CardSkeleton label="Loading available times" lines={1}/>;
 if (state.status === 'error') return <div role="alert"><p>{state.message}</p><button type="button" className="btn ghost sm" onClick={retry}>Retry times</button></div>;
 if (!state.data.length) return <p role="status">No upcoming times. Check back later.</p>;

 const durations = Array.from(new Set(state.data.flatMap(slot => slot.durations))).sort((a, b) => a - b);
 const duration = durations.includes(preferred) ? preferred : durations[0];
 const available = state.data.filter(slot => slot.durations.includes(duration))
  .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));

 return <>
  <fieldset disabled={busy}>
   <legend>How long?</legend>
   <div className="socials-options">
    {durations.map(value => <label key={value}><input type="radio" name="duration" checked={duration === value}
     onChange={() => { setPreferred(value); select(); }}/> {value === 60 ? '1 hour' : '30 minutes'}</label>)}
   </div>
  </fieldset>
  <fieldset disabled={busy}>
   <legend>Singapore time</legend>
   <div className="socials-options">
    {available.map(slot => <label key={slot.id}><input type="radio" name="time" checked={choice?.slot.id === slot.id}
     onChange={() => select({ slot, duration })}/> {chatTime(slot.starts_at)}</label>)}
   </div>
  </fieldset>
 </>;
}

export function ChatRequest({ owner, expert, restored, token, hidden, unavailable, onClose, onSaved, refresh }: {
 owner: string; expert: Pick<Expert, 'id' | 'name'>; restored?: PendingChatRequest;
 token: string; hidden: boolean; onClose: (unconfirmed: boolean) => void; onSaved: (booking: ChatBooking) => void; refresh: () => void;
 unavailable?: 'paused' | 'missing';
}) {
 const [canReload, setCanReload] = useState(true);
 const command = useChatCommand<Attempt['payload'] & { time: string }, ChatBooking>(({ time, ...payload }) => {
  setCanReload(rememberChatRequest(owner, { expertName: expert.name, time, payload }));
  return requestChat(token, payload);
 });
 const [state, setState] = useState<RequestState>(restored ? { kind: 'unconfirmed', ...restored } : { kind: 'choosing' });
 const [revision, setRevision] = useState(0);
 const [question, setQuestion] = useState(restored?.payload.question ?? '');
 const [adult, setAdult] = useState(!!restored);
 const choice = state.kind === 'choosing' ? state.choice : undefined;
 const unconfirmed = state.kind === 'unconfirmed';
 const blocked = state.kind === 'paused' || state.kind === 'missing' ? state.kind : !unconfirmed && unavailable;
 const disabled = command.busy || unconfirmed || !!blocked;

 useEffect(() => {
  if (choice && (hidden || blocked)) setState({ kind: 'choosing' });
 }, [choice, hidden, blocked]);

 function taken() {
  command.reset();
  setState({ kind: 'taken' });
  setRevision(value => value + 1);
 }

 function submit({ payload, time }: Attempt) {
  void command.run({ ...payload, time }, booking => {
   clearChatRequest(payload.mutation_id);
   if (booking.status === 'slot_unavailable') taken();
   else onSaved(booking);
  }, cause => {
   if (!(cause instanceof SocialsError) || cause.status >= 500 || cause.status === 408 || cause.code === 'busy') {
    setState({ kind: 'unconfirmed', payload, time });
    return;
   }
   clearChatRequest(payload.mutation_id);
   if (cause.code === 'slot_unavailable' || cause.code === 'invalid_slot') return taken();
   if (cause.code === 'requests_paused' || cause.code === 'expert_not_found') {
    command.reset();
    setState({ kind: cause.code === 'requests_paused' ? 'paused' : 'missing' });
    refresh();
   } else if (unconfirmed) setState({ kind: 'choosing' });
  });
 }

 if (hidden) return null;
 return <ChatDialog title={`Request a chat with ${expert.name}`} close={() => onClose(unconfirmed)} busy={command.busy}>
  <form className="socials-form" onSubmit={event => {
   event.preventDefault();
   if (unconfirmed) return submit(state);
   if (!choice || !adult || blocked) return;
   submit({ time: choice.slot.starts_at, payload: {
    mutation_id: crypto.randomUUID(), expert_id: expert.id, slot_id: choice.slot.id, slot_version: choice.slot.version,
    duration_minutes: choice.duration, question: question.trim(), adult_attested: true,
   } });
  }}>
   {state.kind === 'taken' && <p role="alert" className="socials-error">That time was taken. Choose another time.</p>}
   {blocked ? <p role="alert" className="socials-error">{blocked === 'missing' ? 'This expert listing is no longer available.' : 'This expert is not taking new requests.'}</p>
    : unconfirmed ? <p>{chatTime(state.time)} · {state.payload.duration_minutes} minutes</p>
    : <TimePicker key={revision} token={token} expertId={expert.id} choice={choice} select={next => setState({ kind: 'choosing', choice: next })} busy={command.busy} refresh={refresh}/>}
   {!blocked && <p className="small">Your expert will share a meeting link when they accept.</p>}
   <label>What would you like to ask? <span className="small">Optional</span>
    <textarea value={question} maxLength={1000} rows={3} disabled={disabled} onChange={event => setQuestion(event.target.value)} placeholder="What does a typical week in your role look like?"/>
   </label>
   {!blocked && <label className="socials-check"><input type="checkbox" checked={adult} disabled={disabled} onChange={event => setAdult(event.target.checked)}/> I confirm I’m 18 or over.</label>}
   {unconfirmed ? <p role="alert" className="socials-error">We couldn't confirm your request. Retry the same request to check.
    {!canReload && ' Keep this page open. Your browser couldn’t save the request for a reload.'}</p>
    : !blocked && command.error && <p role="alert" className="socials-error">{command.error}</p>}
   {!blocked && <button className="btn pri socials-submit" disabled={command.busy || (!unconfirmed && (!choice || !adult))}>
    {command.busy ? 'Sending request…' : unconfirmed ? 'Retry same request' : 'Send request'}
   </button>}
  </form>
 </ChatDialog>;
}
