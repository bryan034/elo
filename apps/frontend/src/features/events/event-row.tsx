import { useId, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { WorkspaceLink } from '@/components/ui/workspace-link';
import { bookmarkExternalEvent, type ExternalEvent } from '@/lib/api/external-events';
import { errorText } from '@/lib/errors';
import { calendarTile, schedule, type EventItem } from './agenda';

const prices = { free: 'Free', paid: 'Paid', unknown: 'Price not listed' };
const formats = { online: 'Online', in_person: 'In person', unknown: 'Format to be confirmed' };

function ExternalDetails({ item }: { item: ExternalEvent }) {
  const external = { target: '_blank', rel: 'noopener noreferrer' };
  const registration = item.registration_url;
  return <div className="event-details">
    {item.description && <p>{item.description}</p>}
    {item.industries.length > 0 && <p>{item.industries.join(', ')}</p>}
    {item.match_reasons.slice(1).map(reason => <p key={reason} className="event-match">{reason}</p>)}
    {item.date_only && item.starts_at && <p>Check the organiser’s site for session times.</p>}
    {item.requires_approval && registration && <p>The organiser reviews registration requests.</p>}
    {registration
      ? <div className="event-registration">
        <a className="btn pri" href={registration} {...external}>Register on {new URL(registration).hostname} ↗</a>
        <p>Complete registration outside elo. Saving an event doesn’t reserve a place.</p>
      </div>
      : <p className="event-closed">Registration has closed.</p>}
    <div className="event-credits">
      {registration !== item.official_url && !item.sources.some(source => source.url === item.official_url)
        && <a href={item.official_url} {...external}>Official event page ↗</a>}
      <span>Listed by</span>
      {item.sources.map(source => <a key={source.name + source.url} href={source.url} {...external}>{source.name} ↗</a>)}
    </div>
  </div>;
}

type Props = {
  item: EventItem;
  token: string;
  onChange: (item: ExternalEvent, saved: boolean) => void;
};

export function EventRow({ item, token, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const tile = item.starts_at && calendarTile(item.starts_at);
  const source = item.kind === 'external' ? [...new Set(item.sources.map(origin => origin.name))].join(' and ') : 'elo community';
  const venue = item.location_label && item.format === 'in_person' ? 'In person, ' + item.location_label : formats[item.format];
  const save = async (event: ExternalEvent) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await bookmarkExternalEvent(token, event.id, !event.saved);
      onChange(event, result.saved);
    } catch (cause) {
      setError(errorText(cause, 'Couldn’t update your saved events. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return <li>
    <article className="event-row" aria-labelledby={id}>
      <div className="event-date" aria-hidden="true">
        {tile ? <><span>{tile.month}</span><strong>{tile.date}</strong></> : <span>TBC</span>}
      </div>
      <div className="event-summary">
        <div className="event-meta">
          <span>{item.category}</span><span>{prices[item.price]}</span>
          {item.kind === 'community' && <span>{item.remaining_seats ? item.remaining_seats + ' of ' + item.capacity + ' places left' : 'Full'}</span>}
        </div>
        <h3 id={id}>
          {item.kind === 'external'
            ? <button type="button" aria-expanded={open} aria-controls={id + '-details'} onClick={() => setOpen(!open)}>
              {item.title}<Icon name="chevron"/>
            </button>
            : <WorkspaceLink href={'/events/community/' + item.id}>{item.title}<Icon name="arrow"/></WorkspaceLink>}
        </h3>
        <p className="event-byline">{item.organiser_name || 'Organiser not listed'} <span>via {source}</span></p>
        <p className="event-when"><Icon name="cal"/>{schedule(item)}</p>
        <p className="event-when"><Icon name="pin"/>{venue}</p>
        {item.match_reasons?.[0] && <p className="event-match">{item.match_reasons[0]}</p>}
        {item.kind === 'community' && <p className="event-community-excerpt">{item.description}</p>}
      </div>
      {item.kind === 'external' && <>
        <button type="button" className="event-bookmark" disabled={busy} aria-busy={busy}
          aria-label={(item.saved ? 'Remove from saved events, ' : 'Save event, ') + item.title}
          aria-pressed={item.saved} onClick={() => void save(item)}>
          <Icon name="bookmark"/><span>{item.saved ? 'Saved' : 'Save'}</span>
        </button>
        {error && <p role="alert" className="event-form-error">{error}</p>}
        <div className="event-detail-area" id={id + '-details'} hidden={!open}>
          {open && <ExternalDetails item={item}/>}
        </div>
      </>}
    </article>
  </li>;
}
