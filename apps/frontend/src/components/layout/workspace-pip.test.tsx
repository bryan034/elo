import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorkspacePip, movePosition } from './workspace-pip';
import { routePipMessage, type PipRoute } from '@/lib/api/career';

const flags = vi.hoisted(() => ({ jobs: true }));
vi.mock('@/lib/feature-flags', () => ({ featureFlags: flags }));

const push = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ path: '/dashboard' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }), usePathname: () => route.path }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'synthetic-session' }) }));
vi.mock('@/lib/api/career', async original => ({ ...await original<typeof import('@/lib/api/career')>(), routePipMessage: vi.fn() }));

class TestPointerEvent extends MouseEvent {
 pointerId: number; isPrimary: boolean; pointerType: string;
 constructor(type: string, init: PointerEventInit = {}) {
  super(type, init);
  this.pointerId = init.pointerId ?? 1; this.isPrimary = init.isPrimary ?? true; this.pointerType = init.pointerType ?? 'mouse';
 }
}
const originals = { PointerEvent: window.PointerEvent, ResizeObserver: window.ResizeObserver, matchMedia: window.matchMedia };
beforeAll(() => {
 Object.assign(window, { PointerEvent: TestPointerEvent, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
 HTMLElement.prototype.setPointerCapture = () => {};
});
afterAll(() => { Object.assign(window, originals); });
beforeEach(() => { flags.jobs = true; route.path = '/dashboard'; push.mockReset(); vi.mocked(routePipMessage).mockReset(); });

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
 for (const name of ['Discuss my career goal', 'Plan my roadmap', 'Improve my skills', 'Find jobs']) expect(within(region).getByRole('button', { name })).toBeInTheDocument();
 await waitFor(() => expect(screen.getByRole('textbox', { name: 'Tell Pip what you need' })).toHaveFocus());
 expect(region.closest('.side-chat.helper-open')).not.toBeNull();
});

it.each([
 ['/dashboard', 'Help'], ['/career-goal', 'Career'], ['/career-goal/interview', 'Career'],
 ['/roadmap', 'Roadmap'], ['/cv', 'Skills'], ['/jobs', 'Jobs'],
])('names the agent for %s in the header', (path, label) => {
 route.path = path;
 expect(open().querySelector('.adviser-context')).toHaveTextContent(label);
});

it('hides the Find jobs shortcut when jobs are disabled', () => {
 flags.jobs = false;
 const region = open();
 expect(within(region).queryByRole('button', { name: 'Find jobs' })).not.toBeInTheDocument();
 expect(within(region).getByRole('button', { name: 'Plan my roadmap' })).toBeEnabled();
});

it('stays put when a typed message routes to disabled jobs', async () => {
 flags.jobs = false;
 vi.mocked(routePipMessage).mockResolvedValue({ reply: 'Let’s look for openings.',
  destination: { kind: 'page', target: 'jobs', href: '/jobs', label: 'Search Jobs' } });
 open();
 type('Find me an internship');
 expect(await within(chat()).findByText('Jobs aren’t available yet.')).toBeInTheDocument();
 expect(push).not.toHaveBeenCalled();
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

it('routes a typed message through the API, shows the reply and opens the page', async () => {
 let answer: (value: PipRoute) => void = () => {};
 vi.mocked(routePipMessage).mockImplementation(() => new Promise(resolve => { answer = resolve; }));
 open();
 type('  Where do I see interview questions?  ');
 expect(routePipMessage).toHaveBeenCalledWith('Where do I see interview questions?', 'synthetic-session', expect.any(AbortSignal));
 expect(screen.getByRole('status', { name: 'Pip is thinking' })).toBeInTheDocument();
 await act(async () => answer({ reply: 'Your interview preparation page lists likely questions.',
  destination: { kind: 'page', target: 'interview_preparation', href: '/career-goal/interview', label: 'Interview preparation' } }));
 expect(within(chat()).getByText('Your interview preparation page lists likely questions.')).toBeInTheDocument();
 expect(screen.queryByRole('status', { name: 'Pip is thinking' })).toBeNull();
 expect(push).toHaveBeenCalledWith('/career-goal/interview');
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('hands a typed message to the destination chat once and closes', async () => {
 vi.mocked(routePipMessage).mockResolvedValue({ reply: 'Let’s plan that together.',
  destination: { kind: 'chat', target: 'roadmap_adviser_chat', href: '/roadmap?chat=1', label: 'Roadmap chat' } });
 open();
 type('I can only study on weekends');
 await waitFor(() => expect(push).toHaveBeenCalledWith('/roadmap?chat=1'));
 expect(screen.queryByRole('region', { name: 'Ask Pip for help' })).toBeNull();
 const handoff = JSON.parse(sessionStorage.getItem('elo.pip.handoff')!);
 expect(handoff).toMatchObject({ target: 'roadmap_adviser_chat', message: 'I can only study on weekends' });
 expect(Date.now() - Date.parse(handoff.created_at)).toBeLessThan(5000);
});

it('asks the user to pick an option when nothing matches', async () => {
 vi.mocked(routePipMessage).mockResolvedValue({ reply: 'Pick one of the options below.', destination: null });
 open();
 type('Tell me a joke');
 expect(await within(chat()).findByText('Pick one of the options below.')).toBeInTheDocument();
 expect(within(chat()).getByRole('button', { name: 'Find jobs' })).toBeInTheDocument();
 expect(push).not.toHaveBeenCalled();
});

it('offers a retry and the quick replies when the route request fails', async () => {
 vi.mocked(routePipMessage).mockRejectedValueOnce(new Error('Career Goal is unavailable. Please retry.'))
  .mockResolvedValueOnce({ reply: 'Let’s look at your skills.', destination: { kind: 'page', target: 'skills_profile', href: '/cv', label: 'Skills Profile' } });
 open();
 type('How good is my SQL?');
 expect(await screen.findByRole('alert')).toHaveTextContent('Career Goal is unavailable. Please retry.');
 for (const name of ['Discuss my career goal', 'Plan my roadmap', 'Improve my skills', 'Find jobs']) expect(within(chat()).getByRole('button', { name })).toBeEnabled();
 fireEvent.click(within(chat()).getByRole('button', { name: 'Try again' }));
 await waitFor(() => expect(push).toHaveBeenCalledWith('/cv'));
 expect(routePipMessage).toHaveBeenNthCalledWith(2, 'How good is my SQL?', 'synthetic-session', expect.any(AbortSignal));
 expect(within(chat()).getAllByText('How good is my SQL?')).toHaveLength(1);
 expect(within(chat()).queryByRole('button', { name: 'Try again' })).toBeNull();
});

const area = { width: 1000, height: 800 }, mascot = { width: 100, height: 100 };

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
