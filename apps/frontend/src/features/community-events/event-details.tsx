'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog, type ConfirmOptions } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import {
  changeCommunityEvent, communityPath, discardEventDraft, loadEventAttendees, type CommunityEvent, type EventAction, type EventChange,
} from '@/lib/api/community-events';
import { SocialsError } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';
import { editable, eventLocation, eventStatus, eventWhen } from './event-fields';

type PendingChange = EventChange | { action: 'discard'; expected_version: number };
const dialogs: Record<PendingChange['action'], ConfirmOptions> = {
  discard: {
    title: 'Discard this draft?', confirmLabel: 'Discard draft', cancelLabel: 'Keep draft', tone: 'danger',
    body: 'This permanently removes the draft, including its private meeting link.',
  },
  register: {
    title: 'Register for this event?', confirmLabel: 'Confirm registration', cancelLabel: 'Go back',
    body: 'The organiser will see your name. This free event will appear in Going and your Calendar.',
  },
  withdraw: {
    title: 'Withdraw your registration?', confirmLabel: 'Withdraw registration', cancelLabel: 'Keep my seat', tone: 'danger',
    body: 'You’ll give up your seat and remove this event from your Calendar.',
  },
  publish: {
    title: 'Publish this event?', confirmLabel: 'Publish event', cancelLabel: 'Keep draft',
    body: 'elo members will see your name and event details. Only confirmed attendees can see a private meeting link.',
  },
  close: {
    title: 'Close registration?', confirmLabel: 'Close registration', cancelLabel: 'Keep open', tone: 'danger',
    body: 'Registered attendees keep their seats. You won’t be able to reopen registration.',
  },
  cancel: {
    title: 'Cancel this event?', confirmLabel: 'Cancel event', cancelLabel: 'Keep event', tone: 'danger',
    body: 'This removes the event from everyone’s Calendar and closes registration permanently. Attendees will see it as cancelled.',
  },
};

const messages: Record<EventAction, string> = {
  register: 'Registration confirmed. The event is in Going and your Calendar.',
  withdraw: 'Registration withdrawn. Your seat is available again.',
  publish: 'Event published. You can now share its link.',
  close: 'Registration closed. Confirmed attendees keep their seats.',
  cancel: 'Event cancelled. It has been removed from your Calendar.',
};

function Attendees({ token, source, refresh }: { token: string; source: CommunityEvent; refresh: () => void }) {
  const load = useCallback((marker: string, signal: AbortSignal) => loadEventAttendees(marker, source.id, signal), [source]);
  const { state, retry } = useSection(load, token);
  return <section className="community-attendees" aria-labelledby="community-attendees-title">
    <div className="community-heading">
      <h3 id="community-attendees-title">Attendees</h3>
      <button type="button" className="community-text-button" onClick={refresh}>Refresh attendees</button>
    </div>
    <p>Only you can see this list.</p>
    {state.status === 'loading' && <CardSkeleton label="Loading attendees"/>}
    {state.status === 'error' && <div className="community-feedback" role="alert">
      <p>{state.message}</p>
      <button type="button" className="btn ghost" onClick={retry}>Retry attendee list</button>
    </div>}
    {state.status === 'ready' && (state.data.length ? <ul aria-live="polite">
      {state.data.map((person, index) => <li key={person.registered_at + index}>
        <strong>{person.name}</strong>
        <span>Registered <time dateTime={person.registered_at}>{eventWhen(person.registered_at)}</time></span>
      </li>)}
    </ul> : <p>No one has registered yet.</p>)}
  </section>;
}

function ShareEvent({ id }: { id: string }) {
  const [feedback, setFeedback] = useState('');
  const [fallback, setFallback] = useState('');
  async function copy() {
    const link = new URL(communityPath(id), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setFeedback('Event link copied.');
      setFallback('');
    } catch {
      setFallback(link);
      setFeedback('Select and copy the event link below.');
    }
  }
  return <div className="community-share">
    <button type="button" className="community-text-button" onClick={copy}><Icon name="link"/>Copy event link</button>
    <span role="status">{feedback}</span>
    {fallback && <input aria-label="Event link" value={fallback} readOnly onFocus={action => action.target.select()}/>}
  </div>;
}

