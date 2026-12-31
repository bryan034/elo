import { isCommunityEventId } from '@/lib/event-links';
import { featureFlags } from '@/lib/feature-flags';
import { isCount, isDate, isList, isObject, isText, request, SocialsError } from './socials';

export const eventCategories = ['Networking', 'Workshop', 'Talk', 'Mock interview', 'Portfolio review', 'Study group', 'Other'] as const;
export type EventCategory = typeof eventCategories[number];
export type EventFormat = 'online' | 'in_person';
export type EventFields = {
  title: string;
  description: string;
  category: EventCategory | null;
  industries: string[];
  skills: string[];
  starts_at: string | null;
  ends_at: string | null;
  registration_deadline: string | null;
  format: EventFormat;
  venue: string | null;
  meeting_url: string | null;
  capacity: number | null;
};
export type CommunityEvent = EventFields & {
  id: string;
  version: number;
  organiser_name: string;
  status: 'draft' | 'published' | 'closed' | 'cancelled' | 'completed';
  viewer: 'organiser' | 'attendee' | 'visitor';
  remaining_seats: number | null;
  registration_open: boolean;
  started: boolean;
};
export type EventAttendee = { name: string; registered_at: string };
export type CalendarEvent = { id: string; title: string; starts_at: string; ends_at: string; role: 'organiser' | 'attendee' };
export type DiscoverableEvent = Omit<CalendarEvent, 'role'> & {
  description: string; organiser_name: string; location_label: string; format: EventFormat; capacity: number; remaining_seats: number;
  category: EventCategory; industries: string[]; skills: string[];
  match_reasons?: string[]; match_score?: number;
};
export type EventSave = { details: EventFields; mutation_id: string; expected_version: number; publish: boolean };
export type EventAction = 'register' | 'withdraw' | 'publish' | 'close' | 'cancel';
export type EventChange = { action: EventAction; mutation_id: string; expected_version: number };

const path = '/events/community';
export const canKeepEventData = (cause: unknown) => cause instanceof TypeError
  || (cause instanceof SocialsError && (cause.status >= 500 || cause.status === 408 || cause.status === 429));
const nullableDate = (value: unknown) => value === null || isDate(value);
const isFormat = (value: unknown) => value === 'online' || value === 'in_person';
export { communityPath, isCommunityEventId } from '@/lib/event-links';

export function validMeetingUrl(value: string) {
  if (!/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) || /[\s\\\p{Cc}]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password && url.port !== '0';
  } catch {
    return false;
  }
}

const isEvent = (value: unknown): value is CommunityEvent => isObject(value) && isCommunityEventId(value.id)
  && isText(value.title) && isText(value.description) && isText(value.organiser_name)
  && (value.category === null || eventCategories.some(category => category === value.category))
  && isList(value.industries, isText) && isList(value.skills, isText)
  && nullableDate(value.starts_at) && nullableDate(value.ends_at) && nullableDate(value.registration_deadline)
  && isFormat(value.format) && (value.venue === null || isText(value.venue))
  && (value.meeting_url === null || (value.format === 'online' && isText(value.meeting_url) && validMeetingUrl(value.meeting_url)
    && value.viewer !== 'visitor' && value.status !== 'cancelled' && value.status !== 'completed'))
  && (value.capacity === null || (isCount(value.capacity) && value.capacity > 0))
  && (value.remaining_seats === null || (isCount(value.remaining_seats) && isCount(value.capacity) && value.remaining_seats <= value.capacity))
  && isCount(value.version) && value.version > 0 && typeof value.registration_open === 'boolean' && typeof value.started === 'boolean'
  && isText(value.viewer) && ['organiser', 'attendee', 'visitor'].includes(value.viewer)
  && isText(value.status) && ['draft', 'published', 'closed', 'cancelled', 'completed'].includes(value.status)
  && (value.status === 'draft' ? value.viewer === 'organiser'
    : isDate(value.starts_at) && isDate(value.ends_at) && isDate(value.registration_deadline) && isCount(value.remaining_seats));

const isDated = (value: unknown): value is Record<string, unknown> => isObject(value) && isCommunityEventId(value.id) && isText(value.title)
  && isDate(value.starts_at) && isDate(value.ends_at) && Date.parse(value.ends_at) > Date.parse(value.starts_at)
  && !('meeting_url' in value) && !('attendees' in value);
