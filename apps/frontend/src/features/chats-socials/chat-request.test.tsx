import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { ChatBooking, ChatSlot, Expert, Mutation, RequestChat } from '@/lib/api/socials';
import { ChatRequest } from './chat-request';
import { clearChatRequest, pendingChatRequest, rememberChatRequest } from './pending-chat-request';

const expert: Expert = {
 id: 'host', name: 'Sam Lee', role: 'Analyst', field: 'Data', organisation: 'Studio', accepting: true, open_slots: 2,
 bio: '', skills: [], linkedin_url: null, verified: false, years_experience: 4,
};
const first: ChatSlot = { id: 'be6caba8-2be6-4766-aaf1-a3df57c73a4a', version: 2, starts_at: '2031-01-05T01:00:00Z', durations: [60] };
const later: ChatSlot = { id: 'evening', version: 9, starts_at: '2031-01-06T12:00:00Z', durations: [60] };
const booking: ChatBooking = {
 id: 'booking', version: 2, expert_id: expert.id, expert_name: expert.name, starts_at: first.starts_at, duration_minutes: 60,
 status: 'requested', question: 'How did you find your first role?', meeting_url: null, prep_done: false, notes: '', member_name: 'Member',
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup(reply: () => Response, slots = (read: number) => Response.json(read === 1 ? [later, first] : [later])) {
 const saved = vi.fn();
 const refresh = vi.fn();
 let reads = 0;
 const requests: Mutation<RequestChat>[] = [];
 vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
  if (url === '/api/v1/socials/experts/host/slots') return slots(++reads);
  if (url !== '/api/v1/socials/bookings' || init.method !== 'POST') throw new Error('Unexpected request');
  requests.push(JSON.parse(String(init.body)));
  return requests.length === 1 ? reply() : Response.json({ ...booking, starts_at: requests[1].slot_id === later.id ? later.starts_at : first.starts_at });
 }));
 const sheet = (hidden: boolean) => <ChatRequest owner="member" expert={expert} token="session" onClose={vi.fn()} onSaved={saved} refresh={refresh} hidden={hidden}/>;
 const { rerender } = render(sheet(false));
 return { saved, requests, refresh, reads: () => reads, hide: (hidden: boolean) => rerender(sheet(hidden)) };
}

async function send() {
 fireEvent.click(await screen.findByRole('radio', { name: /5 Jan/ }));
 fireEvent.click(screen.getByRole('checkbox'));
 fireEvent.change(screen.getByRole('textbox'), { target: { value: booking.question } });
 fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
}

test.each([
 ['slot_unavailable', 409],
 ['invalid_slot', 422],
 ['slot_unavailable', 200],
] as const)('keeps the question and reloads offers once after %s with HTTP %s', async (code, status) => {
 const result = setup(() => Response.json(status === 200 ? { ...booking, status: code } : { code }, { status }));
 await screen.findByRole('radio', { name: /1 hour/ });
 expect(screen.queryByRole('radio', { name: /30 minutes/ })).toBeNull();
 expect(screen.getAllByRole('radio')[1].closest('label')).toHaveTextContent(/5 Jan.*SGT/);
 await send();
 expect(await screen.findByRole('alert')).toHaveTextContent('That time was taken. Choose another time.');
 const replacement = await screen.findByRole('radio', { name: /6 Jan/ });
 expect(screen.queryByRole('radio', { name: /5 Jan/ })).toBeNull();
 expect(replacement).not.toBeChecked();
 expect(screen.getByRole('textbox')).toHaveValue(booking.question);
 expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
 expect(result.saved).not.toHaveBeenCalled();
 expect(result.requests).toHaveLength(1);
 expect(pendingChatRequest('member')).toBeNull();
 fireEvent.click(replacement);
 fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
 await waitFor(() => expect(result.saved).toHaveBeenCalledOnce());
 expect(result.requests[1]).toMatchObject({ slot_id: 'evening', slot_version: 9, duration_minutes: 60, question: booking.question });
 expect(result.requests[1].mutation_id).not.toEqual(result.requests[0].mutation_id);
 expect(result.reads()).toBe(2);
});