function Reservation({ event, choose }: { event: CommunityEvent; choose: (action: PendingChange['action']) => void }) {
  const host = event.viewer === 'organiser';
  const active = event.status === 'published' || event.status === 'closed';
  const registered = event.viewer === 'attendee';
  const count = event.capacity !== null && event.remaining_seats !== null ? event.capacity - event.remaining_seats : 0;
  return <aside className="community-reservation" aria-label="Event registration">
    <strong className={'community-state is-' + event.status}>{eventStatus(event)}</strong>
    <div className="community-fact"><Icon name="cal"/><span>{eventWhen(event.starts_at, event.ends_at)}</span></div>
    <div className="community-fact"><Icon name={event.format === 'online' ? 'link' : 'pin'}/>
      <div>{eventLocation(event)}
        {event.format === 'online' && active && !host && !registered && <small>Confirmed attendees get the meeting link.</small>}
      </div>
    </div>
    {event.capacity !== null && event.remaining_seats !== null && <div className="community-capacity">
      <div className="community-fact"><Icon name="people"/>
        <span>{host ? count + ' of ' + event.capacity + ' registered'
          : event.remaining_seats + (event.remaining_seats === 1 ? ' seat left' : ' seats left') + ' out of ' + event.capacity}</span>
      </div>
      <meter min={0} max={event.capacity} value={count} aria-label="Seats taken"/>
    </div>}
    {event.registration_deadline && event.status === 'published' &&
      <p className="community-deadline">Registration closes <time dateTime={event.registration_deadline}>{eventWhen(event.registration_deadline)}</time>.</p>}
    {event.status === 'draft' && <p>Only you can see this draft.</p>}
    {event.status === 'cancelled' && <p>The organiser cancelled this event.</p>}
    <div className="community-controls">
      {active && event.meeting_url && (host || registered) &&
        <a href={event.meeting_url} target="_blank" rel="noopener noreferrer" className="btn pri">Join online ↗</a>}
      {event.viewer === 'visitor' && event.registration_open &&
        <button type="button" className="btn pri" onClick={() => choose('register')}>Register for free</button>}
      {registered && active && !event.started &&
        <button type="button" className="btn ghost" onClick={() => choose('withdraw')}>Withdraw registration</button>}
      {host && event.status === 'draft' &&
        <button type="button" className="btn pri" onClick={() => choose('publish')}>Publish event</button>}
      {editable(event) && <Link href={'/events/hosting/' + event.id + '/edit'} className="btn ghost">
        <Icon name="edit"/>{event.status === 'draft' ? 'Edit draft' : 'Edit event'}
      </Link>}
      {host && event.status === 'draft' &&
        <button type="button" className="community-text-button is-danger" onClick={() => choose('discard')}>Discard draft</button>}
      {host && event.status === 'published' &&
        <button type="button" className="btn ghost" onClick={() => choose('close')}>Close registration</button>}
      {host && active &&
        <button type="button" className="community-text-button is-danger" onClick={() => choose('cancel')}>Cancel event</button>}
    </div>
  </aside>;
}

export function EventDetails({ token, initial, refresh, stale }: {
  token: string; initial: CommunityEvent; refresh: () => void; stale: boolean;
}) {
  const [changed, setChanged] = useState<CommunityEvent>();
  const event = changed && changed.version > initial.version ? changed : initial;
  const router = useRouter();
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState('');
  const operation = useRef<AbortController | null>(null);
  const host = event.viewer === 'organiser';

  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (pending) return;
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    const moments = [event.registration_deadline, event.starts_at, event.ends_at]
      .flatMap(value => value ? [Date.parse(value)] : []).filter(time => time > Date.now());
    const wait = Math.min(...moments) - Date.now();
    const timer = wait < 2_147_483_647 ? window.setTimeout(refresh, wait + 100) : undefined;
    const poll = event.status === 'published' || event.status === 'closed' ? window.setInterval(visible, 60_000) : undefined;
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.clearTimeout(timer);
      window.clearInterval(poll);
    };
  }, [event, pending, refresh]);

  function choose(action: PendingChange['action']) {
    setMessage('');
    setError('');
    setConflict('');
    setPending(action === 'discard' ? { action, expected_version: event.version }
      : { action, mutation_id: crypto.randomUUID(), expected_version: event.version });
  }

  async function confirm() {
    if (!pending || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setSaving(true);
    setError('');
    try {
      if (pending.action === 'discard') {
        await discardEventDraft(token, event.id, pending.expected_version, controller.signal);
        if (!controller.signal.aborted) router.replace('/events/hosting');
        return;
      }
      const updated = await changeCommunityEvent(token, event.id, pending, controller.signal);
      if (controller.signal.aborted) return;
      setChanged(updated);
      if (stale) refresh();
      setMessage(messages[pending.action]);
      setPending(null);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof SocialsError && [403, 404, 409].includes(cause.status)) {
        setPending(null);
        setConflict(cause.message);
        refresh();
      } else {
        setError(errorText(cause, 'We couldn’t confirm the change. Try again.'));
      }
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return <article className="community-detail">
    <header className="community-intro">
      <h2>{event.title}</h2>
      {stale && <div className="community-feedback" role="status">
        <p>We couldn’t refresh this event. You’re seeing the last available details.</p>
        <button type="button" className="btn ghost" onClick={refresh}>Try again</button>
      </div>}
      <p>Hosted by <strong>{event.organiser_name}</strong></p>
      {event.status !== 'draft' && event.status !== 'cancelled' && <ShareEvent id={event.id}/>}
      {message && event.version === changed?.version && event.status === changed.status &&
        <p role="status" className="community-success">{message}</p>}
      {conflict && <p role="alert" className="community-error">{conflict}</p>}
    </header>
    <Reservation event={stale ? { ...event, meeting_url: null } : event} choose={choose}/>
    <div className="community-about">
      <section>
        <h3>About this event</h3>
        <p className="community-description">{event.description || 'Add a description before publishing.'}</p>
        <dl>
          {event.category && <div><dt>Category</dt><dd>{event.category}</dd></div>}
          {event.industries.length > 0 && <div><dt>Industries</dt><dd>{event.industries.join(', ')}</dd></div>}
          {event.skills.length > 0 && <div><dt>Skills</dt><dd>{event.skills.join(', ')}</dd></div>}
        </dl>
      </section>
      {host && !stale && event.status !== 'draft' && <Attendees token={token} source={initial} refresh={refresh}/>}
    </div>
    {pending && createPortal(<ConfirmDialog {...dialogs[pending.action]} onConfirm={confirm} onCancel={() => setPending(null)}
      busy={saving} error={error} confirmLabel={saving ? 'Saving…' : dialogs[pending.action].confirmLabel}>
      <p className="community-confirmation"><strong>{event.title}</strong><br/>{eventWhen(event.starts_at, event.ends_at)}</p>
    </ConfirmDialog>, document.body)}
  </article>;
}
