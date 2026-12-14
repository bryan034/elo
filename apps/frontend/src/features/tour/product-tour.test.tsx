import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TourProvider, useTour } from './tour-provider';
import { isTourPending, markTourPending } from './tour-storage';

const push = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ push: (path: string) => push(path) }));
const route = vi.hoisted(() => ({ path: '/settings', listeners: new Set<() => void>() }));
const session = vi.hoisted(() => ({ account: { id: 'synthetic' }, token: 'synthetic-token', sessionChecking: false, sessionError: '' }));
vi.mock('next/navigation', async () => {
 const { useSyncExternalStore } = await import('react');
 const subscribe = (listener: () => void) => { route.listeners.add(listener); return () => { route.listeners.delete(listener); }; };
 return { useRouter: () => router, usePathname: () => useSyncExternalStore(subscribe, () => route.path) };
});
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
const data = vi.hoisted(() => ({ goal: vi.fn(), skills: vi.fn(), evaluation: vi.fn(), roadmap: vi.fn() }));
vi.mock('@/lib/api/workspace-summary', () => ({ loadGoal: data.goal, loadSkills: data.skills, loadRoadmap: data.roadmap }));
vi.mock('@/lib/api/assessment', () => ({ assessmentApi: data.evaluation }));
const nothingDone = () => {
 data.goal.mockResolvedValue({ goal: null });
 data.skills.mockResolvedValue({ total: 0 });
 data.evaluation.mockResolvedValue({ result: null, stale: false, updating: false });
 data.roadmap.mockResolvedValue({ planner: { active: null } });
};
const complete = {
 goal: () => data.goal.mockResolvedValue({ goal: { role: 'Synthetic analyst' } }),
 skills: () => data.skills.mockResolvedValue({ total: 2 }),
 evaluation: () => data.evaluation.mockResolvedValue({ result: {}, stale: false, updating: false }),
 roadmap: () => data.roadmap.mockResolvedValue({ planner: { active: {} } }),
};
const settle = () => act(async () => {});

function Replay() {
 const { startTour } = useTour();
 return <button type="button" onClick={() => startTour('settings')}>Give me a tour</button>;
}
const app = <TourProvider><Replay/></TourProvider>;
const advance = (milliseconds = 1600) => act(() => { vi.advanceTimersByTime(milliseconds); });
const press = (name: string) => { fireEvent.click(screen.getByRole('button', { name })); advance(); };
const navigate = (path: string) => act(() => { route.path = path; route.listeners.forEach(listener => listener()); });
const rect = { top: 100, left: 40, width: 300, height: 120, right: 340, bottom: 220, x: 40, y: 100 } as DOMRect;
function addAnchor(name: string, bounds = rect) {
 const anchor = document.createElement('div');
 anchor.dataset.tour = name;
 anchor.dataset.anchorFixture = '';
 anchor.getClientRects = () => [bounds] as unknown as DOMRectList;
 anchor.getBoundingClientRect = () => bounds;
 anchor.scrollIntoView = vi.fn();
 document.body.append(anchor);
 return anchor;
}
const step = (number: number, title: string, total = 7) => {
 expect(screen.getByText(`Step ${number} of ${total}`)).toBeVisible();
 expect(screen.getByRole('heading', { name: title })).toHaveFocus();
 expect(screen.getByRole('dialog', { name: title })).toHaveAttribute('aria-modal', 'true');
};
const script = [
 ['Hi, I’m Pip.', 'Show me around', '/dashboard'],
 ['Pick a direction.', 'Next', '/career-goal'],
 ['Show me what you can do.', 'Next', '/cv'],
 ['See where you stand.', 'Next', '/career-goal'],
 ['Make a plan that fits your week.', 'Next', '/roadmap'],
 ['Pick up where you left off.', 'Next', '/dashboard'],
 ['Find me when you need me.', 'Finish tour', '/dashboard'],
] as const;

beforeEach(() => {
 vi.useFakeTimers();
 route.path = '/settings';
 Object.assign(session, { account: { id: 'synthetic' }, sessionChecking: false, sessionError: '' });
 push.mockReset();
 push.mockImplementation((path: string) => { route.path = path; route.listeners.forEach(listener => listener()); });
 Object.values(data).forEach(load => load.mockReset());
 nothingDone();
});
afterEach(() => { vi.useRealTimers(); document.querySelectorAll('[data-anchor-fixture]').forEach(element => element.remove()); });

