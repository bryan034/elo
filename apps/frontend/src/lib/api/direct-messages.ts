import { isCount, isDate, isList, isObject, isText, request, type Mutation } from './socials';

export type DirectMessage = { id: string; text: string; sent_at: string; mine: boolean; unread: boolean };
export type Conversation = {
 id: string; expert_id: string; version: number; status: 'pending' | 'connected'; as_expert: boolean;
 name: string; latest: DirectMessage | null; unread: boolean;
};
export type MessagePage = { messages: DirectMessage[]; more: boolean };

const isMessage = (value: unknown): value is DirectMessage => isObject(value) && isText(value.id) && isText(value.text)
 && isDate(value.sent_at) && typeof value.mine === 'boolean' && typeof value.unread === 'boolean';
const isConversation = (value: unknown): value is Conversation => isObject(value) && isText(value.id)
 && isText(value.expert_id) && isCount(value.version) && isText(value.name) && typeof value.as_expert === 'boolean'
 && (value.status === 'connected' || value.status === 'pending') && (value.latest === null || isMessage(value.latest))
 && typeof value.unread === 'boolean';
const isPage = (value: unknown): value is MessagePage => isObject(value) && isList(value.messages, isMessage) && typeof value.more === 'boolean';
const isReceipt = (value: unknown): value is { updated: number } => isObject(value) && isCount(value.updated);
const threadPath = (id: string) => `/conversations/${encodeURIComponent(id)}`;

export const loadConversations = (token: string, signal?: AbortSignal) => request('/conversations', token,
 (value): value is Conversation[] => isList(value, isConversation), { signal });
export const loadMessages = (token: string, id: string, signal: AbortSignal, before?: string) =>
 request(`${threadPath(id)}/messages${before ? '?before=' + encodeURIComponent(before) : ''}`, token, isPage, { signal });
export const sendMessage = (token: string, id: string, body: Mutation<{ expected_version: number; text: string }>) =>
 request(`${threadPath(id)}/messages`, token, isMessage, { method: 'POST', body: JSON.stringify(body) });
export const markMessagesRead = (token: string, id: string, messageIds: string[], signal: AbortSignal) =>
 request(`${threadPath(id)}/read`, token, isReceipt, { method: 'POST', body: JSON.stringify({ message_ids: messageIds }), signal });
