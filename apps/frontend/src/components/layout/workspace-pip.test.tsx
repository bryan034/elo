import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { takePipHandoff } from '@/lib/pip-handoff';
import { PipHelperChat } from './pip-helper-chat';
import { WorkspacePip, movePosition } from './workspace-pip';
import { PremiumDialog } from '@/components/ui/premium-dialog';
import * as billingApi from '@/lib/api/billing';
import * as socials from '@/lib/api/socials';
import { onWorkspaceChanged } from '@/lib/workspace-events';
import { notifyPageSideChatOpened, recordPipChat } from './pip-chat-events';
import { CareerApiError, deletePipChat, readPipChat, routePipMessage, savePipChatRecord, type PipChat, type PipDestination, type PipOffer, type PipRoute } from '@/lib/api/career';

const flags = vi.hoisted(() => ({ jobs: true }));
vi.mock('@/lib/feature-flags', () => ({ featureFlags: flags }));

const push = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ path: '/dashboard' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }), usePathname: () => route.path }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'synthetic-session' }) }));
const device = vi.hoisted(() => ({ zone: 'Asia/Singapore' as string | null }));
vi.mock('@/features/profile/planning-preferences', () => ({ deviceTimeZone: () => { if (!device.zone) throw new Error('No time zone'); return device.zone; } }));
vi.mock('@/lib/api/career', async original => ({ ...await original<typeof import('@/lib/api/career')>(), routePipMessage: vi.fn(), readPipChat: vi.fn(), deletePipChat: vi.fn(), savePipChatRecord: vi.fn() }));
const saved = { id: 'chat-1', kind: 'helper' as const, href: null, title: 'Replan week 1', created_at: '2026-12-01T02:00:00Z', updated_at: '2026-12-01T02:00:00Z' };
const answered = (reply: string, destination: PipRoute['destination'] = null, offer: PipOffer | null = null): PipRoute => ({ reply, destination, offer, chat: saved, actions: [] });
const sentFrom = (path: string) => ({ path, time_zone: 'Asia/Singapore', turn_id: expect.any(String) });
const interview: PipDestination = { kind: 'page', target: 'interview_preparation', href: '/career-goal/interview', label: 'Interview preparation' };
const adviser: PipDestination = { kind: 'chat', target: 'roadmap_adviser_chat', href: '/roadmap?chat=1', label: 'Roadmap chat' };
const goalChat: PipDestination = { kind: 'chat', target: 'career_goal_chat', href: '/career-goal/chat', label: 'Career goal chat' };
const upgrade: PipDestination = { kind: 'page', target: 'upgrade_premium', href: '/profile/billing', label: 'Upgrade to Premium' };
const quickReplyNames = ['What can I do here?', 'Discuss my career goal', 'Plan my roadmap', 'Improve my skills', 'Find jobs', 'Find an expert'];
const button = (name: string) => within(chat()).getByRole('button', { name });
const noButton = (name: string | RegExp) => expect(within(chat()).queryByRole('button', { name })).toBeNull();
function visit(path: string) {
 window.history.replaceState(null, '', path);
 route.path = window.location.pathname;
}

class TestPointerEvent extends MouseEvent {
 pointerId: number; isPrimary: boolean; pointerType: string;
 constructor(type: string, init: PointerEventInit = {}) {
  super(type, init);
  this.pointerId = init.pointerId ?? 1; this.isPrimary = init.isPrimary ?? true; this.pointerType = init.pointerType ?? 'mouse';
 }
}
const touch = { coarse: false, phone: false };
const originals = { PointerEvent: window.PointerEvent, ResizeObserver: window.ResizeObserver, matchMedia: window.matchMedia };
beforeAll(() => {
 Object.assign(window, { PointerEvent: TestPointerEvent, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  matchMedia: (query: string) => ({ matches: query === '(max-width: 600px)' ? touch.phone : query !== '(pointer: coarse)' || touch.coarse, addEventListener() {}, removeEventListener() {} }) });
 HTMLElement.prototype.setPointerCapture = () => {};
});
afterAll(() => { Object.assign(window, originals); });
beforeEach(() => { touch.coarse = touch.phone = false; flags.jobs = true; device.zone = 'Asia/Singapore'; visit('/dashboard'); localStorage.clear(); sessionStorage.clear(); push.mockReset(); vi.mocked(routePipMessage).mockReset(); vi.mocked(readPipChat).mockReset(); vi.mocked(deletePipChat).mockReset(); });
afterEach(() => vi.restoreAllMocks());