it('walks all seven steps, visits each page and returns to settings', () => {
 render(app);
 expect(screen.queryByRole('dialog')).toBeNull();
 press('Give me a tour');
 expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
 script.forEach(([title, next, path], index) => {
  step(index + 1, title);
  expect(route.path).toBe(path);
  press(next);
 });
 expect(push.mock.calls.map(([path]) => path)).toEqual(['/dashboard', '/career-goal', '/cv', '/career-goal', '/roadmap', '/dashboard', '/settings']);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('sets --tour-steps to the filtered step count and resets card scroll on step advance', async () => {
 complete.skills();
 render(app);
 press('Give me a tour');
 await settle();
 const dialog = screen.getByRole('dialog');
 const card = dialog.querySelector<HTMLElement>('.tour-card')!;
 card.scrollTop = 120;
 press('Show me around');
 step(2, 'Pick a direction.', 6);
 expect(card.scrollTop).toBe(0);
 const progress = dialog.querySelector<HTMLElement>('.tour-progress')!;
 const segments = progress.querySelectorAll('i');
 expect(segments).toHaveLength(6);
 expect(progress.style.getPropertyValue('--tour-steps')).toBe(String(segments.length));
});

it('avoids zero-height spotlight collapse on short mobile sheets', ({ onTestFinished }) => {
 onTestFinished(() => { vi.unstubAllGlobals(); });
 vi.stubGlobal('matchMedia', (query: string) => ({
  matches: (query.includes('max-width') && window.innerWidth <= 820) || (query.includes('max-height') && window.innerHeight <= 500),
 }));
 vi.stubGlobal('innerWidth', 390);
 vi.stubGlobal('innerHeight', 640);
 const rect = new DOMRect(40, 240, 300, 40);
 const anchor = addAnchor('career-goal', rect);
 const resize = () => { fireEvent.resize(window); advance(20); };
 render(app);
 press('Give me a tour');
 const dialog = screen.getByRole('dialog');
 dialog.style.padding = '20px 24px 34px 32px';
 const card = dialog.querySelector<HTMLElement>('.tour-card')!;
 const maxHeight = () => parseFloat(card.style.getPropertyValue('--tour-sheet-max-height'));
 Object.defineProperty(card, 'offsetHeight', { get: () => Math.min(380, maxHeight() || 380, window.innerHeight * 0.7) });
 const expectSheet = (side: 'top' | 'bottom', available: number) => {
  const spot = dialog.querySelector<HTMLElement>('.tour-spot')!;
  expect(spot).toHaveStyle({ top: `${rect.top - 6}px`, height: '52px' });
  expect(card.classList.contains('is-top')).toBe(side === 'top');
  expect(maxHeight()).toBe(available);
  const separation = side === 'top'
   ? parseFloat(spot.style.top) - (20 + card.offsetHeight)
   : window.innerHeight - 34 - card.offsetHeight - (parseFloat(spot.style.top) + parseFloat(spot.style.height));
  expect(separation).toBeGreaterThanOrEqual(16);
 };
 press('Show me around');
 expectSheet('bottom', 304);
 rect.y = 235;
 resize();
 expectSheet('bottom', 309);
 rect.y = 297;
 resize();
 expectSheet('top', 255);
 rect.y = 410;
 resize();
 expectSheet('top', 368);
 rect.y = 540;
 resize();
 expectSheet('top', 498);

 vi.stubGlobal('innerHeight', 844);
 rect.y = 84;
 rect.height = 1200;
 resize();
 expect(card).not.toHaveClass('is-top');
 expect(dialog.querySelector('.tour-spot')).toHaveStyle({ top: '78px' });

 vi.stubGlobal('innerWidth', 844);
 vi.stubGlobal('innerHeight', 390);
 rect.x = 0;
 rect.y = 80;
 rect.width = 844;
 rect.height = 180;
 resize();
 const spot = dialog.querySelector<HTMLElement>('.tour-spot')!;
 expect(card).not.toHaveClass('is-top');
 expect(spot).toHaveStyle({ left: '32px', width: '788px' });
 const spotBottom = parseFloat(spot.style.top) + parseFloat(spot.style.height);
 expect(spotBottom - rect.top).toBeGreaterThanOrEqual(48);
 expect(window.innerHeight - 34 - card.offsetHeight - spotBottom).toBeGreaterThanOrEqual(16);
 expect(maxHeight()).toBeGreaterThan(0);

 anchor.dataset.tour = 'skills-profile';
 rect.y = 32;
 rect.height = 40;
 press('Next');
 expectSheet('bottom', 262);
});

it('labels the example visuals', () => {
 render(app);
 press('Give me a tour');
 script.slice(0, 3).forEach(([, next]) => press(next));
 expect(screen.getByText('Example')).toBeVisible();
 expect(screen.getByText('Level 4 of 10 · Target 7')).toBeVisible();
 press('Next');
 expect(screen.getByText('Example')).toBeVisible();
 expect(screen.getByText('Week 1 · Practise SQL joins')).toBeVisible();
});

it('goes back to the previous step and its page', () => {
 render(app);
 press('Give me a tour');
 press('Show me around');
 press('Next');
 press('Back');
 step(2, 'Pick a direction.');
 expect(push).toHaveBeenLastCalledWith('/career-goal');
});

it.each([
 ['first-run', 'Skip tour', '/dashboard'],
 ['first-run', 'Escape', '/dashboard'],
 ['settings', 'Skip tour', '/settings'],
 ['settings', 'Escape', '/settings'],
])('ends a %s tour with %s and routes to %s', (source, action, destination) => {
 route.path = '/career-goal';
 if (source === 'first-run') markTourPending('synthetic');
 render(app);
 if (source === 'settings') press('Give me a tour');
 step(1, 'Hi, I’m Pip.');
 if (action === 'Escape') fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 else press(action);
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(push.mock.calls.map(([path]) => path)).toEqual(['/dashboard', destination]);
 expect(isTourPending('synthetic')).toBe(false);
});

it('starts a pending tour for the matching account and finishes on the career goal', () => {
 route.path = '/career-goal';
 markTourPending('synthetic');
 render(app);
 script.forEach(([, next]) => press(next));
 expect(push).toHaveBeenLastCalledWith('/career-goal');
 expect(isTourPending('synthetic')).toBe(false);
});

it('leaves another account’s pending tour alone', () => {
 markTourPending('someone-else');
 render(app);
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(isTourPending('someone-else')).toBe(true);
});

it('steps aside while the session is being checked and resumes on the same step', () => {
 const view = render(app);
 press('Give me a tour');
 press('Show me around');
 session.sessionChecking = true;
 view.rerender(<TourProvider><Replay/></TourProvider>);
 expect(screen.queryByRole('dialog')).toBeNull();
 session.sessionChecking = false;
 view.rerender(<TourProvider><Replay/></TourProvider>);
 advance();
 step(2, 'Pick a direction.');
});

it.each(['first-run', 'settings'])('opens Home for the introduction of a %s tour and on Back to it', source => {
 route.path = source === 'settings' ? '/settings' : '/career-goal';
 if (source === 'first-run') markTourPending('synthetic');
 render(app);
 if (source === 'settings') press('Give me a tour');
 expect(push).toHaveBeenCalledExactlyOnceWith('/dashboard');
 step(1, 'Hi, I’m Pip.');
 press('Show me around');
 press('Back');
 expect(route.path).toBe('/dashboard');
 step(1, 'Hi, I’m Pip.');
});

it('shows a step’s card only once its page is open', () => {
 render(app);
 press('Give me a tour');
 push.mockImplementation(() => {});
 press('Show me around');
 expect(push).toHaveBeenLastCalledWith('/career-goal');
 addAnchor('career-goal');
 advance(10_000);
 const dialog = screen.getByRole('dialog');
 expect(screen.queryByRole('heading')).toBeNull();
 expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
 expect(dialog.querySelector('.tour-spot')).toBeNull();
 expect(dialog).toHaveFocus();
 navigate('/career-goal');
 advance(20);
 step(2, 'Pick a direction.');
 expect(dialog).toHaveClass('is-anchored');
});

it('returns to the step’s page if the browser moves elsewhere', () => {
 render(app);
 press('Give me a tour');
 press('Show me around');
 navigate('/settings');
 advance();
 expect(route.path).toBe('/career-goal');
 step(2, 'Pick a direction.');
});

it('waits for the target, then shows the card already highlighting it', async () => {
 render(app);
 press('Give me a tour');
 fireEvent.click(screen.getByRole('button', { name: 'Show me around' }));
 advance(100);
 expect(screen.queryByRole('heading')).toBeNull();
 const anchor = addAnchor('career-goal');
 await settle();
 advance(20);
 step(2, 'Pick a direction.');
 expect(screen.getByRole('dialog').querySelector('.tour-spot')).toHaveStyle({ top: '94px', left: '34px', width: '312px', height: '132px' });
 expect(anchor.scrollIntoView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: 'instant' }));
});

