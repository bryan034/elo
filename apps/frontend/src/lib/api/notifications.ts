import { browserRequest } from './browser-request';

export const notificationSections = ['roadmap', 'network', 'pip_chats', 'calendar', 'skills_profile', 'career_goal'] as const;
export type NotificationSection = typeof notificationSections[number];
export type AppNotification = {
 id: string; section: NotificationSection; title: string; body: string; action_label: string | null;
 link: string; created_at: string; read_at: string | null;
};
export type NotificationList = { items: AppNotification[]; unread_count: number };

export class NotificationsError extends Error {
 constructor(message: string, readonly status: number) { super(message); }
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isNullableText = (value: unknown) => value === null || typeof value === 'string';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isSection = (value: unknown): value is NotificationSection => notificationSections.some(section => section === value);
const isNotification = (value: unknown): value is AppNotification => isObject(value)
 && typeof value.id === 'string' && isSection(value.section) && typeof value.title === 'string' && typeof value.body === 'string'
 && isNullableText(value.action_label) && typeof value.link === 'string' && typeof value.created_at === 'string' && isNullableText(value.read_at);
const isList = (value: unknown): value is NotificationList => isObject(value) && isCount(value.unread_count)
 && Array.isArray(value.items) && value.items.every(isNotification);
const isCountBody = (value: unknown): value is { unread_count: number } => isObject(value) && isCount(value.unread_count);

async function request(path: string, token: string, init: RequestInit = {}): Promise<unknown> {
 const response = await fetch(`/api/v1/notifications${path}`, browserRequest({ cache: 'no-store', ...init }, token));
 if (response.status === 204) return null;
 const body: unknown = await response.json().catch(() => null);
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  throw new NotificationsError(isObject(body) && typeof body.detail === 'string' ? body.detail : 'Notifications aren’t loading right now.', response.status);
 }
 return body;
}

export async function listNotifications(token: string, signal?: AbortSignal): Promise<NotificationList> {
 const items: AppNotification[] = [];
 let unread_count = 0;
 const pageSize = 100;
 const retained = 200;
 while (items.length < retained) {
  const before = items.length ? '&before=' + encodeURIComponent(items[items.length - 1].id) : '';
  const body = await request('?limit=' + pageSize + before, token, { signal });
  if (!isList(body)) throw new NotificationsError('Notifications could not be loaded.', 502);
  unread_count = body.unread_count;
  items.push(...body.items);
  if (body.items.length < pageSize) break;
 }
 return { items, unread_count };
}

export async function notificationUnreadCount(token: string, signal?: AbortSignal): Promise<number> {
 const body = await request('/unread-count', token, { signal });
 if (!isCountBody(body)) throw new NotificationsError('Notifications aren’t loading right now.', 502);
 return body.unread_count;
}

export const markNotificationRead = (id: string, token: string) => request(`/${encodeURIComponent(id)}/read`, token, { method: 'POST' }).then(() => undefined);
export const markAllNotificationsRead = (token: string) => request('/read-all', token, { method: 'POST' }).then(() => undefined);
export const deleteNotification = (id: string, token: string) => request(`/${encodeURIComponent(id)}`, token, { method: 'DELETE' }).then(() => undefined);
export const clearNotificationSection = (section: NotificationSection, token: string) => request(`?section=${section}`, token, { method: 'DELETE' }).then(() => undefined);
export const clearAllNotifications = (token: string) => request('', token, { method: 'DELETE' }).then(() => undefined);

export const notificationPreferenceKeys = ['week_ready', 'missed_sessions', 'pip_replies', 'direct_messages', 'message_previews', 'coffee_chats'] as const;
export type NotificationPreferences = Record<typeof notificationPreferenceKeys[number], boolean>;
const isPreferences = (value: unknown): value is NotificationPreferences => isObject(value)
 && notificationPreferenceKeys.every(key => typeof value[key] === 'boolean');

export async function notificationPreferences(token: string, signal?: AbortSignal): Promise<NotificationPreferences> {
 const body = await request('/preferences', token, { signal });
 if (!isPreferences(body)) throw new NotificationsError('Notification settings aren’t loading right now.', 502);
 return body;
}

export async function saveNotificationPreferences(token: string, change: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
 const body = await request('/preferences', token, { method: 'PUT', body: JSON.stringify(change), headers: { 'Content-Type': 'application/json' } });
 if (!isPreferences(body)) throw new NotificationsError('Your choice couldn’t be saved. Try again.', 502);
 return body;
}
