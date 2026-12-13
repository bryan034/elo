import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TourProvider, useTour } from './tour-provider';
import { isTourPending, markTourPending } from './tour-storage';

const push = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ path: '/settings' }));
const session = vi.hoisted(() => ({ account: { id: 'synthetic' }, token: 'synthetic-token', sessionChecking: false, sessionError: '' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => route.path }));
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
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const step = (number: number, title: string, total = 7) => {
 expect(screen.getByText(`Step ${number} of ${total}`)).toBeVisible();
 expect(screen.getByRole('heading', { name: title })).toHaveFocus();
 expect(screen.getByRole('dialog', { name: title })).toHaveAttribute('aria-modal', 'true');
};
const script = [
 ['Hi, I’m Pip.', 'Show me around', null],
 ['Pick a direction.', 'Next', '/career-goal'],
 ['Show me what you can do.', 'Next', '/cv'],
 ['See where you stand.', 'Next', '/career-goal'],
 ['Make a plan that fits your week.', 'Next', '/roadmap'],
 ['Pick up where you left off.', 'Next', '/dashboard'],
 ['Find me when you need me.', 'Finish tour', null],
] as const;

beforeEach(() => {
 route.path = '/settings';
 Object.assign(session, { account: { id: 'synthetic' }, sessionChecking: false, sessionError: '' });
 push.mockReset();
 push.mockImplementation((path: string) => { route.path = path; });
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
  if (path) expect(push).toHaveBeenLastCalledWith(path);
  press(next);
 });
 expect(push.mock.calls.map(([path]) => path)).toEqual(['/career-goal', '/cv', '/career-goal', '/roadmap', '/dashboard', '/settings']);
 expect(screen.queryByRole('dialog')).toBeNull();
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
 expect(push).toHaveBeenCalledExactlyOnceWith(destination);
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
 step(2, 'Pick a direction.');
});

it('highlights an anchor that appears after navigation and stays centred without one', () => {
 vi.useFakeTimers();
 const rect = { top: 100, left: 40, width: 300, height: 120, right: 340, bottom: 220, x: 40, y: 100 } as DOMRect;
 render(app);
 press('Give me a tour');
 press('Show me around');
 const dialog = screen.getByRole('dialog');
 expect(dialog).not.toHaveClass('is-anchored');
 const anchor = document.createElement('div');
 anchor.dataset.tour = 'career-goal';
 anchor.dataset.anchorFixture = '';
 anchor.getClientRects = () => [rect] as unknown as DOMRectList;
 anchor.getBoundingClientRect = () => rect;
 const scrollIntoView = vi.fn();
 anchor.scrollIntoView = scrollIntoView;
 document.body.append(anchor);
 act(() => { vi.advanceTimersByTime(200); });
 expect(dialog).toHaveClass('is-anchored');
 expect(dialog.querySelector('.tour-spot')).toHaveStyle({ top: '94px', left: '34px', width: '312px', height: '132px' });
 expect(scrollIntoView).toHaveBeenCalledOnce();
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
