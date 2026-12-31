'use client';

import Link from 'next/link';
import { useCallback } from 'react';
import { PageSkeleton } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { canKeepEventData, communityPath, isCommunityEventId, loadCommunityEvent, loadGoing, loadHosting, type CommunityEvent } from '@/lib/api/community-events';
import { useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { EventDetails } from './event-details';
import { EventEditor } from './event-editor';
import { editable, eventDate, eventLocation, eventStatus, eventWhen } from './event-fields';
import '@/styles/community-events.css';

type Destination = { page: 'going' | 'hosting' | 'new' } | { page: 'details' | 'edit'; id: string };

function Failure({ message, retry }: { message: string; retry: () => void }) {
  return <div className="community-feedback" role="alert">
    <p>{message}</p>
    <button type="button" className="btn ghost" onClick={retry}>Try again</button>
  </div>;
}

function EventRow({ event, hosting }: { event: CommunityEvent; hosting: boolean }) {
  const date = event.starts_at ? eventDate(event.starts_at).split(' ') : null;
  return <li className="community-row">
    <div className="community-day" aria-hidden="true">
      {date ? <><strong>{date[1]}</strong>{date[2]}</> : <span>Draft</span>}
    </div>
    <div className="community-row-copy">
      <h4><Link href={communityPath(event.id)}>{event.title}</Link></h4>
      <p>{eventWhen(event.starts_at, event.ends_at)}</p>
      <p>{eventLocation(event)}{!hosting && ' with ' + event.organiser_name}</p>
    </div>
    <div className="community-row-state">
      <strong>{eventStatus(event)}</strong>
      {hosting && event.capacity !== null && event.remaining_seats !== null && event.status !== 'draft' &&
        <span>{event.capacity - event.remaining_seats} of {event.capacity} registered</span>}
    </div>
    <Link className="btn ghost" href={communityPath(event.id)} aria-label={(hosting ? 'Manage ' : 'View ') + event.title}>
      {hosting ? 'Manage' : 'View event'}
    </Link>
  </li>;
}

function Dashboard({ token, hosting }: { token: string; hosting: boolean }) {
  const { state, retry } = useSection(hosting ? loadHosting : loadGoing, token);
  const events = state.status === 'ready' ? [...state.data].sort((a, b) =>
    (a.starts_at ? Date.parse(a.starts_at) : 0) - (b.starts_at ? Date.parse(b.starts_at) : 0)) : [];
  const groups = [
    { title: 'Upcoming', items: events.filter(event => event.status === 'published' || event.status === 'closed') },
    { title: 'Drafts', items: events.filter(event => event.status === 'draft') },
    { title: 'Past', items: events.filter(event => event.status === 'completed').reverse() },
    { title: 'Cancelled', items: events.filter(event => event.status === 'cancelled').reverse() },
  ];
  return <section>
    <div className="community-heading">
      <h2>{hosting ? 'Events you host' : 'Events you’re going to'}</h2>
      {hosting && state.status === 'ready' && <Link href="/events/hosting/new" className="btn pri">Create event</Link>}
    </div>
    {state.status === 'loading' && <PageSkeleton label="Loading your events"/>}
    {state.status === 'error' && <Failure message={state.message} retry={retry}/>}
    {state.status === 'ready' && !events.length && <div className="community-empty">
      <h3>{hosting ? 'Host your first event' : 'No registrations yet'}</h3>
      <p>{hosting ? 'Start with a title. Save a private draft or publish a free event for elo members.'
        : 'When you register for an event, it will appear here and in your Calendar.'}</p>
      {!hosting && (featureFlags.eventDiscovery ? <Link href="/events" className="btn pri">Browse events</Link>
        : <p>Open an event link from an organiser to register.</p>)}
    </div>}
    {groups.map(group => group.items.length > 0 && <section key={group.title} className="community-group">
      <h3>{group.title}</h3>
      <ul>{group.items.map(event => <EventRow key={event.id} event={event} hosting={hosting}/>)}</ul>
    </section>)}
  </section>;
}

function SavedEvent({ token, id, edit }: { token: string; id: string; edit: boolean }) {
  const load = useCallback((marker: string, signal: AbortSignal) => loadCommunityEvent(marker, id, signal), [id]);
  const { state, retry } = useSection(load, token, canKeepEventData);
  if (state.status === 'loading') return <PageSkeleton label="Loading event"/>;
  if (state.status === 'error') return <Failure message={state.message} retry={retry}/>;
  const event = state.data;
  if (edit && !editable(event)) return <div className="community-feedback">
    <p role="alert">This event isn’t available to edit.</p>
    <Link href={communityPath(event.id)} className="btn ghost">View event</Link>
  </div>;
  if (edit) return <EventEditor token={token} initial={event}/>;
  return <EventDetails token={token} initial={event} refresh={retry} stale={!!state.refreshFailed}/>;
}

export function CommunityEvents(destination: Destination) {
  const { token, account } = useProfile();
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' || !featureFlags.eventHosting || !token || !account) return null;
  if ('id' in destination && !isCommunityEventId(destination.id)) {
    return <p className="community-feedback" role="alert">This event is unavailable. Check the link with the organiser.</p>;
  }
  const { page } = destination;
  const id = 'id' in destination ? destination.id : '';
  return <div className="community-events" key={[account.id, token, page, id].join(':')}>
    {page === 'new' ? <EventEditor token={token}/>
      : page === 'details' || page === 'edit' ? <SavedEvent token={token} id={id} edit={page === 'edit'}/>
      : <Dashboard token={token} hosting={page === 'hosting'}/>}
  </div>;
}
