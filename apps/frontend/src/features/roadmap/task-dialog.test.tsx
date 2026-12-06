import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { Session } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, evaluation: { freshness: 'current', processing: 'idle', reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const sessionOf = (fields: Partial<Session>): Session => ({ id: 's1', task_id: 't1', title: 'Write the handler.', instructions: 'Write it.', completion_criterion: 'The test passes.', date: '2030-01-09', start_time: '09:00', duration_minutes: 55, status: 'scheduled', missed: false, origin: 'generated', kind: 'study', milestone_key: 'm1', skills: [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python' }], ...fields });
const rich = sessionOf({
 category: 'practice', outcome: 'A tested endpoint you can reuse.', repeat_of: { task_id: 't0', title: 'Earlier endpoint', reason: 'Too hard last time' },
 steps: [{ text: 'Read the routing guide.', minutes: 10 }, { text: 'Write the handler.', minutes: null }],
 materials: ['FastAPI tutorial https://fastapi.tiangolo.com/tutorial/'], check_questions: ['What does a route decorator do?', 'Why return 422?'],
 prerequisites: [{ task_id: 't2', title: 'Read the request docs.', done: true, session_id: 's2' }, { task_id: 't9', title: 'Install Python', done: false, session_id: null }],
});
const after = sessionOf({ id: 's2', task_id: 't2', title: 'Read the request docs.', start_time: '09:55', duration_minutes: 30, status: 'completed', completed_at: '2030-01-09T02:30:00Z' });

const showDay = (sessions: Session[], failing?: string) => {
 const plan = roadmap({ assignments: [] });
 const state = workspace({ planner: planner({ active: plan, active_review: review(plan), active_sessions: sessions }) });
 api.mockImplementation(async (path: string) => {
  if (path === failing) throw new Error('unavailable');
  return path === '/planner/runway' ? state.planner.runway : state;
 });
 render(<RoadmapPlanner />);
};
const calls = (path: string) => api.mock.calls.filter(call => call[0] === path);
const openTask = async (name = 'Write the handler.') => {
 fireEvent.click(await screen.findByRole('button', { name }));
 return screen.getByRole('dialog', { name });
};
const setClipboard = (writeText: (text: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

beforeEach(() => { api.mockReset(); window.localStorage.clear(); window.history.replaceState({}, '', '/roadmap'); });
afterEach(() => vi.useRealTimers());

it('shows the type and skills as chips with no origin caption under the title', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const chips = within(within(dialog).getByRole('list', { name: 'Skills it works on' })).getAllByRole('listitem').map(item => item.textContent);
 expect(chips).toEqual(['Practice', 'Python', 'Repeat']);
 expect(within(dialog).getByText('Repeat')).toHaveAttribute('title', 'Too hard last time');
 expect(dialog.querySelector('.tm-from')).toBeNull();
 expect(within(dialog).getByRole('heading', { name: 'Outcome' }).parentElement).toHaveTextContent('A tested endpoint you can reuse.');
 expect(within(dialog).queryByText('NEW')).not.toBeInTheDocument();
 expect(within(dialog).queryByRole('heading', { name: 'Proof' })).not.toBeInTheDocument();
});

it('hides the type, outcome, prerequisites and check questions when the task has none', async () => {
 showDay([sessionOf({}), after]);
 const dialog = await openTask();
 for (const name of ['Outcome', 'Before you start', 'Check yourself']) expect(within(dialog).queryByRole('heading', { name })).not.toBeInTheDocument();
 expect(within(dialog).queryByText('Practice')).not.toBeInTheDocument();
});

it('lists prerequisites as read-only checkboxes and opens a finished one in the same dialog', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const done = within(dialog).getByRole('checkbox', { name: 'Read the request docs.: done' });
 expect(done).toBeChecked();
 expect(within(dialog).getByRole('checkbox', { name: 'Install Python: not done' })).not.toBeChecked();
 expect(within(dialog).queryByRole('button', { name: 'Install Python' })).not.toBeInTheDocument();
 expect(within(dialog).getByText('Install Python')).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Read the request docs.' }));
 expect(screen.getByRole('dialog', { name: 'Read the request docs.' })).toBeVisible();
 expect(screen.queryByRole('dialog', { name: 'Write the handler.' })).not.toBeInTheDocument();
});

it('shows each step with its minutes and keeps resources in their own section', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const steps = within(within(dialog).getByRole('heading', { name: 'Steps to follow' }).parentElement!).getAllByRole('listitem').map(item => item.textContent);
 expect(steps).toEqual(['1Read the routing guide.10 min', '2Write the handler.']);
 const resources = within(dialog).getByRole('heading', { name: 'Resources' }).parentElement!;
 expect(within(resources).getByRole('link', { name: 'fastapi.tiangolo.com/tutorial' })).toBeVisible();
 expect(within(dialog).getByRole('heading', { name: 'Done when' }).parentElement).toHaveTextContent('The test passes.');
});

it('keeps check-yourself answers local', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const answer = within(dialog).getByRole('textbox', { name: 'Your answer to question 1' });
 expect(answer).toHaveAttribute('placeholder', 'Answer from memory');
 fireEvent.change(answer, { target: { value: 'It registers the route.' } });
 expect(answer).toHaveValue('It registers the route.');
 expect(within(dialog).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
 expect(calls('/planner/sessions/save')).toHaveLength(0);
});

it('asks Pip to replan only once a reason or note is given, then closes', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const ask = within(dialog).getByRole('button', { name: 'Ask Pip to replan' });
 expect(within(dialog).getByText('Tell Pip why and it will replan.')).toBeVisible();
 expect(ask).toBeDisabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'No time' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Too long' }));
 expect(ask).toBeEnabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'No time' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Too long' }));
 expect(ask).toBeDisabled();
 fireEvent.change(within(dialog).getByLabelText(/Add your own reason/), { target: { value: '  Travelling this week.  ' } });
 expect(ask).toBeEnabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Missing a prerequisite' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Too hard' }));
 fireEvent.click(ask);
 await waitFor(() => expect(calls('/planner/tasks/replan')[0][2]).toMatchObject({ task_id: 't1', session_id: 's1', reasons: ['too_hard', 'missing_prerequisite'], note: 'Travelling this week.' }));
 await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('sends a null note when only reasons are chosen and shows an error when replanning fails', async () => {
 showDay([rich, after], '/planner/tasks/replan');
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Other' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Ask Pip to replan' }));
 await waitFor(() => expect(calls('/planner/tasks/replan')[0][2]).toMatchObject({ reasons: ['other'], note: null }));
 expect(await within(dialog).findByRole('alert')).toHaveTextContent('Pip couldn’t replan this task');
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
});

