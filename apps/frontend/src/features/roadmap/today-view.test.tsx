import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { PlannedRoadmap, Planner, Session } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, evaluation: { freshness: 'current', processing: 'idle', reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const show = (plan: PlannedRoadmap = roadmap(), overrides: Partial<Planner> = {}) => {
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), ...overrides }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 render(<RoadmapPlanner />);
};
const withMissed = (overrides: Partial<PlannedRoadmap> = {}) => { const base = roadmap(); const first = base.assignments[0]; return roadmap({ assignments: [first, { ...first, id: 'a0', key: 'a0', date: '2030-01-08', task: 'Read the request docs.' }], ...overrides }); };
const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Roadmap views' })).getByRole('button', { name });
beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); });

it('offers Today, Week, Month, Week overview, Progress, Backlog and Overview as tabs', async () => {
 show();
 const nav = await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(within(nav).getAllByRole('button').map(button => button.textContent)).toEqual(['Today', 'Week', 'Month', 'Week overview', 'Progress', 'Backlog0', 'Overview']);
 expect(within(tab('Backlog, 0 items')).getByText('0')).toBeVisible();
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
});

it('shows the backlog as its own view from the Backlog tab', async () => {
 show(withMissed());
 const backlogTab = await screen.findByRole('button', { name: 'Backlog, 1 item' });
 expect(within(backlogTab).getByText('1')).toBeVisible();
 fireEvent.click(backlogTab);
 const backlog = screen.getByRole('region', { name: 'Backlog' });
 expect(within(backlog).getByRole('heading', { name: 'Backlog · 1' })).toBeVisible();
 expect(within(backlog).getByText('Read the request docs.')).toBeVisible();
 expect(tab('Backlog, 1 item')).toHaveAttribute('aria-current', 'page');
 expect(window.location.search).toContain('view=backlog');
});

it('keeps the Today backlog to one collapsed box that opens and closes from the same button', async () => {
 show(withMissed());
 const backlog = await screen.findByRole('region', { name: 'Backlog' });
 const toggle = within(backlog).getByRole('button', { name: 'Backlog · 1 to reschedule' });
 expect(toggle).toHaveAttribute('aria-expanded', 'false');
 expect(within(backlog).getByRole('button', { name: 'Let Pip reschedule all' })).toBeEnabled();
 expect(within(backlog).queryByText('Read the request docs.')).toBeNull();
 fireEvent.click(toggle);
 expect(toggle).toHaveAttribute('aria-expanded', 'true');
 expect(within(backlog).getByText('Read the request docs.')).toBeVisible();
 fireEvent.click(toggle);
 expect(toggle).toHaveAttribute('aria-expanded', 'false');
 expect(within(backlog).queryByText('Read the request docs.')).toBeNull();
});

it('lets Pip suggest backlog times while changes are paused and says why moving waits', async () => {
 const plan = withMissed();
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), outdated: 'goal' }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway
  : path === '/planner/sessions/backlog-plan' ? { version: state.version, moves: [{ session_id: 'a0', title: 'Read the request docs.', duration_minutes: 55, date: '2030-01-10', start_time: '09:00' }] }
  : state);
 render(<RoadmapPlanner />);
 const backlog = await screen.findByRole('region', { name: 'Backlog' });
 fireEvent.click(within(backlog).getByRole('button', { name: 'Let Pip reschedule all' }));
 const proposal = await within(backlog).findByRole('region', { name: 'Pip’s suggested times for your backlog' });
 expect(within(proposal).getByText('Read the request docs.')).toBeVisible();
 expect(within(proposal).getByRole('button', { name: 'Move 1 task' })).toBeDisabled();
 expect(within(proposal).getByText('This roadmap was made for a different career goal. Regenerate it to make changes.')).toBeVisible();
 expect(api.mock.calls.some(call => call[0] === '/planner/sessions/move')).toBe(false);
});