test.each([503, 409, 408])('retries only the original payload after an uncertain HTTP %s', async status => {
 const result = setup(() => Response.json(status === 409 ? { code: 'busy' } : {}, { status }));
 await send();
 expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't confirm your request.");
 expect(screen.getByRole('textbox')).toBeDisabled();
 expect(screen.queryByRole('radio')).toBeNull();
 expect(result.requests).toHaveLength(1);
 expect(pendingChatRequest('member')).toEqual({ expertName: expert.name, time: first.starts_at, payload: result.requests[0] });
 fireEvent.click(screen.getByRole('button', { name: 'Retry same request' }));
 await waitFor(() => expect(result.saved).toHaveBeenCalledWith(booking));
 expect(result.requests[0].mutation_id).toBeTruthy();
 expect(result.requests[1]).toEqual(result.requests[0]);
 expect(pendingChatRequest('member')).toBeNull();
 expect(result.reads()).toBe(1);
});

test('discards a pending question before showing Network to a different account', async () => {
 setup(() => Response.json({}, { status: 503 }));
 await send();
 await screen.findByRole('alert');
 expect(pendingChatRequest('member')?.payload.question).toBe(booking.question);
 expect(pendingChatRequest('other-member')).toBeNull();
 expect(pendingChatRequest('member')).toBeNull();
});

test('a damaged retry cannot supply a new request ID or attest on the user’s behalf', async () => {
 setup(() => Response.json({}, { status: 503 }));
 await send();
 await screen.findByRole('alert');
 const stored = JSON.parse(sessionStorage.getItem('elo.socials.pending-chat')!);
 for (const patch of [{ mutation_id: '' }, { adult_attested: false }, { duration_minutes: 45 }, { unexpected: 'field' }]) {
  sessionStorage.setItem('elo.socials.pending-chat', JSON.stringify({ ...stored, payload: { ...stored.payload, ...patch } }));
  expect(pendingChatRequest('member')).toBeNull();
  expect(sessionStorage.getItem('elo.socials.pending-chat')).toBeNull();
 }
 sessionStorage.setItem('elo.socials.pending-chat', '{');
 expect(pendingChatRequest('member')).toBeNull();
 expect(sessionStorage.getItem('elo.socials.pending-chat')).toBeNull();
});

test('an older response cannot clear a newer pending request', async () => {
 const result = setup(() => Response.json({}, { status: 503 }));
 await send();
 await screen.findByRole('alert');
 const next = { expertName: expert.name, time: first.starts_at, payload: { ...result.requests[0], mutation_id: crypto.randomUUID() } };
 rememberChatRequest('member', next);
 clearChatRequest(result.requests[0].mutation_id);
 expect(pendingChatRequest('member')).toEqual(next);
});

test('a full storage quota leaves the same in-memory retry available', async () => {
 const result = setup(() => Response.json({}, { status: 503 }));
 vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
 await send();
 expect(await screen.findByRole('alert')).toHaveTextContent('Keep this page open.');
 fireEvent.click(await screen.findByRole('button', { name: 'Retry same request' }));
 await waitFor(() => expect(result.saved).toHaveBeenCalledWith(booking));
 expect(result.requests[1]).toEqual(result.requests[0]);
});

test.each([
 ['requests_paused', 409, 'not taking new requests'],
 ['expert_not_found', 404, 'no longer available'],
] as const)('a listing change (%s) refreshes the directory and stops taking requests', async (code, status, message) => {
 const result = setup(() => Response.json({ code }, { status }));
 await send();
 expect(await screen.findByRole('alert')).toHaveTextContent(message);
 expect(screen.getByRole('textbox')).toHaveValue(booking.question);
 expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
 expect(result.refresh).toHaveBeenCalledOnce();
 expect(result.reads()).toBe(1);
});

test('a new set of offers after a directory outage needs a fresh selection', async () => {
 const result = setup(() => Response.json(booking));
 fireEvent.click(await screen.findByRole('radio', { name: /5 Jan/ }));
 fireEvent.click(screen.getByRole('checkbox'));
 expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();
 expect(pendingChatRequest('member')).toBeNull();
 result.hide(true);
 result.hide(false);
 expect(await screen.findByRole('radio', { name: /6 Jan/ })).not.toBeChecked();
 expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
 expect(result.requests).toHaveLength(0);
});

test('a failed availability read can be retried and an empty result does not allow submission', async () => {
 const result = setup(() => Response.json(booking), read => read === 1 ? Response.json({}, { status: 503 }) : Response.json([]));
 fireEvent.click(await screen.findByRole('button', { name: 'Retry times' }));
 await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No upcoming times'));
 await waitFor(() => expect(result.refresh).toHaveBeenCalledOnce());
 expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
 expect(result.requests).toHaveLength(0);
});
