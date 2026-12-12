import { browserRequest } from './browser-request';

const base = '/api/v1/roadmaps/calendars';
const GOOGLE_AUTH_ORIGIN = 'https://accounts.google.com';

export type CalendarProvider = 'google' | 'apple';
export type CalendarRef = { id: string; name: string };
export type CalendarConnection = { provider: CalendarProvider; calendars: CalendarRef[]; destination: string | null; synced_at: string | null; error: string | null };
export type BusyTime = { start: string; end: string };
export type CalendarState = { available: CalendarProvider[]; connections: CalendarConnection[]; busy: BusyTime[]; workspace_version: number };
export type DiscoveredCalendar = CalendarRef & { writable: boolean; selected: boolean; destination: boolean };
export type Discovery = { ticket: string; calendars: DiscoveredCalendar[] };
export type GoogleStart = { url: string; state: string };
export type DiscoverRequest = { provider: 'google'; code: string; state: string } | { provider: 'apple'; url: string };
export type ConnectRequest = { ticket: string; selected: string[]; destination: string | null };

export class CalendarError extends Error { constructor(message: string, public status: number, public code: string) { super(message); } }

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isProvider = (value: unknown): value is CalendarProvider => value === 'google' || value === 'apple';
const isInstant = (value: unknown): value is string => typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

const isCalendar = (value: unknown): value is CalendarRef & Record<string, unknown> => record(value) && typeof value.id === 'string' && typeof value.name === 'string';

function isConnection(value: unknown): value is CalendarConnection {
 return record(value) && isProvider(value.provider)
  && Array.isArray(value.calendars) && value.calendars.every(isCalendar)
  && (value.destination === null || typeof value.destination === 'string')
  && (value.synced_at === null || isInstant(value.synced_at))
  && (value.error === null || typeof value.error === 'string');
}

function isBusy(value: unknown): value is BusyTime {
 return record(value) && isInstant(value.start) && isInstant(value.end);
}

export function isCalendarState(value: unknown): value is CalendarState {
 return record(value) && Array.isArray(value.available) && value.available.every(isProvider)
  && Array.isArray(value.connections) && value.connections.every(isConnection)
  && Array.isArray(value.busy) && value.busy.every(isBusy)
  && Number.isInteger(value.workspace_version);
}

function isDiscovery(value: unknown): value is Discovery {
 return record(value) && typeof value.ticket === 'string' && !!value.ticket && Array.isArray(value.calendars)
  && value.calendars.every(item => isCalendar(item) && typeof item.writable === 'boolean' && typeof item.selected === 'boolean' && typeof item.destination === 'boolean');
}

function isGoogleStart(value: unknown): value is GoogleStart {
 if (!record(value) || typeof value.url !== 'string' || typeof value.state !== 'string' || !value.state) return false;
 try { return new URL(value.url).origin === GOOGLE_AUTH_ORIGIN; } catch { return false; }
}

function isClaim(value: unknown): value is { ids: string[] } {
 return record(value) && strings(value.ids);
}

async function request<T>(path: string, token: string, valid: (value: unknown) => value is T, body?: unknown, signal?: AbortSignal): Promise<T> {
 const response = await fetch(`${base}${path}`, browserRequest({
  method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
  headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
 }, token));
 const value: unknown = await response.json().catch(() => null);
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  const detail = record(value) && typeof value.detail === 'string' ? value.detail : 'We couldn’t reach your calendar connections. Try again.';
  throw new CalendarError(detail, response.status, record(value) && typeof value.code === 'string' ? value.code : 'request_failed');
 }
 if (!valid(value)) throw new CalendarError('Your calendar connections could not be read. Try again.', 502, 'invalid_response');
 return value;
}

export const loadCalendars = (token: string, signal?: AbortSignal) => request('', token, isCalendarState, undefined, signal);
export const syncCalendars = (token: string, signal?: AbortSignal) => request('/sync', token, isCalendarState, {}, signal);
export const disconnectCalendar = (token: string, provider: CalendarProvider) => request('/disconnect', token, isCalendarState, { provider });
export const removeCalendar = (token: string, provider: CalendarProvider, id: string) => request('/remove', token, isCalendarState, { provider, calendar: id });
export const loadCalendarChoices = (token: string) => request('/choices', token, isDiscovery, { provider: 'google' });
export const connectCalendar = (token: string, body: ConnectRequest) => request('/connect', token, isCalendarState, body);
export const startGoogleCalendar = (token: string, edit: boolean) => request('/google', token, isGoogleStart, { edit });
export const discoverCalendars = (token: string, body: DiscoverRequest) => request('/discover', token, isDiscovery, body);
export const claimCalendarExport = (token: string, ids: string[]) => request('/export', token, isClaim, { ids }).then(claim => claim.ids.filter(id => ids.includes(id)));