it('says so when Pip cannot suggest backlog times', async () => {
 const plan = withMissed();
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan) }) });
 api.mockImplementation(async (path: string) => {
  if (path === '/planner/sessions/backlog-plan') throw new Error('offline');
  return path === '/planner/runway' ? state.planner.runway : state;
 });
 render(<RoadmapPlanner />);
 const backlog = await screen.findByRole('region', { name: 'Backlog' });
 fireEvent.click(within(backlog).getByRole('button', { name: 'Let Pip reschedule all' }));
 expect(await within(backlog).findByRole('alert')).toHaveTextContent('Pip couldn’t suggest times right now. Try again in a moment.');
});

it('opens milestones from the address with Progress marked as the current tab', async () => {
 window.history.replaceState({}, '', '/roadmap?view=milestones');
 show();
 expect(await screen.findByRole('region', { name: 'Your route to Backend developer' })).toBeVisible();
 expect(tab('Progress')).toHaveAttribute('aria-current', 'page');
 expect(tab('Today')).not.toHaveAttribute('aria-current');
});

const sessionOf = (fields: Partial<Session>): Session => ({ id: 's1', task_id: 't1', title: 'Write the handler.', instructions: 'Write it.', completion_criterion: 'The test passes.', date: '2030-01-09', start_time: '09:00', duration_minutes: 55, status: 'scheduled', missed: false, origin: 'generated', kind: 'study', milestone_key: 'm1', skills: [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python' }], ...fields });
const day = [
 sessionOf({ description: 'Build a small endpoint. 1. Read the routing guide. 2. Write the handler and its test.', materials: ['FastAPI tutorial https://fastapi.tiangolo.com/tutorial/', 'LeetCode 1. Two Sum', 'Suggested material: your own editor'], skill_gains: [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python', points: 0.2, level: 3, target: 6, projected_level: 3.2 }] }),
 sessionOf({ id: 's2', task_id: 't2', title: 'Read the request docs.', start_time: '09:55', duration_minutes: 30, status: 'completed', completed_at: '2030-01-09T02:30:00Z' }),
 sessionOf({ id: 's3', task_id: 't3', title: 'Note three questions.', start_time: null, duration_minutes: 20 }),
 sessionOf({ id: 's4', task_id: 't4', title: 'Refactor the router.', start_time: '14:00', duration_minutes: 60 }),
];
const showDay = (sessions: Session[] = day, after?: (state: ReturnType<typeof workspace>) => ReturnType<typeof workspace>) => {
 const plan = roadmap({ assignments: [] });
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: sessions }) });
 state.context.skill_levels = [{ name: 'Python', canonical_skill_id: 'python', level: 3, target: 6 }];
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : after && path === '/planner/tasks/status' ? after(state) : state);
 render(<RoadmapPlanner />);
};
const calls = (path: string) => api.mock.calls.filter(call => call[0] === path);
afterEach(() => vi.useRealTimers());

it('shows a task without a start time in the week’s any-time row and opens it in the task dialog', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
 const chip = screen.getByRole('button', { name: 'Note three questions., any time, 20m' });
 expect(chip).toHaveClass('rv-cal-chip');
 fireEvent.click(chip);
 expect(screen.getByRole('dialog', { name: 'Note three questions.' })).toBeVisible();
});

it('shows the day’s progress, study time and blocks beside the list, with no captions, timeline or later days', async () => {
 showDay();
 const done = await screen.findByRole('region', { name: 'Done today' });
 expect(done).toHaveTextContent('1 / 4 tasks');
 expect(within(done).getByRole('progressbar', { name: 'Tasks done today' })).toHaveAttribute('aria-valuenow', '25');
 const study = screen.getByRole('region', { name: 'Study today' });
 expect(study).toHaveTextContent('2h 15m left');
 expect(within(study).getAllByRole('listitem').map(item => item.textContent)).toEqual(['9:00 – 9:5555m', '14:00 – 15:001h', 'Any time20m', '9:55 – 10:2530m']);
 expect(document.getElementById('row-s1')).toHaveTextContent('9:00–9:55');
 expect(screen.queryByText(/A full ring means/)).not.toBeInTheDocument();
 expect(screen.queryByText(/Ticking a task adds/)).not.toBeInTheDocument();
 expect(screen.queryByRole('region', { name: 'Next 2 days' })).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: /^Details for/ })).not.toBeInTheDocument();
 expect(screen.queryByRole('region', { name: 'This week’s goal' })).not.toBeInTheDocument();
});

