import type { DiscoverableEvent } from '@/lib/api/community-events';
import type { ExternalEvent } from '@/lib/api/external-events';
import { formatDate } from '@/lib/format';

export type DiscoveryView = 'for-you' | 'explore' | 'saved';
export type EventItem = (ExternalEvent & { kind: 'external' }) | (DiscoverableEvent & { kind: 'community'; price: 'free' });
export const emptyFilters = { query: '', from: '', to: '', category: '', industry: '', format: '', price: '' };
export type EventFilters = typeof emptyFilters;

const zone = 'Asia/Singapore';
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true });
const month = new Intl.DateTimeFormat('en-GB', { timeZone: zone, month: 'short' });
const day = (date: string | number) => calendar.format(new Date(date));
const time = (date: string) => clock.format(new Date(date)).toLowerCase();

export function calendarTile(startsAt: string) {
  const [, , number] = day(startsAt).split('-');
  return { month: month.format(new Date(startsAt)), date: Number(number) };
}

export function schedule(item: EventItem) {
  if (!item.starts_at) return item.kind === 'external' ? item.date_label : null;
  const start = day(item.starts_at);
  const startLabel = formatDate(start);
  if (item.kind === 'external' && item.date_only) {
    const through = item.ends_at && day(Date.parse(item.ends_at) - 1);
    return through && through !== start ? startLabel + ' to ' + formatDate(through) : startLabel;
  }
  const opening = startLabel + ', ' + time(item.starts_at);
  if (!item.ends_at) return opening;
  const end = day(item.ends_at);
  return opening + ' to ' + (end !== start ? formatDate(end) + ', ' : '') + time(item.ends_at);
}

export function matchesFilters(item: EventItem, filters: EventFilters) {
  if (filters.format && item.format !== filters.format) return false;
  if (filters.price && item.price !== filters.price) return false;
  if (filters.industry && !item.industries.includes(filters.industry)) return false;
  if (filters.category && item.category !== filters.category) return false;
  if (filters.from || filters.to) {
    if (!item.starts_at) return false;
    const start = day(item.starts_at);
    const through = item.ends_at ? day(Date.parse(item.ends_at) - 1) : start;
    if ((filters.from && through < filters.from) || (filters.to && start > filters.to)) return false;
  }
  const searchable = [
    item.title, item.organiser_name, item.location_label, item.description, item.category, ...item.industries,
    ...(item.kind === 'external' ? item.sources.map(source => source.name) : ['elo', ...item.skills]),
  ].join(' ').toLowerCase();
  return filters.query.trim().toLowerCase().split(/\s+/).every(term => searchable.includes(term));
}

export function agenda(external: ExternalEvent[], community: DiscoverableEvent[], view: DiscoveryView): EventItem[] {
  const saved = view === 'saved';
  const listings = external.filter(item => !saved || item.saved).map(item => ({ ...item, kind: 'external' as const }));
  const local = saved ? [] : community.map(item => ({
    ...item, kind: 'community' as const, price: 'free' as const,
  }));
  const score = (item: EventItem) => item.match_score ?? (item.match_reasons?.length ? 1 : 0);
  const start = (item: EventItem) => item.starts_at ? Date.parse(item.starts_at) : Infinity;
  return [...listings, ...local].sort((a, b) => {
    if (view === 'for-you' && score(a) !== score(b)) return score(b) - score(a);
    return start(a) - start(b);
  });
}