it('centres the card when no target appears and highlights one that arrives late', async () => {
 render(app);
 press('Give me a tour');
 fireEvent.click(screen.getByRole('button', { name: 'Show me around' }));
 advance(1400);
 expect(screen.queryByRole('heading')).toBeNull();
 advance(200);
 step(2, 'Pick a direction.');
 const dialog = screen.getByRole('dialog');
 expect(dialog).not.toHaveClass('is-anchored');
 addAnchor('career-goal');
 await settle();
 advance(20);
 expect(dialog).toHaveClass('is-anchored');
});

it('holds Home’s fallback target while the page is still loading', async () => {
 Object.values(complete).forEach(finish => finish());
 render(app);
 press('Give me a tour');
 await settle();
 const pending = document.createElement('p');
 pending.dataset.tourPending = '';
 pending.dataset.anchorFixture = '';
 document.body.append(pending);
 addAnchor('home-today');
 fireEvent.click(screen.getByRole('button', { name: 'Show me around' }));
 advance(100);
 expect(screen.queryByRole('heading')).toBeNull();
 const preferred = addAnchor('home-next');
 await settle();
 advance(20);
 step(2, 'Pick up where you left off.', 3);
 expect(preferred.scrollIntoView).toHaveBeenCalledOnce();
});

it('shows Evaluation without waiting when Career Goal has no goal to compare', () => {
 render(app);
 press('Give me a tour');
 press('Show me around');
 press('Next');
 addAnchor('career-goal');
 fireEvent.click(screen.getByRole('button', { name: 'Next' }));
 advance(20);
 step(4, 'See where you stand.');
 expect(screen.getByRole('dialog')).not.toHaveClass('is-anchored');
});