it('fills each day’s ring from twelve o’clock only once a task is done', async () => {
 showDay();
 const strip = await screen.findByRole('group', { name: 'Days this week' });
 const today = within(strip).getByRole('button', { name: /^Wed 9 Jan, today: 1 of 4 tasks done/ });
 const fill = today.querySelector('.rv-ring-fill')!;
 expect(fill.getAttribute('transform')).toBe('rotate(-90 32 32)');
 expect(Number(fill.getAttribute('stroke-dashoffset'))).toBeCloseTo(2 * Math.PI * 26 * 0.75, 0);
 expect(within(strip).getByRole('button', { name: /^Thu 10 Jan/ }).querySelector('.rv-ring-fill')).toBeNull();
});

it('opens the active task directly from Now and keeps the next task visible', async () => {
 vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-09T01:30:00Z'));
 showDay();
 const current = await screen.findByRole('button', { name: /Now Write the handler.*25m left/ });
 const row = document.getElementById('row-s1')!;
 expect(row).toHaveClass('now');
 expect(within(row).getByText('Now')).toBeVisible();
 fireEvent.click(current);
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
 expect(screen.getByRole('region', { name: 'Up next' })).toHaveTextContent('Refactor the router. 14:00–15:00 · 1h');
});

it('shows the next timed task when no task is active', async () => {
 vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-09T00:55:00Z'));
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: /Up next Write the handler.*9:00–9:55/ }));
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
});

it('puts Up next at the right of a tinted row and ticks only the clicked session', async () => {
 vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-09T00:55:00Z'));
 showDay();
 const row = (await screen.findByRole('button', { name: 'Write the handler.' })).closest('li')!;
 expect(row).toHaveClass('next');
 expect(row.querySelector('.rv-task-meta')).not.toHaveTextContent('Up next');
 expect(row.querySelector('.rv-next')).toHaveTextContent('Up next');
 fireEvent.click(within(row).getByRole('button', { name: 'Mark done: Write the handler.' }));
 await waitFor(() => expect(calls('/planner/tasks/status')[0][2]).toMatchObject({ task_id: 't1', session_id: 's1', status: 'completed' }));
});

it('keeps skills on their own last line', async () => {
 showDay();
 const row = (await screen.findByRole('button', { name: 'Write the handler.' })).closest('li')!;
 const skills = row.querySelector('.rv-skills')!;
 expect(skills).toBeInTheDocument();
 expect(row.querySelector('.rv-task-meta')).not.toContainElement(skills as HTMLElement);
 expect(skills.parentElement).toBe(row.querySelector('.rv-task-body')!.lastElementChild);
});