it('hides the replan section once the task is done', async () => {
 showDay([{ ...rich, status: 'completed' }, after]);
 const dialog = await openTask();
 expect(within(dialog).queryByRole('heading', { name: 'Can’t do this one?' })).not.toBeInTheDocument();
});

it('counts down from the recommended time, turns amber at 10 minutes, red at 5 and goes negative', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
 vi.setSystemTime(new Date('2030-01-09T01:00:00Z'));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Start timer' }));
 const timer = () => within(dialog).getByText(/^-?(\d+:)?\d\d:\d\d$/).closest('.tm-timer')!;
 expect(timer()).toHaveTextContent('55:00');
 expect(timer()).toHaveClass('ok');
 act(() => { vi.advanceTimersByTime(44 * 60000 + 59000); });
 expect(timer()).toHaveTextContent('10:01');
 expect(timer()).toHaveClass('ok');
 act(() => { vi.advanceTimersByTime(1000); });
 expect(timer()).toHaveTextContent('10:00');
 expect(timer()).toHaveClass('warn');
 act(() => { vi.advanceTimersByTime(5 * 60000); });
 expect(timer()).toHaveTextContent('05:00');
 expect(timer()).toHaveClass('late');
 act(() => { vi.advanceTimersByTime(7 * 60000 + 15000); });
 expect(timer()).toHaveTextContent('-02:15');
 expect(timer()).toHaveClass('late');
});

