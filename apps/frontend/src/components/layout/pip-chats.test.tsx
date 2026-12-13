import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PipChats } from './pip-chats';
import { PipHelperChat } from './pip-helper-chat';
import { WorkspacePip } from './workspace-pip';
import { WorkspaceShell } from './workspace-shell';
import { CareerApiError, listPipChats, readPipChat, routePipMessage, type PipChat, type PipChatSummary } from '@/lib/api/career';
import { onWorkspaceChanged } from '@/lib/workspace-events';

const push = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ path: '/dashboard' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }), usePathname: () => route.path }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ profile: null, account: null, mode: 'local', token: 'synthetic-session', signOut: vi.fn() }) }));
vi.mock('@/lib/api/career', async original => ({ ...await original<typeof import('@/lib/api/career')>(), listPipChats: vi.fn(), readPipChat: vi.fn(), routePipMessage: vi.fn() }));

const originals = { ResizeObserver: window.ResizeObserver, matchMedia: window.matchMedia };
beforeAll(() => {
 Object.assign(window, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
});
afterAll(() => { Object.assign(window, originals); });
beforeEach(() => { route.path = '/dashboard'; localStorage.clear(); push.mockReset(); window.history.replaceState(null, '', '/'); vi.mocked(listPipChats).mockReset(); vi.mocked(readPipChat).mockReset(); vi.mocked(routePipMessage).mockReset(); });

const summary = (id: string, title: string): PipChatSummary => ({ id, kind: 'helper', href: null, title, created_at: '2026-01-05T02:00:00Z', updated_at: '2026-01-05T02:00:00Z' });
const history: PipChat = { ...summary('chat-1', 'Replan week 1'), messages: [
 { id: 'm1', role: 'user', content: 'replan my week 1', destination: null, created_at: '2026-01-05T02:00:00Z' },
 { id: 'm2', role: 'pip', content: 'Let’s replan it.', destination: null, created_at: '2026-01-05T02:00:01Z' },
] };
const more = () => screen.getByRole('navigation', { name: 'More' });
const toggle = () => within(more()).getByRole('button', { name: 'Pip chats' });
const pipChat = () => screen.getByRole('region', { name: 'Ask Pip for help' });
const show = () => render(<WorkspaceShell><WorkspacePip /></WorkspaceShell>);

it('sits below Calendar and lists past chats by day in a window that fills the sidebar', async () => {
 vi.mocked(listPipChats).mockResolvedValue([1, 2, 3, 4, 5, 6].map(n => summary(`chat-${n}`, `Chat ${n}`)));
 show();
 expect([...more().querySelectorAll('a, button')].map(item => item.textContent)).toEqual(['Network with an Expert', 'Calendar', 'Pip chats']);
 expect(toggle()).toHaveAttribute('aria-expanded', 'false');
 expect(listPipChats).not.toHaveBeenCalled();
 fireEvent.click(toggle());
 expect(toggle()).toHaveAttribute('aria-expanded', 'true');
 expect(screen.getByRole('status')).toHaveTextContent('Loading chats…');
 const list = await screen.findByRole('list', { name: 'Past chats with Pip' });
 expect(list).toHaveClass('pip-chats-list');
 expect(within(list).getAllByRole('button').map(row => row.textContent)).toEqual([1, 2, 3, 4, 5, 6].map(n => `Chat ${n}`));
 expect(within(list).getByRole('list', { name: '5 Jan' })).toBeInTheDocument();
 expect(screen.getByText('Kept for 3 months after the last message.')).toBeInTheDocument();
 expect(readFileSync(join(process.cwd(), 'src/styles/elo-theme.css'), 'utf8'))
  .toMatch(/\.pip-chats-panel\{ flex: 1; min-height: 0; overflow-y: auto;/);
});

it('shows an empty state and refreshes each time it is opened', async () => {
 vi.mocked(listPipChats).mockResolvedValue([]);
 show();
 fireEvent.click(toggle());
 expect(await screen.findByText('No chats with Pip yet')).toBeInTheDocument();
 fireEvent.click(toggle());
 expect(screen.queryByText('No chats with Pip yet')).toBeNull();
 fireEvent.click(toggle());
 await waitFor(() => expect(listPipChats).toHaveBeenCalledTimes(2));
});

it('offers a retry when the list fails', async () => {
 vi.mocked(listPipChats).mockRejectedValueOnce(new CareerApiError('Down', 502)).mockResolvedValueOnce([summary('chat-1', 'Replan week 1')]);
 show();
 fireEvent.click(toggle());
 expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t load your chats.');
 fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
 expect(await screen.findByRole('button', { name: 'Replan week 1' })).toBeInTheDocument();
});

it('opens a past chat in Pip with its history and continues it', async () => {
 vi.mocked(listPipChats).mockResolvedValue([summary('chat-1', 'Replan week 1')]);
 vi.mocked(readPipChat).mockResolvedValue(history);
 vi.mocked(routePipMessage).mockResolvedValue({ reply: 'Done.', destination: null, offer: null, chat: summary('chat-1', 'Replan week 1'), actions: [] });
 show();
 fireEvent.click(toggle());
 fireEvent.click(await screen.findByRole('button', { name: 'Replan week 1' }));
 expect(await within(pipChat()).findByText('Let’s replan it.')).toBeInTheDocument();
 expect(readPipChat).toHaveBeenCalledWith('chat-1', 'synthetic-session', expect.any(AbortSignal));
 expect(within(pipChat()).getByText('replan my week 1')).toBeInTheDocument();
 expect(pipChat().querySelector('.adviser-context')).toHaveTextContent('Replan week 1');
 fireEvent.change(screen.getByRole('textbox', { name: 'Tell Pip what you need' }), { target: { value: 'make it lighter' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await within(pipChat()).findByText('Done.');
 expect(routePipMessage).toHaveBeenCalledWith('make it lighter', 'synthetic-session', expect.any(AbortSignal), 'chat-1', expect.any(Object));
 await waitFor(() => expect(listPipChats).toHaveBeenCalledTimes(2));
});

it('shows action notes under the reply and refreshes only services with successful actions', async () => {
 const answer = { reply: 'Here is what changed.', destination: null, offer: null, chat: summary('chat-1', 'Replan week 1') };
 vi.mocked(routePipMessage).mockResolvedValueOnce({ ...answer, actions: [
  { kind: 'add_task', status: 'done', summary: 'Added SQL practice.', service: 'roadmap' },
  { kind: 'move_task', status: 'done', summary: 'Moved interview practice.', service: 'roadmap' },
  { kind: 'application_status', status: 'failed', summary: 'Could not update the application.', service: 'jobs' },
 ] }).mockResolvedValueOnce({ ...answer, reply: 'The application is updated.', actions: [
  { kind: 'application_status', status: 'done', summary: 'Marked Data Intern as applied.', service: 'jobs' },
 ] });
 const roadmapChanged = vi.fn(), jobsChanged = vi.fn();
 const unsubscribeRoadmap = onWorkspaceChanged('roadmap', roadmapChanged);
 const unsubscribeJobs = onWorkspaceChanged('jobs', jobsChanged);
 try {
  render(<PipHelperChat id="helper" onClose={vi.fn()} />);
  const send = (message: string) => {
   fireEvent.change(screen.getByRole('textbox', { name: 'Tell Pip what you need' }), { target: { value: message } });
   fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  };
  send('Update my tasks and application.');
  const reply = await screen.findByText('Here is what changed.');
  const done = screen.getByText('Added SQL practice.');
  expect(reply.closest('.adviser-message')?.nextElementSibling).toBe(done);
  expect(done).toHaveClass('side-chat-note');
  expect(done).not.toHaveClass('alert');
  expect(screen.getByText('Moved interview practice.')).toHaveClass('side-chat-note');
  expect(screen.getByRole('alert')).toHaveClass('side-chat-note', 'alert');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not update the application.');
  expect(roadmapChanged).toHaveBeenCalledTimes(1);
  expect(jobsChanged).not.toHaveBeenCalled();
  send('Try the application again.');
  expect(await screen.findByText('Marked Data Intern as applied.')).toHaveClass('side-chat-note');
  expect(roadmapChanged).toHaveBeenCalledTimes(1);
  expect(jobsChanged).toHaveBeenCalledTimes(1);
 } finally {
  unsubscribeRoadmap();
  unsubscribeJobs();
 }
});

it('retries a history that failed to load before allowing messages', async () => {
 vi.mocked(listPipChats).mockResolvedValue([summary('chat-1', 'Replan week 1')]);
 vi.mocked(readPipChat).mockRejectedValueOnce(new CareerApiError('Down', 502)).mockResolvedValueOnce(history);
 show();
 fireEvent.click(toggle());
 fireEvent.click(await screen.findByRole('button', { name: 'Replan week 1' }));
 expect(await within(pipChat()).findByRole('alert')).toHaveTextContent('We couldn’t load this chat.');
 fireEvent.change(screen.getByRole('textbox', { name: 'Tell Pip what you need' }), { target: { value: 'hello' } });
 expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
 fireEvent.click(within(pipChat()).getByRole('button', { name: 'Try again' }));
 expect(await within(pipChat()).findByText('Let’s replan it.')).toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
});

const elsewhere = (kind: PipChatSummary['kind'], href: string | null): PipChatSummary => ({ ...summary(`${kind}-1`, `Saved ${kind}`), kind, href });
const turns: PipChat['messages'] = history.messages;
async function openSaved(chat: PipChatSummary, messages = turns) {
 vi.mocked(listPipChats).mockResolvedValue([chat]);
 vi.mocked(readPipChat).mockResolvedValue({ ...chat, messages });
 show();
 fireEvent.click(toggle());
 fireEvent.click(await screen.findByRole('button', { name: chat.title }));
 await waitFor(() => expect(within(pipChat()).queryByText('Loading this chat…')).toBeNull());
}

it.each([
 ['roadmap', '/roadmap?chat=1', 'Open Roadmap', '/roadmap', true],
 ['skill', '/cv?rate=Python', 'Open Skills Profile', '/cv', true],
 ['cv_review', '/cv?review=cv-1', 'Open Skills Profile', '/cv?review=cv-1', true],
 ['goal', '/career-goal/chat', 'Open Career goal chat', '/career-goal/chat', false],
 ['goal_refine', '/career-goal/chat?refine=1', 'Open Career goal chat', '/career-goal/chat?refine=1', false],
 ['discovery', '/career-goal/discovery', 'Open Career discovery', '/career-goal/discovery', false],
] as const)('opens a saved %s chat in the side chat and goes to its page only on request', async (kind, href, label, target, staysOpen) => {
 await openSaved(elsewhere(kind, href));
 expect(within(pipChat()).getByText('Let’s replan it.')).toBeInTheDocument();
 expect(push).not.toHaveBeenCalled();
 fireEvent.click(within(pipChat()).getByRole('button', { name: label }));
 expect(push).toHaveBeenCalledWith(target);
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' }) !== null).toBe(staysOpen);
});

it.each(['quiz', 'task'] as const)('continues a saved %s chat, which has no page to go to', async kind => {
 vi.mocked(routePipMessage).mockResolvedValue({ reply: 'Sure.', destination: null, offer: null, chat: elsewhere(kind, null), actions: [] });
 await openSaved(elsewhere(kind, null));
 expect(within(pipChat()).queryByRole('button', { name: /^Open / })).toBeNull();
 fireEvent.change(screen.getByRole('textbox', { name: 'Tell Pip what you need' }), { target: { value: 'one more' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await within(pipChat()).findByText('Sure.');
 expect(routePipMessage).toHaveBeenCalledWith('one more', 'synthetic-session', expect.any(AbortSignal), `${kind}-1`, expect.any(Object));
});

it('says plainly that a saved chat has no messages', async () => {
 await openSaved(elsewhere('skill', '/cv?rate=Python'), []);
 expect(within(pipChat()).getByText('No messages were saved for this chat.')).toBeInTheDocument();
 expect(within(pipChat()).getByRole('button', { name: 'Open Skills Profile' })).toBeEnabled();
});

it('goes to a CV review on the current page without reloading it', async () => {
 route.path = '/cv';
 window.history.replaceState(null, '', '/cv');
 const popstate = vi.fn();
 window.addEventListener('popstate', popstate);
 await openSaved(elsewhere('cv_review', '/cv?review=cv-1'));
 fireEvent.click(within(pipChat()).getByRole('button', { name: 'Open Skills Profile' }));
 window.removeEventListener('popstate', popstate);
 expect(`${window.location.pathname}${window.location.search}`).toBe('/cv?review=cv-1');
 expect(popstate).toHaveBeenCalledTimes(1);
 expect(push).not.toHaveBeenCalled();
});

it('shows Pip beside the list', () => {
 render(<PipChats onOpen={vi.fn()} />);
 expect(screen.getByRole('button', { name: 'Pip chats' }).querySelector('img.pip-avatar')).not.toBeNull();
});

it('keeps the list open or closed as last chosen across reloads', async () => {
 vi.mocked(listPipChats).mockResolvedValue([summary('chat-1', 'Replan week 1')]);
 const first = render(<PipChats onOpen={vi.fn()} />);
 fireEvent.click(screen.getByRole('button', { name: 'Pip chats' }));
 expect(await screen.findByRole('button', { name: 'Replan week 1' })).toBeInTheDocument();
 first.unmount();
 const second = render(<PipChats onOpen={vi.fn()} />);
 expect(screen.getByRole('button', { name: 'Pip chats' })).toHaveAttribute('aria-expanded', 'true');
 expect(await screen.findByRole('button', { name: 'Replan week 1' })).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Pip chats' }));
 second.unmount();
 render(<PipChats onOpen={vi.fn()} />);
 expect(screen.getByRole('button', { name: 'Pip chats' })).toHaveAttribute('aria-expanded', 'false');
});