it.each([
 ['goal', 'Pick a direction.'],
 ['skills', 'Show me what you can do.'],
 ['evaluation', 'See where you stand.'],
 ['roadmap', 'Make a plan that fits your week.'],
] as const)('leaves out a completed %s step', async (id, title) => {
 complete[id]();
 render(app);
 press('Give me a tour');
 await settle();
 const shown = script.filter(([heading]) => heading !== title);
 shown.forEach(([heading, next], index) => {
  step(index + 1, heading, 6);
  expect(screen.getByRole('dialog').querySelectorAll('.tour-progress i')).toHaveLength(6);
  press(next);
 });
 const paths = shown.flatMap(([,, path]) => path ? [path] : []);
 expect(push.mock.calls.map(([path]) => path)).toEqual([...paths.filter((path, index) => path !== paths[index - 1]), '/settings']);
});

it('shows only the introduction, Home and Pip chats when everything is complete, in both directions', async () => {
 Object.values(complete).forEach(finish => finish());
 markTourPending('synthetic');
 render(app);
 await settle();
 step(1, 'Hi, I’m Pip.', 3);
 press('Show me around');
 step(2, 'Pick up where you left off.', 3);
 press('Next');
 press('Back');
 step(2, 'Pick up where you left off.', 3);
 press('Back');
 step(1, 'Hi, I’m Pip.', 3);
 press('Show me around');
 press('Next');
 press('Finish tour');
 expect(push.mock.calls.map(([path]) => path)).toEqual(['/dashboard', '/career-goal']);
});

it('counts a saved Evaluation that is being updated and keeps the step for an outdated one', async () => {
 data.evaluation.mockResolvedValue({ result: {}, stale: true, updating: true });
 render(app);
 press('Give me a tour');
 await settle();
 step(1, 'Hi, I’m Pip.', 6);
 press('Skip tour');
 data.evaluation.mockResolvedValue({ result: {}, stale: true, updating: false });
 press('Give me a tour');
 await settle();
 step(1, 'Hi, I’m Pip.');
 expect(data.evaluation).toHaveBeenLastCalledWith('/current', 'synthetic-token', undefined, expect.any(AbortSignal));
});

it.each([
 ['loading', () => new Promise(() => {})],
 ['failing', () => Promise.reject(new Error('Synthetic failure'))],
])('keeps every step while the checks are %s', async (_, response) => {
 Object.values(data).forEach(load => load.mockImplementation(response));
 render(app);
 press('Give me a tour');
 await settle();
 step(1, 'Hi, I’m Pip.');
 press('Show me around');
 step(2, 'Pick a direction.');
});

it('does not change the steps once the introduction is left', async () => {
 let finish: (value: unknown) => void = () => {};
 data.goal.mockReturnValue(new Promise(resolve => { finish = resolve; }));
 render(app);
 press('Give me a tour');
 press('Show me around');
 await act(async () => finish({ goal: { role: 'Synthetic analyst' } }));
 step(2, 'Pick a direction.');
 press('Back');
 await settle();
 step(1, 'Hi, I’m Pip.');
 expect(data.goal).toHaveBeenCalledOnce();
});

it('requests nothing while no tour is running', async () => {
 render(app);
 await settle();
 Object.values(data).forEach(load => expect(load).not.toHaveBeenCalled());
});
