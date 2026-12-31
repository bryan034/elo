'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WorkspaceLink } from '@/components/ui/workspace-link';
import { CardSkeleton, EmptyState } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { discoverCommunityEvents } from '@/lib/api/community-events';
import { loadExternalEvents, type ExternalEvent } from '@/lib/api/external-events';
import { useSection } from '@/lib/api/workspace-summary';
import { featureFlags } from '@/lib/feature-flags';
import { agenda, emptyFilters, matchesFilters, type DiscoveryView } from './agenda';
import { DiscoveryFilters } from './event-filters';
import { EventRow } from './event-row';

const memberMatches = (token: string, signal: AbortSignal) => discoverCommunityEvents(token, signal, true);
const headings = { 'for-you': 'For you', explore: 'Explore events', saved: 'Saved events' };

export function EventDiscovery({ view }: { view: DiscoveryView }) {
  const { account, token } = useProfile();
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' || !featureFlags.eventDiscovery || !account || !token) return null;
  return <Discovery key={account.id + ':' + token + ':' + view} token={token} view={view}/>;
}

function Discovery({ token, view }: { token: string; view: DiscoveryView }) {
  const includeCommunity = view !== 'saved' && featureFlags.eventHosting;
  const bookmarkRevision = useRef(0);
  const loadListings = useCallback(async (session: string, signal: AbortSignal) => {
    const revision = bookmarkRevision.current;
    const result = await loadExternalEvents(session, signal, view === 'for-you');
    return { ...result, revision };
  }, [view]);
  const external = useSection(loadListings, token);
  const community = useSection(view === 'for-you' ? memberMatches : discoverCommunityEvents, includeCommunity ? token : undefined);
  const [filters, changeFilters] = useState(emptyFilters);
  const [changes, setChanges] = useState<Record<string, { saved: boolean; revision: number }>>({});
  const [notice, setNotice] = useState('');
  const polls = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const data = external.state.status === 'ready' ? external.state.data : null;
  const native = community.state.status === 'ready' ? community.state.data : null;
  const refreshing = data?.feeds.some(feed => feed.status === 'refreshing');
  const loading = external.state.status === 'loading' || (includeCommunity && community.state.status === 'loading');
  const issues: string[] = [];
  const stale = data?.feeds.filter(feed => feed.status === 'stale').map(feed => feed.name);
  const missing = data?.feeds.filter(feed => feed.status === 'unavailable').map(feed => feed.name);
  if (external.state.status === 'error') issues.push('External events couldn’t load.');
  if (includeCommunity && community.state.status === 'error') issues.push('Community events couldn’t load.');
  if (stale?.length) issues.push('Showing earlier listings from ' + stale.join(' and ') + '.');
  if (missing?.length) issues.push('No current listings from ' + missing.join(' and ') + '.');
  if (data?.matching_limited || native?.matching_limited) issues.push('Some goal or skill information couldn’t load. Matches may be incomplete.');

  useEffect(() => {
    if (!refreshing || polls.current >= 6) return;
    const timer = window.setTimeout(() => {
      polls.current++;
      external.retry();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [data, refreshing, external.retry]);

  const items = useMemo(() => {
    const listings = data?.items.map(item => {
      const change = changes[item.id];
      return change && change.revision > data.revision ? { ...item, saved: change.saved } : item;
    }) ?? [];
    return agenda(listings, native?.items ?? [], view);
  }, [data, native, changes, view]);
  const invalid = !!filters.from && !!filters.to && filters.from > filters.to;
  const results = invalid ? [] : items.filter(item => matchesFilters(item, filters));
  const personal = view === 'for-you' && results.some(item => item.match_reasons?.length);
  const catalogueLoaded = data !== null && !missing?.length && (!includeCommunity || native !== null);
  const noResults = !loading && !refreshing && !results.length && !invalid;
  const update = (item: ExternalEvent, saved: boolean) => {
    const change = { saved, revision: ++bookmarkRevision.current };
    setChanges(previous => ({ ...previous, [item.id]: change }));
    setNotice((saved ? 'Saved ' : 'Removed ') + item.title + (saved ? '.' : ' from saved events.'));
    if (view === 'saved' && !saved) heading.current?.focus();
  };
  const retry = () => {
    polls.current = 0;
    external.retry();
    if (includeCommunity) community.retry();
  };

  return <section className="event-discovery" aria-labelledby="event-results-heading">
    <DiscoveryFilters items={items} filters={filters} change={changeFilters}/>
    {(issues.length > 0 || refreshing) && <div className="event-notice">
      <div role="status">
        {refreshing && <p>Waiting for the first listings from some sources.</p>}
        {issues.map(issue => <p key={issue}>{issue}</p>)}
      </div>
      <button type="button" className="btn ghost" onClick={retry}>Try again</button>
    </div>}
    <div className="event-results-heading">
      <h2 id="event-results-heading" ref={heading} tabIndex={-1}>{headings[view]}</h2>
      {!loading && !refreshing && !invalid && (items.length > 0 || catalogueLoaded) &&
        <span role="status">{results.length} {results.length === 1 ? 'event' : 'events'}</span>}
    </div>
    {view === 'for-you' && !!results.length && !loading && <p className="event-intro">
      {personal ? 'Matches for your goal and skills appear first.' : 'No close matches yet. Browse upcoming events in Singapore.'}
    </p>}
    <span role="status" className="visually-hidden">{notice}</span>
    {loading && <CardSkeleton label="Loading events"/>}
    {!!results.length && <ul className="event-agenda">
      {results.map(item => <EventRow key={item.kind + item.id} item={item} token={token} onChange={update}/>)}
    </ul>}
    {noResults && items.length > 0 && <EmptyState icon="search" title="No events match your search">
      Try different keywords or clear the filters.
    </EmptyState>}
    {noResults && !items.length && catalogueLoaded && (view === 'saved'
      ? <EmptyState icon="bookmark" title="No saved events yet">
        Save an external event to find it here. <WorkspaceLink href="/events/explore">Explore events</WorkspaceLink>
      </EmptyState>
      : <EmptyState icon="cal" title="No upcoming events">Check back later for new dates.</EmptyState>)}
  </section>;
}
