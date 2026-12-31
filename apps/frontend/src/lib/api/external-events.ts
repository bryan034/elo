import { featureFlags } from '@/lib/feature-flags';
import { isCount, isDate, isList, isObject, isText, request } from './socials';

type Source = 'CommunityGoWhere' | 'Engineers.SG';
type EventFeed = {
  name: Source;
  status: 'ready' | 'refreshing' | 'stale' | 'unavailable';
  refreshed_at: string | null;
};

export type ExternalEvent = {
  id: string;
  title: string;
  description: string;
  organiser_name: string | null;
  starts_at: string | null;
  ends_at: string | null;
  date_only: boolean;
  date_label: string | null;
  location_label: string | null;
  format: 'online' | 'in_person' | 'unknown';
  price: 'free' | 'paid' | 'unknown';
  category: string;
  industries: string[];
  official_url: string;
  registration_url: string | null;
  registration_closes: string | null;
  requires_approval: boolean;
  sources: { name: Source; url: string }[];
  saved: boolean;
  match_reasons: string[];
  match_score?: number;
};

export type ExternalEvents = {
  items: ExternalEvent[];
  feeds: EventFeed[];
  matching_limited: boolean;
};

function isPublicLink(value: unknown): value is string {
  if (!isText(value) || value.length > 2048 || !value.startsWith('https://') || /[\s\\<>"\x00-\x1f\x7f]/.test(value)) return false;
  try {
    const { hostname, username, password, port } = new URL(value);
    return !username && !password && !port && /\.[a-z]{2,63}$/.test(hostname)
      && !/\.(?:local|localhost|internal|lan|home|onion|arpa)$/.test(hostname);
  } catch {
    return false;
  }
}

const isId = (value: unknown) => isText(value) && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const isInstant = (value: unknown) => isDate(value) && /T.+(?:Z|[+-]\d\d:\d\d)$/.test(value);
const isSource = (value: unknown) => value === 'CommunityGoWhere' || value === 'Engineers.SG';
const isFeed = (value: unknown): value is EventFeed => isObject(value) && isSource(value.name)
  && (value.refreshed_at === null || isInstant(value.refreshed_at))
  && (value.status === 'ready' || value.status === 'refreshing' || value.status === 'stale' || value.status === 'unavailable');
const isLink = (value: unknown): value is ExternalEvent['sources'][number] => isObject(value)
  && isSource(value.name) && isPublicLink(value.url);
const isBasic = (value: Record<string, unknown>) => isId(value.id) && isText(value.title) && !!value.title.trim()
  && isText(value.description) && (value.format === 'online' || value.format === 'in_person' || value.format === 'unknown');

function isExternal(value: unknown): value is ExternalEvent {
  return isObject(value) && isBasic(value)
    && (isInstant(value.starts_at) || (value.starts_at === null && isText(value.date_label)))
    && (value.ends_at === null || isInstant(value.ends_at))
    && (value.organiser_name === null || isText(value.organiser_name))
    && (value.location_label === null || isText(value.location_label))
    && (value.date_label === null || isText(value.date_label)) && typeof value.date_only === 'boolean'
    && (value.price === 'free' || value.price === 'paid' || value.price === 'unknown')
    && isText(value.category) && isList(value.industries, isText)
    && isPublicLink(value.official_url) && (value.registration_url === null || isPublicLink(value.registration_url))
    && (value.registration_closes === null || isInstant(value.registration_closes))
    && typeof value.requires_approval === 'boolean' && isList(value.sources, isLink) && value.sources.length > 0
    && (value.match_score === undefined || isCount(value.match_score))
    && typeof value.saved === 'boolean' && isList(value.match_reasons, isText);
}

const isExternalList = (value: unknown): value is ExternalEvents => isObject(value)
  && isList(value.items, isExternal) && isList(value.feeds, isFeed) && typeof value.matching_limited === 'boolean';

export async function loadExternalEvents(token: string, signal: AbortSignal, personalise = false) {
  if (!featureFlags.eventDiscovery) throw new Error('Events are unavailable.');
  return request('/events/external' + (personalise ? '?personalise=true' : ''), token, isExternalList, { signal });
}

export async function bookmarkExternalEvent(token: string, id: string, saved: boolean) {
  if (!featureFlags.eventDiscovery || !isId(id)) throw new Error('Event unavailable.');
  return request('/events/external/' + id + '/saved', token,
    (value): value is { saved: boolean } => isObject(value) && value.saved === saved,
    { method: 'PUT', body: JSON.stringify({ saved }) });
}