it('opens a task as a dialog with its steps, linked materials, skills and what finishing it adds', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 expect(within(dialog).getByRole('button', { name: 'Date: Wed, 9 Jan. Change date' })).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Time: 9:00–9:55. Change time' })).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Duration: 55m. Change duration' })).toBeVisible();
 expect(within(dialog).getByText('Build a small endpoint.')).toBeVisible();
 expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(expect.arrayContaining(['1Read the routing guide.', '2Write the handler and its test.']));
 expect(within(dialog).getByRole('link', { name: 'fastapi.tiangolo.com/tutorial' })).toHaveAttribute('href', 'https://fastapi.tiangolo.com/tutorial/');
 expect(within(dialog).getByRole('heading', { name: 'Resources' })).toBeVisible();
 const search = within(dialog).getByRole('link', { name: 'Find LeetCode 1. Two Sum' });
 expect(new URL(search.getAttribute('href')!).searchParams.get('q')).toBe('site:leetcode.com/problems LeetCode 1. Two Sum');
 expect(within(dialog).getByText('Suggested material: your own editor')).toBeVisible();
 const gains = within(dialog).getByRole('group', { name: 'Finishing this adds' });
 expect(gains).toHaveTextContent('Python 3 +0.2 → 3.2 / 6 role target');
 expect(within(gains).getByRole('img', { name: 'Python, level 3 of 6 role target, adds 0.2 on completion' })).toBeVisible();
 expect(within(dialog).getByRole('textbox', { name: 'Notes for Write the handler.' })).toBeVisible();
 expect(within(dialog).queryByRole('radiogroup')).not.toBeInTheDocument();
 expect(within(dialog).queryByText(/smaller tasks/)).not.toBeInTheDocument();
 fireEvent.keyDown(dialog, { key: 'Escape' });
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('marks a task done from the dialog, then saves confidence out of 10 and how it felt', async () => {
 showDay(day, state => ({ ...state, planner: { ...state.planner, active_sessions: day.map(item => item.id === 's1' ? { ...item, status: 'completed' as const } : item) } }));
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Mark done' }));
 await waitFor(() => expect(calls('/planner/tasks/status')[0][2]).toMatchObject({ task_id: 't1', status: 'completed' }));
 expect(await within(dialog).findByText('Nice work. How did it go?')).toBeVisible();
 const confidence = within(dialog).getByRole('radiogroup', { name: 'How confident are you that you could do this again on your own?' });
 expect(within(confidence).getAllByRole('radio')).toHaveLength(10);
 fireEvent.click(within(confidence).getByRole('radio', { name: '7 out of 10' }));
 const feel = within(dialog).getByRole('radiogroup', { name: 'How did it feel?' });
 expect(within(dialog).queryByRole('radiogroup', { name: 'How difficult was it?' })).not.toBeInTheDocument();
 fireEvent.click(within(feel).getByRole('radio', { name: 'Too hard' }));
 expect(within(feel).getByRole('radio', { name: 'Too hard' })).toHaveAttribute('aria-checked', 'true');
 fireEvent.keyDown(dialog, { key: 'Escape' });
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's1', changes: { confidence: 7, feel: 'too_hard' } }));
});

it('changes the date, start and length from the dialog’s top bar', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 fireEvent.click(within(dialog).getByRole('button', { name: /^Date:/ }));
 const calendar = within(dialog).getByRole('group', { name: 'Choose task date' });
 expect(within(calendar).getByRole('button', { name: 'Wed, 9 Jan 2030' })).toHaveAttribute('aria-pressed', 'true');
 fireEvent.click(within(calendar).getByRole('button', { name: 'Next month' }));
 expect(within(calendar).getByText('February 2030')).toBeVisible();
 fireEvent.click(within(calendar).getByRole('button', { name: 'Previous month' }));
 fireEvent.click(within(calendar).getByRole('button', { name: 'Thu, 10 Jan 2030' }));
 fireEvent.click(within(dialog).getByRole('button', { name: /^Time:/ }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Anytime' }));
 expect(within(dialog).getByRole('button', { name: 'Time: Anytime. Change time' })).toBeVisible();
 fireEvent.change(within(dialog).getByLabelText('Hour'), { target: { value: '18' } });
 fireEvent.change(within(dialog).getByLabelText('Minute'), { target: { value: '37' } });
 fireEvent.click(within(dialog).getByRole('button', { name: /^Duration:/ }));
 const choices = within(dialog).getByRole('radiogroup', { name: 'Duration in minutes' });
 expect(within(choices).getByRole('radio', { name: 'Custom' })).toBeChecked();
 const custom = within(dialog).getByRole('spinbutton', { name: 'Custom minutes' });
 expect(custom).toHaveValue(55);
 fireEvent.change(custom, { target: { value: 481 } });
 expect(within(dialog).getByRole('button', { name: 'Done' })).toBeDisabled();
 fireEvent.change(custom, { target: { value: 53 } });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
 expect(within(dialog).getByRole('button', { name: 'Time: 18:37–19:30. Change time' })).toBeVisible();
 expect(within(dialog).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's1', changes: { date: '2030-01-10', start_time: '18:37', duration_minutes: 53 } }));
});