const isCalendar = (value: unknown): value is CalendarEvent => isDated(value) && (value.role === 'attendee' || value.role === 'organiser');
const isDiscoverable = (value: unknown): value is DiscoverableEvent => isDated(value)
  && isText(value.description) && isText(value.organiser_name) && isText(value.location_label) && isFormat(value.format)
  && eventCategories.some(category => category === value.category) && isList(value.industries, isText) && isList(value.skills, isText)
  && (value.match_reasons === undefined || isList(value.match_reasons, isText))
  && (value.match_score === undefined || isCount(value.match_score))
  && isCount(value.capacity) && isCount(value.remaining_seats) && value.remaining_seats <= value.capacity;
const isAttendee = (value: unknown): value is EventAttendee => isObject(value) && isText(value.name) && isDate(value.registered_at);
const isSummary = (value: unknown): value is CommunityEvent => isEvent(value) && value.meeting_url === null;

async function eventRequest<T>(token: string, suffix: string, check: (value: unknown) => value is T, init: RequestInit) {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' || !featureFlags.eventHosting) throw new SocialsError('Events are unavailable.', 404);
  try {
    return await request(path + suffix, token, check, init);
  } catch (error) {
    if (error instanceof SocialsError && !error.code) throw new SocialsError('We couldn’t load this event. Try again.', error.status);
    throw error;
  }
}

async function pages<T>(token: string, suffix: string, check: (value: unknown) => value is T, signal?: AbortSignal, personalise = false) {
  const items: T[] = [];
  let after = '';
  let limited = false;
  const isPage = (value: unknown): value is { items: T[]; next_after?: string | null; matching_limited?: boolean } =>
    isObject(value) && isList(value.items, check) &&
    (value.matching_limited === undefined || typeof value.matching_limited === 'boolean') &&
    (value.next_after == null || (isCommunityEventId(value.next_after) && value.next_after > after));
  do {
    const query = new URLSearchParams();
    if (personalise) query.set('personalise', 'true');
    if (after) query.set('after', after);
    const page = await eventRequest(token, suffix + (query.size ? '?' + query : ''), isPage, { signal });
    items.push(...page.items);
    limited ||= !!page.matching_limited;
    after = page.next_after ?? '';
  } while (after);
  return { items, matching_limited: limited };
}

async function list<T>(token: string, suffix: string, check: (value: unknown) => value is T, signal?: AbortSignal) {
  return (await pages(token, suffix, check, signal)).items;
}

const eventPath = (id: string) => '/' + encodeURIComponent(id);
export const discoverCommunityEvents = (token: string, signal?: AbortSignal, personalise = false) =>
  pages(token, '', isDiscoverable, signal, personalise);
export const loadGoing = (token: string, signal?: AbortSignal) => list(token, '/going', isSummary, signal);
export const loadHosting = (token: string, signal?: AbortSignal) => list(token, '/hosting', isSummary, signal);
export const loadEventCalendar = (token: string, signal?: AbortSignal) => list(token, '/calendar', isCalendar, signal);
export const loadEventAttendees = (token: string, id: string, signal?: AbortSignal) => list(token, eventPath(id) + '/attendees', isAttendee, signal);
export const loadCommunityEvent = (token: string, id: string, signal?: AbortSignal) => eventRequest(token, eventPath(id), isEvent, { signal });

export function discardEventDraft(token: string, id: string, version: number, signal: AbortSignal) {
  return eventRequest(token, eventPath(id) + '?expected_version=' + version, (value): value is null => value === null,
    { method: 'DELETE', signal });
}

export function saveCommunityEvent(token: string, id: string | null, body: EventSave, signal?: AbortSignal) {
  return eventRequest(token, id ? eventPath(id) : '', isEvent, {
    method: id ? 'PUT' : 'POST', body: JSON.stringify(body), signal,
  });
}

export function changeCommunityEvent(token: string, id: string, body: EventChange, signal?: AbortSignal) {
  const suffix = body.action === 'register' || body.action === 'withdraw' ? '/registration' : '/status';
  return eventRequest(token, eventPath(id) + suffix, isEvent, { method: 'POST', body: JSON.stringify(body), signal });
}