const pip = () => screen.getByRole('button', { name: 'Open Pip' });
const chat = () => screen.getByRole('region', { name: 'Ask Pip for help' });
function open() {
 render(<WorkspacePip />);
 fireEvent.click(pip(), { detail: 1 });
 return chat();
}
function type(message: string) {
 fireEvent.change(screen.getByRole('textbox', { name: 'Tell Pip what you need' }), { target: { value: message } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
}

it('opens a side chat that asks what the user needs, focused on the composer', async () => {
 const region = open();
 expect(pip()).toHaveAttribute('aria-expanded', 'true');
 expect(within(region).getByText('What do you need help with?')).toBeInTheDocument();
 expect(within(region).getByText('Pip:')).toHaveClass('cv-visually-hidden');
 const offered = [...region.querySelectorAll('.side-chat-replies button')].map(item => item.textContent);
 expect(offered).toEqual(quickReplyNames);
 await waitFor(() => expect(screen.getByRole('textbox', { name: 'Tell Pip what you need' })).toHaveFocus());
 expect(region.closest('.side-chat.helper-open')).not.toBeNull();
});

it('leaves the keyboard closed when the side chat opens on a touch screen', async () => {
 touch.coarse = true;
 const region = open();
 const box = within(region).getByRole('textbox', { name: 'Tell Pip what you need' });
 await act(async () => { await Promise.resolve(); });
 expect(box).not.toHaveFocus();
});

it('focuses Close in the phone sheet and restores the launcher on dismissal', () => {
 touch.phone = touch.coarse = true;
 render(<div className="app"><WorkspacePip /></div>);
 const launcher = pip();
 fireEvent.click(launcher);
 const sheet = screen.getByRole('dialog', { name: 'Ask Pip for help' });
 const close = within(sheet).getByRole('button', { name: 'Close chat with Pip' });
 expect(close).toHaveFocus();
 fireEvent.click(close);
 expect(launcher).toHaveFocus();
});

const caption = () => chat().querySelector('.adviser-context');

it('shows Online for a new chat, then the chat title, and keeps follow-ups in that chat', async () => {
 visit('/roadmap');
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which week?'));
 open();
 expect(caption()).toHaveTextContent('Online');
 expect(caption()).not.toHaveClass('adviser-context-title');
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 expect(caption()).toHaveTextContent('Replan week 1');
 expect(caption()).toHaveClass('adviser-context-title');
 expect(routePipMessage).toHaveBeenNthCalledWith(1, 'replan my week 1', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/roadmap'));
 type('the first one');
 await waitFor(() => expect(routePipMessage).toHaveBeenNthCalledWith(2, 'the first one', 'synthetic-session', expect.any(AbortSignal), 'chat-1', sentFrom('/roadmap')));
});

it('starts a new chat from the menu', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which week?'));
 open();
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 fireEvent.click(within(chat()).getByRole('button', { name: 'Chat settings' }));
 fireEvent.click(within(chat()).getByRole('button', { name: 'New chat' }));
 expect(caption()).toHaveTextContent('Online');
 expect(within(chat()).queryByText('Which week?')).toBeNull();
 type('something else');
 await waitFor(() => expect(routePipMessage).toHaveBeenLastCalledWith('something else', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/dashboard')));
});

it('keeps whole Unicode characters when applying Pip history limits', async () => {
 const title = 'A' + '🌱'.repeat(119);
 const subject = 'B' + '🌱'.repeat(159);
 const content = 'C' + '🌱'.repeat(3999);
 await recordPipChat('synthetic-session', { kind: 'skill', title, subject, messages: [{ role: 'user', content: content + '!' }] });
 expect(savePipChatRecord).toHaveBeenCalledWith({ kind: 'skill', title, subject, messages: [{ role: 'user', content }] }, 'synthetic-session');
});

it('reports a failed history save without displaying the private exchange or provider details', async () => {
 render(<WorkspacePip />);
 vi.mocked(savePipChatRecord).mockRejectedValueOnce(new Error('Private provider detail'));
 await act(async () => {
  await recordPipChat('synthetic-session', { kind: 'skill', title: 'Private skill', messages: [{ role: 'user', content: 'Private question' }] });
 });
 expect(screen.getByRole('status')).toHaveTextContent('Couldn’t save this conversation to Pip chats.');
 expect(screen.queryByText(/Private/)).toBeNull();
});

it('deletes the saved chat from the menu after confirming and says so', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which week?'));
 vi.mocked(deletePipChat).mockResolvedValue(undefined);
 open();
 expect(within(chat()).queryByRole('button', { name: 'Delete chat' })).toBeNull();
 fireEvent.click(within(chat()).getByRole('button', { name: 'Chat settings' }));
 expect(button('Delete chat')).toBeDisabled();
 fireEvent.click(within(chat()).getByRole('button', { name: 'Chat settings' }));
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 fireEvent.click(within(chat()).getByRole('button', { name: 'Chat settings' }));
 fireEvent.click(button('Delete chat'));
 expect(deletePipChat).not.toHaveBeenCalled();
 fireEvent.click(button('Cancel'));
 fireEvent.click(button('Delete chat'));
 fireEvent.click(button('Delete'));
 await waitFor(() => expect(deletePipChat).toHaveBeenCalledWith('chat-1', 'synthetic-session'));
 await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Chat deleted'));
 expect(caption()).toHaveTextContent('Online');
 expect(within(chat()).queryByText('Which week?')).toBeNull();
});

it('keeps the chat and shows the reason when deleting fails', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which week?'));
 vi.mocked(deletePipChat).mockRejectedValue(new CareerApiError('Pip is unavailable. Try again.', 503));
 open();
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 fireEvent.click(within(chat()).getByRole('button', { name: 'Chat settings' }));
 fireEvent.click(button('Delete chat'));
 fireEvent.click(button('Delete'));
 await within(chat()).findByRole('alert');
 expect(within(chat()).getByText('Which week?')).toBeInTheDocument();
 expect(screen.queryByRole('status')).toBeNull();
});

it('drops an expired chat so the retry starts a new one', async () => {
 vi.mocked(routePipMessage).mockResolvedValueOnce(answered('Which week?'))
  .mockRejectedValueOnce(new CareerApiError('Chat not found', 404))
  .mockResolvedValueOnce(answered('Sure.'));
 open();
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 type('the first one');
 expect(await screen.findByRole('alert')).toHaveTextContent('That chat is no longer available.');
 expect(caption()).toHaveTextContent('Online');
 fireEvent.click(within(chat()).getByRole('button', { name: 'Try again' }));
 await within(chat()).findByText('Sure.');
 expect(routePipMessage).toHaveBeenLastCalledWith('the first one', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/dashboard'));
});

it('hides the Find jobs shortcut when jobs are disabled', () => {
 flags.jobs = false;
 const region = open();
 expect(within(region).queryByRole('button', { name: 'Find jobs' })).not.toBeInTheDocument();
 expect(within(region).getByRole('button', { name: 'Plan my roadmap' })).toBeEnabled();
});

it('stays put when a typed message routes to disabled jobs', async () => {
 flags.jobs = false;
 vi.mocked(routePipMessage).mockResolvedValue(answered('Let’s look for openings.',
  { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' }));
 open();
 type('Find me an internship');
 expect(await within(chat()).findByText('Jobs aren’t available yet.')).toBeInTheDocument();
 noButton('Go to Search Jobs');
 expect(button('What can I do here?')).toBeEnabled();
 expect(push).not.toHaveBeenCalled();
});

it('drops an offer that leads to disabled jobs', async () => {
 flags.jobs = false;
 const jobs: PipDestination = { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' };
 vi.mocked(routePipMessage).mockResolvedValue(answered('Here is your goal.', null,
  { text: 'Would you like me to look for openings?', action: { label: 'Search Jobs', destination: jobs, handoff: null } }));
 open();
 type('What next?');
 expect(await within(chat()).findByText('Here is your goal.')).toBeInTheDocument();
 expect(within(chat()).queryByText('Would you like me to look for openings?')).toBeNull();
 noButton('Yes');
 expect(button('What can I do here?')).toBeEnabled();
});

it('closes with Escape or the Close button and returns focus to Pip', async () => {
 open();
 fireEvent.keyDown(document, { key: 'Escape' });
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 await waitFor(() => expect(pip()).toHaveFocus());
 fireEvent.click(pip(), { detail: 1 });
 fireEvent.click(within(chat()).getByRole('button', { name: 'Close chat with Pip' }));
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 await waitFor(() => expect(pip()).toHaveFocus());
});

it('starts a fresh chat when the mascot is clicked after closing', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which week?'));
 open();
 type('replan my week 1');
 await within(chat()).findByText('Which week?');
 fireEvent.click(button('Close chat with Pip'));
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 fireEvent.click(pip(), { detail: 1 });
 expect(caption()).toHaveTextContent('Online');
 expect(within(chat()).queryByText('Which week?')).toBeNull();
 type('something else');
 await waitFor(() => expect(routePipMessage).toHaveBeenLastCalledWith('something else', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/dashboard')));
});

it('closes when a page opens its own side chat', () => {
 open();
 act(() => notifyPageSideChatOpened());
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 expect(pip()).toHaveAttribute('aria-expanded', 'false');
});

it('does not open the chat after a drag, but does after a plain click', () => {
 render(<WorkspacePip />);
 fireEvent.pointerDown(pip(), { button: 0, clientX: 10, clientY: 10 });
 fireEvent.pointerMove(pip(), { clientX: 80, clientY: 40 });
 fireEvent.pointerUp(pip(), { clientX: 80, clientY: 40 });
 fireEvent.click(pip(), { detail: 1 });
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 fireEvent.pointerDown(pip(), { button: 0, clientX: 80, clientY: 40 });
 fireEvent.pointerUp(pip(), { clientX: 80, clientY: 40 });
 fireEvent.click(pip(), { detail: 1 });
 expect(chat()).toBeInTheDocument();
});

it('keeps the mascot size setting inside the chat', () => {
 const region = open();
 fireEvent.click(within(region).getByRole('button', { name: 'Chat settings' }));
 fireEvent.click(within(within(region).getByRole('group', { name: 'Mascot size' })).getByRole('radio', { name: 'Large' }));
 expect(document.querySelector('.workspace-pip')).toHaveAttribute('data-size', 'large');
 expect(JSON.parse(localStorage.getItem('elo.pip.preferences')!)).toMatchObject({ size: 'large' });
});

it('closes only the settings menu on Escape and keeps the chat open', () => {
 const region = open();
 const settings = within(region).getByRole('button', { name: 'Chat settings' });
 fireEvent.click(settings);
 fireEvent.keyDown(within(region).getByRole('radio', { name: 'Medium' }), { key: 'Escape' });
 expect(within(region).queryByRole('group', { name: 'Mascot size' })).toBeNull();
 expect(settings).toHaveFocus();
 expect(chat()).toBeInTheDocument();
 fireEvent.keyDown(settings, { key: 'Escape' });
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
});

it('routes quick replies locally without calling the API', () => {
 const region = open();
 fireEvent.click(within(region).getByRole('button', { name: 'Find jobs' }));
 expect(push).toHaveBeenCalledWith('/jobs');
 expect(within(chat()).getByText('Find jobs', { selector: '.adviser-bubble' })).toBeInTheDocument();
 fireEvent.click(pip(), { detail: 1 });
 fireEvent.click(pip(), { detail: 1 });
 fireEvent.click(within(chat()).getByRole('button', { name: 'Discuss my career goal' }));
 expect(push).toHaveBeenLastCalledWith('/career-goal/chat');
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 expect(routePipMessage).not.toHaveBeenCalled();
});

it('shows the reply with a button and opens the page only when it is clicked', async () => {
 let answer: (value: PipRoute) => void = () => {};
 vi.mocked(routePipMessage).mockImplementation(() => new Promise(resolve => { answer = resolve; }));
 visit('/calendar?view=week');
 open();
 type('  Where do I see interview questions?  ');
 expect(routePipMessage).toHaveBeenCalledWith('Where do I see interview questions?', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/calendar?view=week'));
 expect(screen.getByRole('status', { name: 'Pip is thinking' })).toBeInTheDocument();
 await act(async () => answer(answered('Your interview preparation page lists likely questions.', interview)));
 expect(within(chat()).getByText('Your interview preparation page lists likely questions.')).toBeInTheDocument();
 expect(screen.queryByRole('status', { name: 'Pip is thinking' })).toBeNull();
 expect(push).not.toHaveBeenCalled();
 noButton('Find jobs');
 fireEvent.click(button('Go to Interview preparation'));
 expect(push).toHaveBeenCalledWith('/career-goal/interview');
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 expect(chat()).toBeInTheDocument();
 expect(screen.getByRole('textbox', { name: 'Tell Pip what you need' })).toHaveFocus();
});

it('hands a typed message to the destination chat once it is opened and closes', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Let’s talk it through.', goalChat));
 open();
 type('I want to change my goal');
 await within(chat()).findByText('Let’s talk it through.');
 expect(push).not.toHaveBeenCalled();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 fireEvent.click(button('Open Career goal chat'));
 expect(push).toHaveBeenCalledWith('/career-goal/chat');
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 expect(takePipHandoff('career_goal_chat')).toBe('I want to change my goal');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
});

it.each([adviser, { kind: 'page', target: 'roadmap_adviser_chat', href: '/roadmap', label: 'Roadmap' } satisfies PipDestination,
 { kind: 'page', target: 'roadmap', href: '/roadmap', label: 'Roadmap' } satisfies PipDestination])('opens the Roadmap page from a $target $kind destination and stays open', async destination => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Let’s plan that together.', destination));
 open();
 type('can you curate a plan for me on 21st dec');
 await within(chat()).findByText('Let’s plan that together.');
 fireEvent.click(button('Open Roadmap'));
 expect(push).toHaveBeenCalledWith('/roadmap');
 expect(within(chat()).getByText('Let’s plan that together.')).toBeInTheDocument();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 type('make it two hours');
 await waitFor(() => expect(routePipMessage).toHaveBeenLastCalledWith('make it two hours', 'synthetic-session', expect.any(AbortSignal), 'chat-1', sentFrom('/dashboard')));
});

it('keeps the conversation and stays open from the Plan my roadmap quick reply', () => {
 open();
 fireEvent.click(button('Plan my roadmap'));
 expect(push).toHaveBeenCalledWith('/roadmap');
 expect(within(chat()).getByText('Let’s plan your roadmap together.')).toBeInTheDocument();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('does not renavigate from the Plan my roadmap quick reply on the Roadmap', () => {
 visit('/roadmap?view=week');
 open();
 fireEvent.click(button('Plan my roadmap'));
 expect(push).not.toHaveBeenCalled();
 expect(chat()).toBeInTheDocument();
});

it('hides the destination button on the page it leads to', async () => {
 visit('/career-goal/interview');
 vi.mocked(routePipMessage).mockResolvedValue(answered('You are already here.', interview));
 open();
 type('Where do I see interview questions?');
 await within(chat()).findByText('You are already here.');
 noButton('Go to Interview preparation');
 expect(button('Find jobs')).toBeEnabled();
});

it.each(['fresh', 'restored'])('opens the Premium dialog on Billing from a %s Pip reply', async source => {
 const restored = source === 'restored';
 visit('/profile/billing');
 const checkout = vi.spyOn(billingApi, 'billingRedirect');
 const reply = 'Premium lets you plan every week.';
 vi.mocked(routePipMessage).mockResolvedValue(answered(reply, upgrade));
 vi.mocked(readPipChat).mockResolvedValue({ ...saved, messages: [
  { id: 'm1', role: 'pip', content: reply, destination: upgrade, created_at: saved.created_at },
 ] });
 render(<><PipHelperChat id="pip" savedChat={restored ? saved : null} onClose={vi.fn()} /><PremiumDialog /></>);
 if (!restored) type('How do I upgrade?');

 const action = await within(chat()).findByRole('button', { name: 'Upgrade to Premium' });
 expect(screen.queryByRole('dialog')).toBeNull();
 action.focus();
 fireEvent.click(action);
 const dialog = screen.getByRole('dialog', { name: 'Plan your career without the waiting.' });
 expect(dialog).toHaveTextContent('elo Premium');
 expect(window.location.pathname).toBe('/profile/billing');
 expect(push).not.toHaveBeenCalled();
 expect(checkout).not.toHaveBeenCalled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
 expect(action).toHaveFocus();
});

it('keeps the Billing destination as a page link', async () => {
 const billing: PipDestination = { kind: 'page', target: 'billing', href: '/profile/billing', label: 'Billing' };
 vi.mocked(routePipMessage).mockResolvedValue(answered('You can see your plan in Billing.', billing));
 open();
 type('Where can I see my plan?');
 const action = await within(chat()).findByRole('button', { name: 'Go to Billing' });
 fireEvent.click(action);
 expect(push).toHaveBeenCalledWith('/profile/billing');
});

it('hides the Open Roadmap button on the Roadmap and reports a possible roadmap change once', async () => {
 visit('/roadmap?view=week');
 const changed = vi.fn();
 const stop = onWorkspaceChanged('roadmap', changed);
 vi.mocked(routePipMessage).mockResolvedValue({ ...answered('I added a session.', adviser),
  actions: [{ kind: 'add_task', status: 'done', summary: 'Added SQL practice.', service: 'roadmap' }] });
 open();
 type('Plan a session on 21 December');
 await within(chat()).findByText('I added a session.');
 noButton('Open Roadmap');
 expect(changed).toHaveBeenCalledTimes(1);
 vi.mocked(routePipMessage).mockResolvedValue(answered('Which day?', adviser));
 type('Plan another');
 await within(chat()).findByText('Which day?');
 expect(changed).toHaveBeenCalledTimes(2);
 stop();
});

const replan: PipOffer = { text: 'Would you like me to help you replan your missed sessions?',
 action: { label: 'Replan missed sessions', destination: adviser, handoff: 'Help me replan the sessions I missed.' } };

it('opens the offered chat with its handoff when the user says yes', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Here is your goal.', null,
  { text: 'Would you like to refine it?', action: { label: 'Refine', destination: goalChat, handoff: 'Help me refine my goal.' } }));
 open();
 type('How am I doing?');
 await within(chat()).findByText('Would you like to refine it?');
 noButton('Find jobs');
 expect(push).not.toHaveBeenCalled();
 fireEvent.click(button('Yes'));
 expect(push).toHaveBeenCalledWith('/career-goal/chat');
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 expect(takePipHandoff('career_goal_chat')).toBe('Help me refine my goal.');
});

it('opens the Roadmap and sends an accepted roadmap handoff as the next message of the same chat', async () => {
 vi.mocked(routePipMessage).mockResolvedValueOnce(answered('You missed two sessions.', null, replan)).mockResolvedValueOnce(answered('Here is a new plan.'));
 open();
 type('How am I doing?');
 await within(chat()).findByText(replan.text);
 fireEvent.click(button('Yes'));
 expect(push).toHaveBeenCalledWith('/roadmap');
 await within(chat()).findByText('Here is a new plan.');
 expect(routePipMessage).toHaveBeenLastCalledWith('Help me replan the sessions I missed.', 'synthetic-session', expect.any(AbortSignal), 'chat-1', sentFrom('/roadmap'));
 expect(within(chat()).getAllByText('Help me replan the sessions I missed.', { selector: '.adviser-bubble' })).toHaveLength(1);
 expect(within(chat()).queryByText('Yes', { selector: '.adviser-bubble' })).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('opens the offered page and keeps the chat open when the user says yes', async () => {
 const today: PipDestination = { kind: 'page', target: 'roadmap', href: '/roadmap?view=day', label: 'Roadmap' };
 vi.mocked(routePipMessage).mockResolvedValue(answered('You have a session today.', null,
  { text: 'Would you like me to open today’s sessions in your Roadmap?', action: { label: 'Open a day', destination: today, handoff: null } }));
 open();
 type('What is on today?');
 await within(chat()).findByText('You have a session today.');
 fireEvent.click(button('Yes'));
 expect(push).toHaveBeenCalledWith('/roadmap?view=day');
 expect(within(chat()).getByText('Yes', { selector: '.adviser-bubble' })).toBeInTheDocument();
 noButton('Yes');
 noButton('No thanks');
});

it('shows the quick replies when the user declines an offer', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('You missed two sessions.', null, replan));
 open();
 type('How am I doing?');
 await within(chat()).findByText(replan.text);
 fireEvent.click(button('No thanks'));
 expect(within(chat()).getByText('No thanks', { selector: '.adviser-bubble' })).toBeInTheDocument();
 noButton('Yes');
 noButton('No thanks');
 for (const name of quickReplyNames) expect(button(name)).toBeEnabled();
 expect(push).not.toHaveBeenCalled();
});

it('keeps only the latest offer actionable', async () => {
 vi.mocked(routePipMessage).mockResolvedValueOnce(answered('You missed two sessions.', null, replan)).mockResolvedValueOnce(answered('Sure.'));
 open();
 type('How am I doing?');
 await within(chat()).findByText(replan.text);
 type('Tell me something else');
 await within(chat()).findByText('Sure.');
 expect(within(chat()).getByText(replan.text)).toBeInTheDocument();
 noButton('Yes');
});

it('asks the API what the current page offers and keeps an unsent draft', async () => {
 visit('/calendar');
 vi.mocked(routePipMessage).mockResolvedValue(answered('This is your study calendar.\n\nHere you can:\n• Open a day'));
 const region = open();
 const box = screen.getByRole('textbox', { name: 'Tell Pip what you need' });
 fireEvent.change(box, { target: { value: 'half a thought' } });
 fireEvent.click(within(region).getByRole('button', { name: 'What can I do here?' }));
 expect(routePipMessage).toHaveBeenCalledWith('What can I do on this page?', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/calendar'));
 expect(within(region).getByText('What can I do on this page?', { selector: '.adviser-bubble' })).toBeInTheDocument();
 const reply = await within(region).findByText(/This is your study calendar/);
 expect(reply.closest('.adviser-bubble')?.textContent).toContain('Here you can:\n• Open a day');
 expect(readFileSync(join(process.cwd(), 'src/styles/side-chat.css'), 'utf8')).toMatch(/\.adviser-message\.assistant \.adviser-bubble\{white-space:pre-line\}/);
 expect(box).toHaveValue('half a thought');
 expect(push).not.toHaveBeenCalled();
});

it('sends the page without a time zone when the device has none', async () => {
 device.zone = null;
 vi.mocked(routePipMessage).mockResolvedValue(answered('Sure.'));
 open();
 type('hello');
 await within(chat()).findByText('Sure.');
 expect(routePipMessage).toHaveBeenCalledWith('hello', 'synthetic-session', expect.any(AbortSignal), undefined, { path: '/dashboard', turn_id: expect.any(String) });
});

it('offers saved destinations as buttons without opening them or restoring offers', async () => {
 const at = '2026-12-01T02:00:00Z';
 const history: PipChat = { ...saved, messages: [
  { id: 'm1', role: 'user', content: 'I can only study on weekends', destination: null, created_at: at },
  { id: 'm2', role: 'pip', content: 'Let’s plan that together.', destination: adviser, created_at: at },
  { id: 'm3', role: 'pip', content: 'Would you like me to open your interview preparation?', destination: interview, created_at: at },
 ] };
 vi.mocked(readPipChat).mockResolvedValue(history);
 render(<PipHelperChat id="pip" savedChat={saved} onClose={vi.fn()} />);
 await within(chat()).findByText('Let’s plan that together.');
 expect(button('Go to Interview preparation')).toBeEnabled();
 noButton('Yes');
 noButton('No thanks');
 expect(push).not.toHaveBeenCalled();
 fireEvent.click(button('Go to Interview preparation'));
 expect(push).toHaveBeenLastCalledWith('/career-goal/interview');
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 fireEvent.click(button('Open Roadmap'));
 expect(push).toHaveBeenLastCalledWith('/roadmap');
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('asks the user to pick an option when nothing matches', async () => {
 vi.mocked(routePipMessage).mockResolvedValue(answered('Pick one of the options below.'));
 open();
 type('Tell me a joke');
 expect(await within(chat()).findByText('Pick one of the options below.')).toBeInTheDocument();
 expect(within(chat()).getByRole('button', { name: 'Find jobs' })).toBeInTheDocument();
 expect(push).not.toHaveBeenCalled();
});

it('offers a retry and the quick replies when the route request fails', async () => {
 vi.mocked(routePipMessage).mockRejectedValueOnce(new Error('Career Goal is unavailable. Please retry.'))
  .mockResolvedValueOnce(answered('Let’s look at your skills.', { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' }));
 open();
 type('How good is my SQL?');
 expect(await screen.findByRole('alert')).toHaveTextContent('Career Goal is unavailable. Please retry.');
 for (const name of quickReplyNames) expect(within(chat()).getByRole('button', { name })).toBeEnabled();
 fireEvent.click(within(chat()).getByRole('button', { name: 'Try again' }));
 expect(await within(chat()).findByRole('button', { name: 'Go to Skills Profile' })).toBeEnabled();
 expect(push).not.toHaveBeenCalled();
 expect(routePipMessage).toHaveBeenNthCalledWith(2, 'How good is my SQL?', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/dashboard'));
 const attempts = vi.mocked(routePipMessage).mock.calls;
 expect(attempts[1][4]?.turn_id).toBe(attempts[0][4]?.turn_id);
 expect(within(chat()).getAllByText('How good is my SQL?')).toHaveLength(1);
 expect(within(chat()).queryByRole('button', { name: 'Try again' })).toBeNull();
});

const area = { width: 1000, height: 800 }, mascot = { width: 100, height: 100 };
const preferencesKey = 'elo.pip.preferences';
const pipArea = () => pip().closest<HTMLElement>('.workspace-pip')!;

function dockLayout(chatLeft = 604) {
 vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(mascot.width);
 vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(mascot.height);
 vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(area.width);
 vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(area.height);
 const bounds = HTMLElement.prototype.getBoundingClientRect;
 vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
  if (this.matches('.workspace-pip')) return new DOMRect(12, 12, area.width, area.height);
  if (this.matches('.adviser-conversation')) return new DOMRect(chatLeft, 0, 440, area.height);
  return bounds.call(this);
 });
}

function savedPlacement() {
 localStorage.setItem(preferencesKey, JSON.stringify({ size: 'medium', position: { x: 0.5, y: 0.25 } }));
}

it('keeps the saved height and scales horizontal travel when the side chat opens and closes', async () => {
 dockLayout();
 savedPlacement();
 const saved = localStorage.getItem(preferencesKey);
 render(<WorkspacePip />);
 const box = pipArea();
 const expectPlacement = (maxX: string) => {
  expect(box.style.getPropertyValue('--pip-max-x')).toBe(maxX);
  expect(box.style.getPropertyValue('--pip-x')).toBe('0.5');
  expect(box.style.getPropertyValue('--pip-y')).toBe('0.25');
 };

 expectPlacement('');
 fireEvent.click(pip(), { detail: 1 });
 await waitFor(() => expect(box).toHaveAttribute('data-docked', 'beside'));
 expectPlacement('480px');
 fireEvent.click(button('Close chat with Pip'));
 await waitFor(() => expect(box).not.toHaveAttribute('data-docked'));
 expectPlacement('');
 expect(localStorage.getItem(preferencesKey)).toBe(saved);
});

it('saves a docked drag and restores the placement with the chat closed', async () => {
 dockLayout();
 savedPlacement();
 const { unmount } = render(<WorkspacePip />);
 fireEvent.click(pip(), { detail: 1 });
 await waitFor(() => expect(pipArea()).toHaveAttribute('data-docked', 'beside'));
 fireEvent.pointerDown(pip(), { button: 0, clientX: 250, clientY: 200 });
 fireEvent.pointerMove(pip(), { clientX: 370, clientY: 375 });
 expect(JSON.parse(localStorage.getItem(preferencesKey) ?? '{}')).toMatchObject({ position: { x: 0.5, y: 0.25 } });
 fireEvent.pointerUp(pip(), { clientX: 370, clientY: 375 });
 expect(JSON.parse(localStorage.getItem(preferencesKey) ?? '{}')).toMatchObject({ position: { x: 0.75, y: 0.5 } });

 fireEvent.click(button('Close chat with Pip'));
 await waitFor(() => expect(pipArea()).not.toHaveAttribute('data-docked'));
 expect(pipArea().style.getPropertyValue('--pip-x')).toBe('0.75');
 expect(pipArea().style.getPropertyValue('--pip-y')).toBe('0.5');
 unmount();
 render(<WorkspacePip />);
 expect(pipArea().style.getPropertyValue('--pip-x')).toBe('0.75');
 expect(pipArea().style.getPropertyValue('--pip-y')).toBe('0.5');
});

it('saves docked keyboard movement and restores it when a later drag is cancelled', async () => {
 dockLayout();
 savedPlacement();
 open();
 await waitFor(() => expect(pipArea()).toHaveAttribute('data-docked', 'beside'));
 fireEvent.keyDown(pip(), { key: 'ArrowRight' });
 expect(JSON.parse(localStorage.getItem(preferencesKey) ?? '{}')).toMatchObject({ position: { x: 0.55, y: 0.25 } });
 const saved = localStorage.getItem(preferencesKey);

 fireEvent.pointerDown(pip(), { button: 0, clientX: 250, clientY: 200 });
 fireEvent.pointerMove(pip(), { clientX: 250, clientY: 375 });
 expect(pipArea().style.getPropertyValue('--pip-y')).toBe('0.5');
 fireEvent.pointerCancel(pip());
 expect(pipArea().style.getPropertyValue('--pip-x')).toBe('0.55');
 expect(pipArea().style.getPropertyValue('--pip-y')).toBe('0.25');
 expect(localStorage.getItem(preferencesKey)).toBe(saved);
});

it('docks an unplaced Pip beside the chat without saving a position', async () => {
 dockLayout();
 open();
 const box = pipArea();
 await waitFor(() => expect(box).toHaveAttribute('data-docked', 'beside'));
 expect(box).not.toHaveAttribute('data-placed');
 expect(box.style.getPropertyValue('--pip-max-x')).toBe('480px');
 expect(box.style.getPropertyValue('--pip-x')).toBe('1');
 expect(localStorage.getItem(preferencesKey)).toBeNull();
});

it('hides Pip when the dock leaves no room beside the chat', async () => {
 dockLayout(100);
 open();
 await waitFor(() => expect(pipArea()).toHaveAttribute('data-docked', 'no-room'));
});

it('lets the position reach every corner of the area', () => {
 expect(movePosition({ x: 0.5, y: 0.5 }, 5000, 5000, area, mascot)).toEqual({ x: 1, y: 1 });
 expect(movePosition({ x: 0.5, y: 0.5 }, -5000, -5000, area, mascot)).toEqual({ x: 0, y: 0 });
 expect(movePosition({ x: 0.5, y: 0.5 }, 5000, -5000, area, mascot)).toEqual({ x: 1, y: 0 });
 expect(movePosition({ x: 0.5, y: 0.5 }, -5000, 5000, area, mascot)).toEqual({ x: 0, y: 1 });
});

it('maps a drag over the free travel to a fraction, so the full travel is one unit', () => {
 expect(movePosition({ x: 0, y: 0 }, 900, 700, area, mascot)).toEqual({ x: 1, y: 1 });
 expect(movePosition({ x: 0, y: 0 }, 450, 350, area, mascot)).toEqual({ x: 0.5, y: 0.5 });
 expect(movePosition({ x: 0, y: 0 }, 10, 10, { width: 100, height: 100 }, mascot)).toEqual({ x: 1, y: 1 });
});

it('drags Pip to the bottom-right and saves that corner', () => {
 const layout = [
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(mascot.width),
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(mascot.height),
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(area.width),
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(area.height),
 ];
 try {
  localStorage.clear();
  render(<WorkspacePip />);
  const box = document.querySelector<HTMLElement>('.workspace-pip')!;
  expect(box).not.toHaveAttribute('data-placed');
  fireEvent.pointerDown(pip(), { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(pip(), { clientX: 4000, clientY: 4000 });
  fireEvent.pointerUp(pip(), { clientX: 4000, clientY: 4000 });
  expect(box).toHaveAttribute('data-placed', 'true');
  expect(box.style.getPropertyValue('--pip-x')).toBe('1');
  expect(box.style.getPropertyValue('--pip-y')).toBe('1');
  expect(JSON.parse(localStorage.getItem('elo.pip.preferences')!)).toMatchObject({ position: { x: 1, y: 1 } });
 } finally {
  layout.forEach(spy => spy.mockRestore());
 }
});

it('keeps the default home unplaced until the user moves Pip, even after changing size', () => {
 localStorage.clear();
 const region = open();
 fireEvent.click(within(region).getByRole('button', { name: 'Chat settings' }));
 fireEvent.click(within(within(region).getByRole('group', { name: 'Mascot size' })).getByRole('radio', { name: 'Small' }));
 expect(document.querySelector('.workspace-pip')).not.toHaveAttribute('data-placed');
 expect(JSON.parse(localStorage.getItem('elo.pip.preferences')!)).toMatchObject({ position: null, size: 'small' });
});

it('does not shrink the travel area on career chat pages, so every page reaches the bottom edge', () => {
 const css = readFileSync(join(process.cwd(), 'src/styles/pip-chat.css'), 'utf8');
 const career = css.match(/\.app:has\(\.career-agent-page[^{]*\{[^}]*\}/)?.[0] ?? '';
 expect(career).toContain('--pip-rest');
 expect(career).not.toContain('--pip-bottom');
 expect(css).toMatch(/\.workspace-pip:not\(\[data-placed\]\) \.workspace-pip-toggle \{\s*top: calc\(100% - var\(--pip-size\) - var\(--pip-rest\)\);/);
});


it('keeps the Roadmap handoff open and excludes conversation IDs from the networking page context', async () => {
 visit('/chats-socials?tab=messages&thread=private-thread');
 vi.spyOn(socials, 'loadExpertStatus').mockResolvedValue({ status: 'none' });
 vi.mocked(routePipMessage).mockResolvedValue(answered('Let’s plan that together.', adviser));
 open();
 type('Plan my study roadmap');
 await within(chat()).findByText('Let’s plan that together.');
 expect(routePipMessage).toHaveBeenCalledWith('Plan my study roadmap', 'synthetic-session', expect.any(AbortSignal), undefined, sentFrom('/chats-socials'));
 fireEvent.click(button('Open Roadmap'));
 expect(push).toHaveBeenCalledWith('/roadmap');
 expect(within(chat()).getByText('Let’s plan that together.')).toBeVisible();
});

it('rechecks host status when reopening a saved application answer', async () => {
 const application: PipDestination = { kind: 'page', target: 'expert_application', href: '/chats-socials/apply', label: 'Expert application' };
 vi.spyOn(socials, 'loadExpertStatus').mockResolvedValue({ status: 'approved' });
 vi.mocked(readPipChat).mockResolvedValue({ ...saved, messages: [
  { id: 'm1', role: 'pip', content: 'Apply to be an expert.', destination: application, created_at: saved.created_at },
 ] });
 const close = vi.fn();
 render(<PipHelperChat id="pip" savedChat={saved} onClose={close} />);
 const inbox = await within(chat()).findByRole('button', { name: 'Open Expert inbox' });
 expect(push).not.toHaveBeenCalled();
 fireEvent.click(inbox);
 expect(push).toHaveBeenCalledWith('/chats-socials?tab=expert');
 expect(close).toHaveBeenCalledWith(false);
});

it('shows the upgrade dialog from a saved message request after a downgrade', async () => {
 const messages: PipDestination = { kind: 'page', target: 'expert_messages', href: '/chats-socials?tab=messages', label: 'Messages' };
 vi.spyOn(socials, 'loadSocials').mockResolvedValue({
  access: 'locked', expert_application_status: 'none', operator: false, expert_inbox: false, goal_available: false,
  goal_role: null, goal_company: null, members: [], saved_members: [], connected_members: [], experts: [], bookings: [], connections: [], saved_expert_ids: [], incoming: [], recommendations: [], recommendation: null,
 });
 vi.mocked(readPipChat).mockResolvedValue({ ...saved, messages: [
  { id: 'm1', role: 'pip', content: 'Open Messages.', destination: messages, created_at: saved.created_at },
 ] });
 render(<><PipHelperChat id="pip" savedChat={saved} onClose={vi.fn()} /><PremiumDialog /></>);
 fireEvent.click(await within(chat()).findByRole('button', { name: 'Upgrade to Premium' }));
 expect(screen.getByRole('dialog')).toHaveTextContent('Expert networking is Premium');
 expect(push).not.toHaveBeenCalled();
});

it('does not offer an expert shortcut in a task-only conversation', async () => {
 const task = { ...saved, kind: 'task' as const };
 vi.mocked(readPipChat).mockResolvedValue({ ...task, messages: [] });
 vi.mocked(routePipMessage).mockResolvedValue({ ...answered('Review your notes.'), chat: task });
 render(<PipHelperChat id="pip" savedChat={task} onClose={vi.fn()} />);
 await waitFor(() => expect(within(chat()).queryByText('Loading this chat…')).toBeNull());
 type('What do I do first?');
 await within(chat()).findByText('Review your notes.');
 noButton('Find an expert');
});