it('shows hours over an hour, pauses on click, resets, and survives closing the dialog', async () => {
 showDay([sessionOf({ duration_minutes: 90 }), after]);
 const dialog = await openTask();
 vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
 vi.setSystemTime(new Date('2030-01-09T01:00:00Z'));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Start timer' }));
 expect(within(dialog).getByText('1:30:00')).toBeVisible();
 act(() => { vi.advanceTimersByTime(30000); });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Pause timer' }));
 act(() => { vi.advanceTimersByTime(60000); });
 expect(within(dialog).getByText('1:29:30')).toBeVisible();
 fireEvent.keyDown(dialog, { key: 'Escape' });
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Write the handler.' }));
 const reopened = screen.getByRole('dialog', { name: 'Write the handler.' });
 expect(within(reopened).getByText('1:29:30')).toBeVisible();
 fireEvent.click(within(reopened).getByRole('button', { name: 'Resume timer' }));
 act(() => { vi.advanceTimersByTime(30000); });
 expect(within(reopened).getByText('1:29:00')).toBeVisible();
 fireEvent.click(within(reopened).getByRole('button', { name: 'Reset timer' }));
 expect(within(reopened).getByRole('button', { name: 'Start timer' })).toBeVisible();
 expect(window.localStorage.getItem('elo.roadmap.timer.s1')).toBeNull();
});

it('still runs the timer when browser storage is unavailable', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Start timer' }));
 expect(within(dialog).getByText('55:00')).toBeVisible();
 blocked.mockRestore();
});

it('copies the whole task as Markdown for the user’s own assistant', async () => {
 const writeText = vi.fn(async (_text: string) => undefined);
 setClipboard(writeText);
 showDay([rich, after]);
 const dialog = await openTask();
 expect(within(dialog).getByText('Paste this into your own AI assistant so it can guide you through the task step by step.')).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Copy task' }));
 expect(await within(dialog).findByText('Copied')).toBeVisible();
 const text = writeText.mock.calls[0][0];
 expect(text).toContain('# Write the handler.');
 expect(text).toContain('Type: Practice');
 expect(text).toContain('Skills: Python');
 expect(text).toContain('## Outcome\nA tested endpoint you can reuse.');
 expect(text).toContain('- [x] Read the request docs.\n- [ ] Install Python');
 expect(text).toContain('1. Read the routing guide. (10 min)\n2. Write the handler.');
 expect(text).toContain('- FastAPI tutorial https://fastapi.tiangolo.com/tutorial/');
 expect(text).toContain('## Done when\nThe test passes.');
 expect(text).toContain('## Check yourself\n1. What does a route decorator do?\n2. Why return 422?');
});

it('says so when the clipboard cannot be written', async () => {
 setClipboard(async () => { throw new Error('denied'); });
 showDay([rich, after]);
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Copy task' }));
 expect(await within(dialog).findByText('Couldn’t copy. Try again.')).toBeVisible();
});

it('saves how a finished task felt', async () => {
 showDay([{ ...rich, status: 'completed', feel: 'right' }, after]);
 const dialog = await openTask();
 const feel = within(dialog).getByRole('radiogroup', { name: 'How did it feel?' });
 expect(within(feel).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Too easy', 'Right', 'Too hard']);
 expect(within(feel).getByRole('radio', { name: 'Right' })).toHaveAttribute('aria-checked', 'true');
 fireEvent.click(within(feel).getByRole('radio', { name: 'Too easy' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's1', changes: { feel: 'too_easy' } }));
});
