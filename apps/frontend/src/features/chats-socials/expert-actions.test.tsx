import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Conversation } from '@/lib/api/direct-messages';
import type { Connection, Expert, SocialsWorkspace } from '@/lib/api/socials';
import { Discover } from './discover';
import { Messages } from './messages';
import { NetworkContext } from './network-context';
import { ExpertCard, ProfileDialog } from './network-people';

vi.mock('next/navigation', () => ({
 useRouter: () => ({}), useSearchParams: () => new URLSearchParams('thread=connection'),
}));

const expert: Expert = {
 id: 'host', name: 'Sam Lee', role: 'Analyst', field: 'Data', organisation: 'Studio', accepting: true, open_slots: 0,
 bio: '', skills: [], linkedin_url: null, verified: false, years_experience: 4,
};
const data: SocialsWorkspace = {
 access: 'enabled', experts: [expert], operator: false, goal_role: null, goal_company: null, goal_available: true,
 recommendations: [], recommendation: null, connections: [], incoming: [], saved_expert_ids: [], saved_members: [],
 members: [], connected_members: [], bookings: [], expert_inbox: false, expert_application_status: 'none',
};
const connection: Connection = { id: 'connection', version: 3, expert_id: expert.id, status: 'pending' };
const intro: Conversation = {
 ...connection, status: 'pending', as_expert: false, name: expert.name, unread: false,
 latest: { id: 'message', mine: true, text: 'Hi!', sent_at: '2031-01-02T12:00:00Z', unread: false },
};
const context = {
 data, token: 'synthetic-session-token', tab: 'discover' as const, refresh: vi.fn(), refreshInbox: vi.fn(), book: vi.fn(),
};

beforeEach(() => {
 vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { vi.unstubAllGlobals(); });

function profile(host: Expert, status?: Connection['status'], conversations?: Conversation[]) {
 const connections = status ? [{ ...connection, status }] : [];
 return <NetworkContext value={{ ...context, data: { ...data, connections }, conversations }}>
  <ExpertCard expert={host} profile/>
 </NetworkContext>;
}

test('an introduction is optional and a declined connection does not prevent booking', () => {
 const { rerender } = render(profile(expert));
 expect(screen.getByText('No upcoming times')).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Request a chat' })).toBeNull();
 expect(screen.getByRole('link', { name: 'Write introduction' })).toHaveAttribute('href', '/chats-socials?tab=messages&to=host');
 expect(screen.getByRole('button', { name: 'Connect' })).toBeVisible();
 rerender(profile(expert, 'declined'));
 expect(screen.getByText('Request declined')).toBeVisible();
 expect(screen.queryByRole('link')).toBeNull();
 expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
 const open = { ...expert, open_slots: 2 };
 rerender(profile(open, 'declined'));
 expect(screen.getByText('2 times available')).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Request a chat' }));
 expect(context.book).toHaveBeenCalledWith(open);
 expect(screen.getByText('Request declined')).toBeVisible();
});

test('a sent introduction supersedes a stale connection before the next directory refresh', async () => {
 const changes: unknown[] = [];
 vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
  changes.push(JSON.parse(String(init.body)));
  return Response.json({ ...connection, version: 5, status: 'withdrawn' });
 }));
 const { rerender } = render(profile(expert, undefined, [intro]));
 expect(screen.getByRole('link', { name: 'View conversation' })).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
 rerender(profile(expert, 'withdrawn', [{ ...intro, version: 4 }]));
 fireEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));
 await waitFor(() => expect(context.refresh).toHaveBeenCalled());
 expect(changes).toEqual([expect.objectContaining({ action: 'withdraw', expected_version: 4 })]);
});

test('only the current outgoing request can use the one introduction', () => {
 const { rerender } = render(profile(expert, 'pending'));
 expect(screen.getByRole('link', { name: 'View request' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
 rerender(profile(expert, 'pending', [{ ...intro, id: 'another' }, { ...intro, as_expert: true }, { ...intro, version: 1 }]));
 expect(screen.getByText('Request sent')).toBeVisible();
 expect(screen.getByRole('link', { name: 'Write introduction' })).toBeVisible();
 rerender(profile(expert, 'pending', [intro]));
 expect(screen.getByRole('link', { name: 'View conversation' })).toHaveAttribute('href', '/chats-socials?tab=messages&thread=connection');
 expect(screen.queryByRole('link', { name: 'Write introduction' })).toBeNull();
 rerender(profile(expert, 'pending', [{ ...intro, version: 4, status: 'connected' }]));
 expect(screen.getByRole('link', { name: 'Message' })).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Withdraw request' })).toBeNull();
});

test('a paused host keeps conversations but cannot take new requests', () => {
 const paused = { ...expert, accepting: false, open_slots: 3 };
 const { rerender } = render(profile(paused));
 expect(screen.getByText('Not taking new requests')).toBeVisible();
 expect(screen.queryByRole('link')).toBeNull();
 expect(screen.queryByRole('button')).toBeNull();
 rerender(profile(paused, 'connected'));
 expect(screen.getByRole('link', { name: 'Message' })).toHaveAttribute('href', '/chats-socials?tab=messages&thread=connection');
 rerender(profile(expert, 'connected'));
 expect(screen.getByRole('link', { name: 'Message' })).toBeVisible();
});

test('unavailable profiles explain why, and Free recipients retain their replies', () => {
 const locked = { ...context, data: { ...data, access: 'locked' as const, experts: [] } };
 const { rerender } = render(<NetworkContext value={context}><ProfileDialog close={vi.fn()}/></NetworkContext>);
 expect(screen.getByRole('status')).toHaveTextContent('no longer available');
 rerender(<NetworkContext value={locked}><ProfileDialog close={vi.fn()}/></NetworkContext>);
 expect(screen.getByRole('status')).toHaveTextContent('locked');
 const thread: Conversation = { ...intro, as_expert: true, status: 'connected', latest: null };
 rerender(<NetworkContext value={locked}>
  <Messages inbox={{ state: { status: 'ready', data: [thread] }, retry: vi.fn() }}/>
 </NetworkContext>);
 expect(screen.getByRole('textbox', { name: 'Write a message' })).toBeEnabled();
 expect(screen.queryByRole('button', { name: 'Request a coffee chat' })).toBeNull();
});

test('recommendations recover when Career returns and never substitute the separate bookable suggestion', () => {
 const discover = (workspace: SocialsWorkspace) => <NetworkContext value={{ ...context, data: workspace }}><Discover/></NetworkContext>;
 const { rerender } = render(discover(data));
 expect(screen.getByRole('link', { name: 'Set a career goal' })).toBeVisible();
 rerender(discover({ ...data, goal_available: false }));
 fireEvent.click(screen.getByRole('button', { name: 'Retry recommendations' }));
 expect(context.refresh).toHaveBeenCalledOnce();
 rerender(discover({
  ...data, goal_role: 'Analyst', recommendations: [{ expert_id: expert.id, role_match: true, field_match: false, matched_skills: [] }],
  recommendation: { expert_id: 'bookable', role: 'Analyst', matched_skills: [] },
 }));
 expect(screen.getByText('Sam has experience in your target role.')).toBeVisible();
 expect(screen.queryByRole('heading', { name: 'More experts' })).toBeNull();
 expect(screen.getByRole('searchbox', { name: 'Search experts' })).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Request a chat' })).toBeNull();
});