it('adds tasks with named resources and optional HTTPS links', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Add a task' }));
 const dialog = within(screen.getByRole('dialog', { name: 'New task' }));
 fireEvent.change(dialog.getByLabelText('Task name'), { target: { value: 'Read the routing guide' } });
 fireEvent.click(dialog.getByRole('button', { name: '+ Add resource' }));
 fireEvent.change(dialog.getByLabelText('Resource link 1'), { target: { value: 'https://example.com/guide' } });
 expect(dialog.getByRole('button', { name: 'Add task' })).toBeDisabled();
 fireEvent.change(dialog.getByLabelText('Resource name 1'), { target: { value: 'Routing guide' } });
 fireEvent.click(dialog.getByRole('button', { name: '+ Add resource' }));
 fireEvent.change(dialog.getByLabelText('Resource name 2'), { target: { value: 'Your own editor' } });
 fireEvent.click(dialog.getByRole('button', { name: 'Add task' }));
 await waitFor(() => expect(calls('/planner/sessions/add')[0][2]).toMatchObject({
  session: { materials: [{ name: 'Routing guide', url: 'https://example.com/guide' }, { name: 'Your own editor' }] },
 }));
});

it('opens a task when its card is clicked anywhere, but not from the tick or Show more', async () => {
 showDay();
 const row = (await screen.findByRole('button', { name: 'Write the handler.' })).closest('li')!;
 fireEvent.click(row.querySelector('.rv-task-meta')!);
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
 fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 fireEvent.click(within(row).getByRole('button', { name: 'Mark done: Write the handler.' }));
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('expands and collapses the skills line from Show more without opening the task', async () => {
 const scroll = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80);
 showDay([sessionOf({ skills: [{ name: 'Python' }, { name: 'FastAPI' }] }), day[1]]);
 const row = (await screen.findByRole('button', { name: 'Write the handler.' })).closest('li')!;
 const skills = row.querySelector('.rv-skills')!;
 fireEvent.click(within(row).getByRole('button', { name: 'Show more' }));
 expect(skills).toHaveClass('open');
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 fireEvent.click(within(row).getByRole('button', { name: 'Show less' }));
 expect(skills).not.toHaveClass('open');
 scroll.mockRestore();
});

it('strikes completed slots to the bottom of the study card, bolds the next one and counts down', async () => {
 showDay();
 const study = await screen.findByRole('region', { name: 'Study today' });
 const rows = within(study).getAllByRole('listitem');
 expect(rows[0]).toHaveClass('next');
 expect(rows[1]).not.toHaveClass('next');
 expect(rows[rows.length - 1]).toHaveClass('done');
 expect(rows[rows.length - 1]).toHaveTextContent('9:55 – 10:25');
 expect(study).toHaveTextContent('2h 15m left');
});

it('saves pending changes without a Save button when the box is closed by clicking outside', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 fireEvent.click(within(dialog).getByRole('button', { name: /^Duration:/ }));
 fireEvent.click(within(dialog).getByRole('radio', { name: '45' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
 expect(within(dialog).queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
 fireEvent.mouseDown(dialog.parentElement!);
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's1', changes: { duration_minutes: 45 } }));
 await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('keeps the box open and saves nothing when the task would run past midnight', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 fireEvent.click(within(dialog).getByRole('button', { name: /^Time:/ }));
 fireEvent.change(within(dialog).getByLabelText('Hour'), { target: { value: '23' } });
 fireEvent.change(within(dialog).getByLabelText('Minute'), { target: { value: '30' } });
 expect(within(dialog).getByRole('alert')).toHaveTextContent('A task must end by midnight');
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
 expect(calls('/planner/sessions/save')).toHaveLength(0);
});

it('moves between tasks with Previous and Next, keeps full screen, and ends on a no-more-tasks screen', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 let dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 expect(within(dialog).getByRole('button', { name: 'Previous task' })).toBeDisabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Full screen' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Next task' }));
 dialog = screen.getByRole('dialog', { name: 'Read the request docs.' });
 expect(dialog).toHaveClass('tm-full');
 fireEvent.keyDown(dialog, { key: 'ArrowRight', altKey: true });
 expect(screen.getByRole('dialog', { name: 'Refactor the router.' })).toBeVisible();
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next task' }));
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next task' }));
 dialog = screen.getByRole('dialog', { name: 'No more tasks' });
 expect(dialog).toHaveClass('tm-full');
 expect(within(dialog).getByText('No more tasks after this')).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Next task' })).toBeDisabled();
 expect(within(dialog).getByRole('button', { name: '+ Add a task' })).toBeEnabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Previous task' }));
 expect(screen.getByRole('dialog', { name: 'Note three questions.' })).toBeVisible();
});

