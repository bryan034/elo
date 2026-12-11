import { afterEach, expect, it, vi } from 'vitest';
import { recordPipChat } from '@/components/layout/pip-chat-events';
import { listPipChats, readPipChat, routePipMessage } from './career';

const chat = { id: 'chat 1', kind: 'helper', href: null, title: 'Replan week 1', created_at: '2026-12-01T02:00:00Z', updated_at: '2026-12-01T02:00:00Z' };
const action = { kind: 'add_task', status: 'done', summary: 'Added SQL practice.', service: 'roadmap' };
const respond = (body: unknown) => {
 const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
 vi.stubGlobal('fetch', fetch);
 return fetch;
};
afterEach(() => { vi.unstubAllGlobals(); });

it('sends the chat id with a routed message and returns the chat', async () => {
 const fetch = respond({ reply: 'Sure.', destination: null, offer: null, chat });
 await expect(routePipMessage('hello', 'synthetic-session')).resolves.toMatchObject({ chat, actions: [] });
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ message: 'hello', chat_id: null });
 respond({ reply: 'Sure.', destination: null, offer: null, chat });
 await routePipMessage('again', 'synthetic-session', undefined, 'chat 1');
 expect(JSON.parse(vi.mocked(globalThis.fetch).mock.calls[0][1]!.body as string)).toEqual({ message: 'again', chat_id: 'chat 1' });
});

it('returns action results on a routed reply', async () => {
 const actions = [action, { kind: 'application_status', status: 'failed', summary: 'Could not update the application.', service: 'jobs' }];
 respond({ reply: 'Here is what changed.', destination: null, offer: null, chat, actions });
 await expect(routePipMessage('hello', 'synthetic-session')).resolves.toMatchObject({ actions });
});

it.each([
 null,
 action,
 [null],
 [{ ...action, kind: 'replace_plan' }],
 [{ ...action, status: 'pending' }],
 [{ ...action, summary: 1 }],
 [{ ...action, service: 'calendar' }],
 [{ ...action, extra: true }],
 [{ kind: 'add_task', status: 'done', service: 'roadmap' }],
].map(actions => ({ actions })))('rejects malformed action results ($actions)', async ({ actions }) => {
 respond({ reply: 'Here is what changed.', destination: null, offer: null, chat, actions });
 await expect(routePipMessage('hello', 'synthetic-session')).rejects.toMatchObject({ status: 502, code: 'invalid_response' });
});

it('sends the current page and time zone, and returns an offer to a newer page', async () => {
 const destination = { kind: 'page', target: 'roadmap_settings', href: '/settings/roadmap', label: 'Roadmap settings' };
 const offer = { text: 'Would you like me to open it?', action: { label: 'Roadmap settings', destination, handoff: null } };
 const fetch = respond({ reply: 'Sure.', destination, offer, chat });
 await expect(routePipMessage('hello', 'synthetic-session', undefined, undefined, { path: '/roadmap?view=day', time_zone: 'Asia/Singapore' }))
  .resolves.toMatchObject({ destination, offer });
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ message: 'hello', chat_id: null, path: '/roadmap?view=day', time_zone: 'Asia/Singapore' });
});

it('rejects an offer that leads outside the app', async () => {
 const destination = { kind: 'page', target: 'roadmap', href: '//example.com', label: 'Roadmap' };
 respond({ reply: 'Sure.', destination: null, offer: { text: 'Open it?', action: { label: 'Roadmap', destination, handoff: null } }, chat });
 await expect(routePipMessage('hello', 'synthetic-session')).rejects.toMatchObject({ status: 502 });
});

it('lists and reads chats', async () => {
 const list = respond({ chats: [chat] });
 await expect(listPipChats('synthetic-session')).resolves.toEqual([chat]);
 expect(list.mock.calls[0][0]).toBe('/api/v1/career/pip/chats');
 const read = respond({ ...chat, messages: [] });
 await expect(readPipChat('chat 1', 'synthetic-session')).resolves.toMatchObject({ messages: [] });
 expect(read.mock.calls[0][0]).toBe('/api/v1/career/pip/chats/chat%201');
});

it('rejects malformed chat responses', async () => {
 respond({ chats: [{ ...chat, updated_at: 'soon' }] });
 await expect(listPipChats('synthetic-session')).rejects.toMatchObject({ status: 502 });
 respond({ ...chat, messages: [{ id: 'm1', role: 'assistant' }] });
 await expect(readPipChat('chat-1', 'synthetic-session')).rejects.toMatchObject({ status: 502 });
});

it('records a chat from another screen without its blank messages', async () => {
 const fetch = respond({ ...chat, kind: 'skill', href: '/cv?rate=Python' });
 await recordPipChat('synthetic-session', { kind: 'skill', subject: 'Python', title: 'Python · Skill rating',
  messages: [{ role: 'user', content: 'Why?' }, { role: 'pip', content: '  ' }, { role: 'pip', content: '' }] });
 expect(JSON.parse(fetch.mock.calls[0][1].body).messages).toEqual([{ role: 'user', content: 'Why?' }]);
});
