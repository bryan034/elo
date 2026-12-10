import { afterEach, expect, it, vi } from 'vitest';
import { listPipChats, readPipChat, routePipMessage } from './career';

const chat = { id: 'chat 1', kind: 'helper', href: null, title: 'Replan week 1', created_at: '2026-12-01T02:00:00Z', updated_at: '2026-12-01T02:00:00Z' };
const respond = (body: unknown) => {
 const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
 vi.stubGlobal('fetch', fetch);
 return fetch;
};
afterEach(() => { vi.unstubAllGlobals(); });

it('sends the chat id with a routed message and returns the chat', async () => {
 const fetch = respond({ reply: 'Sure.', destination: null, chat });
 await expect(routePipMessage('hello', 'synthetic-session')).resolves.toMatchObject({ chat });
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ message: 'hello', chat_id: null });
 respond({ reply: 'Sure.', destination: null, chat });
 await routePipMessage('again', 'synthetic-session', undefined, 'chat 1');
 expect(JSON.parse(vi.mocked(globalThis.fetch).mock.calls[0][1]!.body as string)).toEqual({ message: 'again', chat_id: 'chat 1' });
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