it('opens Plan next week from the end screen and shows the upgrade prompt when no week tokens are left', async () => {
 const plan = roadmap({ assignments: [] });
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: day,
  week_allowance: { week_tokens: 0, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true },
  week_planning: { action: 'plan_next', week_start: '2030-01-14', available: true, plan_day: '2030-01-13', week_done: false, unfinished_count: 0 } }) });
 api.mockImplementation(async (path: string) => path === '/planner/runway' ? state.planner.runway : state);
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Refactor the router.' }));
 for (let step = 0; step < 2; step += 1) fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next task' }));
 fireEvent.click(within(screen.getByRole('dialog', { name: 'No more tasks' })).getByRole('button', { name: 'Plan next week' }));
 expect(screen.queryByRole('dialog', { name: 'No more tasks' })).not.toBeInTheDocument();
 expect(await screen.findByRole('dialog', { name: 'Keep your plan moving' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'See Premium' })).toBeVisible();
});

it('offers Rate this task only on done tasks and saves the rating from the day list', async () => {
 showDay();
 await screen.findByRole('button', { name: 'Write the handler.' });
 const rate = screen.getAllByRole('button', { name: 'Rate this task' });
 expect(rate).toHaveLength(1);
 fireEvent.click(rate[0]);
 const confidence = screen.getByRole('radiogroup', { name: 'How confident are you that you could do this again on your own?' });
 fireEvent.click(within(confidence).getByRole('radio', { name: '7 out of 10' }));
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's2', changes: { confidence: 7 } }));
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('shows a check instead of the Rate button once a done task is rated', async () => {
 showDay(day.map(item => item.id === 's2' ? { ...item, confidence: 6 } : item));
 await screen.findByRole('button', { name: 'Write the handler.' });
 expect(screen.queryByRole('button', { name: 'Rate this task' })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Rated: Read the request docs.. Change rating' })).toBeVisible();
});

it('toggles the task box between normal and full screen', async () => {
 showDay();
 fireEvent.click(await screen.findByRole('button', { name: 'Write the handler.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write the handler.' });
 expect(dialog).not.toHaveClass('tm-full');
 fireEvent.click(within(dialog).getByRole('button', { name: 'Full screen' }));
 expect(dialog).toHaveClass('tm-full');
 fireEvent.click(within(dialog).getByRole('button', { name: 'Exit full screen' }));
 expect(dialog).not.toHaveClass('tm-full');
});

it('opens a linked task once, stays on that day after closing and lists the next day with tasks', async () => {
 window.history.replaceState({}, '', '/roadmap?view=day&date=2030-01-09&task=s4');
 showDay([...day, sessionOf({ id: 's5', task_id: 't5', title: 'Plan the next endpoint.', date: '2030-01-12' })]);
 const dialog = await screen.findByRole('dialog', { name: 'Refactor the router.' });
 expect(window.location.search).toBe('?view=day&date=2030-01-09');
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
 expect(tab('Today')).toHaveAttribute('aria-current', 'page');
 const next = within(screen.getByRole('region', { name: 'Next study day' }));
 expect(next.getByRole('button', { name: 'Sat, 12 Jan' })).toBeVisible();
 fireEvent.click(next.getByRole('button', { name: /Plan the next endpoint/ }));
 expect(screen.getByRole('dialog', { name: 'Plan the next endpoint.' })).toBeVisible();
});
