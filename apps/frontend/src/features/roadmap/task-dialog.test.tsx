import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PremiumDialog } from '@/components/ui/premium-dialog';
import { RoadmapError } from '@/lib/api/roadmap';
import { recordPipChat } from '@/components/layout/pip-chat-events';
import { RoadmapPlanner } from './roadmap-planner';
import type { Session } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/components/layout/pip-chat-events', async original => ({ ...await original<typeof import('@/components/layout/pip-chat-events')>(), recordPipChat: vi.fn() }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', async original => ({ ...await original<typeof import('@/lib/api/roadmap')>(), roadmapApi: api }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true } : { version: 0, stale: false, ready: true, result: null, operation: null, evaluation: { freshness: 'current', processing: 'idle', reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));

const sessionOf = (fields: Partial<Session>): Session => ({ id: 's1', task_id: 't1', title: 'Write the handler.', instructions: 'Write it.', completion_criterion: 'The test passes.', date: '2030-01-09', start_time: '09:00', duration_minutes: 55, status: 'scheduled', missed: false, origin: 'generated', kind: 'study', milestone_key: 'm1', skills: [{ name: 'Python', canonical_skill_id: 'python', gap_id: 'python' }], ...fields });
const rich = sessionOf({
 description: 'Start in the example FastAPI project.',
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

it('retains long formatted notes when closing the task and prevents partial saves', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const notes = within(dialog).getByRole('textbox', { name: 'Notes for Write the handler.' });
 notes.innerHTML = '<p>line</p>'.repeat(301);
 fireEvent.input(notes);
 expect(within(dialog).getByRole('button', { name: 'Mark done' })).toBeDisabled();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 expect(calls('/planner/sessions/save')).toHaveLength(0);
 expect(dialog).toBeInTheDocument();
 expect(within(dialog).getByText(/300 blocks/)).toBeVisible();
 const first = 'a'.repeat(1400);
 const second = 'b'.repeat(599) + '🎓' + 'c'.repeat(300);
 notes.innerHTML = '<p><b>' + first + '</b><strong>' + second + '</strong></p>';
 fireEvent.input(notes);
 fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
 await waitFor(() => expect(dialog).not.toBeInTheDocument());
 expect(calls('/planner/sessions/save')).toHaveLength(1);
 expect(calls('/planner/sessions/save')[0][2].changes.notes.blocks).toEqual([
  { type: 'paragraph', runs: [{ text: first + 'b'.repeat(599) + '🎓', bold: true }, { text: 'c'.repeat(300), bold: true }] },
 ]);
});

it('keeps an oversized note in the new task dialog until it is corrected', async () => {
 showDay([rich, after]);
 fireEvent.click(await screen.findByRole('button', { name: 'Add a task' }));
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 const notes = within(dialog).getByRole('textbox', { name: 'Notes for the new task' });
 const add = within(dialog).getByRole('button', { name: 'Add task' });
 notes.textContent = 'n'.repeat(20001);
 fireEvent.input(notes);
 expect(within(dialog).getByText(/20,000 characters/)).toBeVisible();
 expect(add).toBeDisabled();
 fireEvent.click(add);
 expect(calls('/planner/sessions/add')).toHaveLength(0);
 notes.textContent = 'n'.repeat(2500);
 fireEvent.input(notes);
 fireEvent.click(add);
 await waitFor(() => expect(calls('/planner/sessions/add')).toHaveLength(1));
 expect(calls('/planner/sessions/add')[0][2].session.notes.blocks).toEqual([
  { type: 'paragraph', runs: [{ text: 'n'.repeat(2000) }, { text: 'n'.repeat(500) }] },
 ]);
});

it('shows the skills, step order, resources and completion criteria for a task', async () => {
 showDay([rich, after]);
 const dialog = await openTask();
 const chips = within(within(dialog).getByRole('list', { name: 'Skills it works on' })).getAllByRole('listitem').map(item => item.textContent);
 expect(chips).toEqual(['Practice', 'Python', 'Repeat']);
 expect(within(dialog).getByText('Repeat')).toHaveAttribute('title', 'Too hard last time');
 expect(within(dialog).getByRole('heading', { name: 'Outcome' }).parentElement).toHaveTextContent('A tested endpoint you can reuse.');
 expect(within(dialog).getByText('Start in the example FastAPI project.')).toBeVisible();
 const steps = within(within(dialog).getByRole('heading', { name: 'Steps to follow' }).parentElement!).getAllByRole('listitem').map(item => item.textContent);
 expect(steps).toEqual(['1Read the routing guide.10 min', '2Write the handler.']);
 const resources = within(dialog).getByRole('heading', { name: 'Resources' }).parentElement!;
 expect(within(resources).getByRole('link', { name: 'fastapi.tiangolo.com/tutorial' })).toBeVisible();
 expect(within(dialog).getByRole('heading', { name: 'Done when' }).parentElement).toHaveTextContent('The test passes.');
});

it('hides the type, outcome and prerequisites when the task has none', async () => {
 showDay([sessionOf({}), after]);
 const dialog = await openTask();
 for (const name of ['Outcome', 'Before you start']) expect(within(dialog).queryByRole('heading', { name })).not.toBeInTheDocument();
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

const QUESTIONS = ['What does a route decorator do?', 'Why does FastAPI return 422?', 'How would you test the handler?'];
const GRADE = { task_id: 't1', score: 6, understanding: 'partial', summary: 'You know the routing; revisit validation.', reviews: [
 { question: QUESTIONS[0], answer: 'Answer 1', verdict: 'correct', score: 9, right: 'Named the route registration.', missing: null, explanation: 'It registers the function for a path and method.' },
 { question: QUESTIONS[1], answer: 'Answer 2', verdict: 'partial', score: 6, right: 'Mentioned validation.', missing: 'Left out the request body schema.', explanation: 'A body that fails the schema returns 422.' },
 { question: QUESTIONS[2], answer: 'Answer 3', verdict: 'incorrect', score: 2, right: null, missing: 'No test client was named.', explanation: 'Use TestClient to call the route.' },
] };
const quiz = (sessions: Session[], replies: Record<string, unknown[]>) => {
 showDay(sessions);
 const fallback = api.getMockImplementation()!;
 api.mockImplementation(async (path: string, ...rest: unknown[]) => {
  const queue = replies[path];
  if (!queue) return fallback(path, ...rest);
  const reply = queue.shift();
  if (reply instanceof Error) throw reply;
  return reply;
 });
};
const answerWith = (panel: HTMLElement, value: string) => {
 const box = within(panel).getByRole('textbox');
 fireEvent.change(box, { target: { value } });
 fireEvent.click(within(panel).getByRole('button', { name: 'Send message' }));
};

it('replaces the check questions with a button that opens Pip in quiz mode for the task', async () => {
 quiz([rich, after], { '/planner/tasks/check/questions': [{
  task_id: 't1', questions: QUESTIONS, allowance: { monthly_limit: 3, used: 1, resets_at: '2030-01-31T16:00:00Z' },
 }] });
 const dialog = await openTask();
 expect(within(dialog).queryByRole('textbox', { name: 'Your answer to question 1' })).not.toBeInTheDocument();
 expect(within(dialog).queryByText('What does a route decorator do?')).not.toBeInTheDocument();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Check yourself' }));
 const panel = within(dialog).getByRole('region', { name: 'Check yourself with Pip' });
 expect(within(panel).getByText('Write the handler.', { selector: '.adviser-intro-note' })).toBeVisible();
 expect(await within(panel).findByText(QUESTIONS[0])).toBeVisible();
 expect(within(panel).getByText('2 of 3 free quizzes left this month')).toBeVisible();
 expect(calls('/planner/tasks/check/questions')[0][2]).toEqual({ task_id: 't1', avoid: [] });
 expect(within(panel).queryByText(QUESTIONS[1])).not.toBeInTheDocument();
 expect(within(panel).getByRole('textbox', { name: 'Your answer to question 1' })).toBeVisible();
 fireEvent.click(within(panel).getByRole('button', { name: 'Close check yourself' }));
 expect(within(dialog).queryByRole('region', { name: 'Check yourself with Pip' })).not.toBeInTheDocument();
 expect(screen.getByRole('dialog', { name: 'Write the handler.' })).toBeVisible();
 expect(calls('/planner/sessions/save')).toHaveLength(0);
});

it('asks three questions one at a time, then shows Pip’s review and grade', async () => {
 quiz([rich, after], { '/planner/tasks/check/questions': [{ task_id: 't1', questions: QUESTIONS, allowance: null }, { task_id: 't1', questions: ['A?', 'B?', 'C?'], allowance: null }], '/planner/tasks/check/grade': [GRADE] });
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Check yourself' }));
 const panel = within(dialog).getByRole('region', { name: 'Check yourself with Pip' });
 await within(panel).findByText(QUESTIONS[0]);
 answerWith(panel, 'Answer 1');
 expect(within(panel).getByText(QUESTIONS[1])).toBeVisible();
 expect(within(panel).queryByText(QUESTIONS[2])).not.toBeInTheDocument();
 expect(calls('/planner/tasks/check/grade')).toHaveLength(0);
 answerWith(panel, 'Answer 2');
 answerWith(panel, 'Answer 3');
 expect(await within(panel).findByLabelText('Your understanding: Partial, 6 out of 10')).toHaveTextContent('6/10');
 expect(calls('/planner/tasks/check/grade')[0][2]).toEqual({ task_id: 't1', answers: QUESTIONS.map((question, index) => ({ question, answer: `Answer ${index + 1}` })) });
 expect(within(panel).queryByRole('textbox')).not.toBeInTheDocument();
 expect(within(panel).getByText(GRADE.summary)).toBeVisible();
 const reviews = within(panel).getAllByRole('listitem');
 expect(reviews.map(item => within(item).getByText(/^(Correct|Partly right|Not quite)$/).textContent)).toEqual(['Correct', 'Partly right', 'Not quite']);
 expect(reviews[1]).toHaveTextContent('What was missing: Left out the request body schema.');
 expect(reviews[2]).not.toHaveTextContent('What you got right');
 expect(reviews[2]).toHaveTextContent('In short: Use TestClient to call the route.');
 expect(within(reviews[1]).getByRole('heading', { name: 'Partly right Question 2' })).toBeVisible();
 const saved = vi.mocked(recordPipChat).mock.lastCall![1].messages!.at(-1)!;
 expect(saved.role).toBe('pip');
 expect(saved.content).toMatch(/^### 6\/10 · Partial\n\n/);
 expect(saved.content).toContain('#### Question 2 · Partly right\n\n*');
 expect(saved.content).toContain('**What was missing:** Left out the request body schema.');
 fireEvent.click(within(panel).getByRole('button', { name: 'Try new questions' }));
 expect(await within(panel).findByText('A?')).toBeVisible();
 expect(calls('/planner/tasks/check/questions')[1][2]).toEqual({ task_id: 't1', avoid: QUESTIONS });
});

it('lets the user retry when Pip cannot write or review the quiz', async () => {
 quiz([rich, after], { '/planner/tasks/check/questions': [Object.assign(new Error('bad'), { code: 'model_output' }), { task_id: 't1', questions: QUESTIONS, allowance: null }], '/planner/tasks/check/grade': [new Error('unavailable'), GRADE] });
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Check yourself' }));
 const panel = within(dialog).getByRole('region', { name: 'Check yourself with Pip' });
 expect(await within(panel).findByRole('alert')).toHaveTextContent('Pip couldn’t finish this step. Try again.');
 fireEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
 await within(panel).findByText(QUESTIONS[0]);
 for (const value of ['Answer 1', 'Answer 2', 'Answer 3']) answerWith(panel, value);
 expect(await within(panel).findByRole('alert')).toHaveTextContent('unavailable');
 fireEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
 expect(await within(panel).findByText('6/10')).toBeVisible();
 expect(calls('/planner/tasks/check/grade')).toHaveLength(2);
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
 fireEvent.click(within(dialog).getByRole('button', { name: 'Copy task to clipboard' }));
 expect(await within(dialog).findByText('Copied')).toBeVisible();
 const text = writeText.mock.calls[0][0];
 expect(text).toContain('# Write the handler.');
 expect(text).toContain('Type: Practice');
 expect(text).toContain('Skills: Python');
 expect(text).toContain('## Outcome\nA tested endpoint you can reuse.');
 expect(text).toContain('- [x] Read the request docs.\n- [ ] Install Python');
 expect(text).toContain('Start in the example FastAPI project.\n\n1. Read the routing guide. (10 min)\n2. Write the handler.');
 expect(text).toContain('- FastAPI tutorial https://fastapi.tiangolo.com/tutorial/');
 expect(text).toContain('## Done when\nThe test passes.');
 expect(text).toContain('## Check yourself\n1. What does a route decorator do?\n2. Why return 422?');
});

it('says so when the clipboard cannot be written', async () => {
 setClipboard(async () => { throw new Error('denied'); });
 showDay([rich, after]);
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Copy task to clipboard' }));
 expect(await within(dialog).findByText('Couldn’t copy. Try again.')).toBeVisible();
});

it('saves how a finished task felt', async () => {
 showDay([{ ...rich, status: 'completed', feel: 'right' }, after]);
 const dialog = await openTask();
 expect(within(dialog).queryByRole('heading', { name: 'Can’t do this one?' })).not.toBeInTheDocument();
 const feel = within(dialog).getByRole('radiogroup', { name: 'How did it feel?' });
 expect(within(feel).getAllByRole('radio').map(radio => radio.textContent)).toEqual(['Too easy', 'Right', 'Too hard']);
 expect(within(feel).getByRole('radio', { name: 'Right' })).toHaveAttribute('aria-checked', 'true');
 fireEvent.click(within(feel).getByRole('radio', { name: 'Too easy' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
 await waitFor(() => expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ session_id: 's1', changes: { feel: 'too_easy' } }));
});

it('opens the Premium dialog from the exhausted quiz allowance message', async () => {
 quiz([rich, after], { '/planner/tasks/check/questions': [new RoadmapError('Allowance exhausted', 429, 'quiz_monthly_allowance')] });
 render(<PremiumDialog />);
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Check yourself' }));
 const panel = within(dialog).getByRole('region', { name: 'Check yourself with Pip' });
 expect(await within(panel).findByRole('alert')).toHaveTextContent('You’ve used your 3 free quizzes.');
 expect(within(panel).queryByRole('button', { name: 'Try again' })).toBeNull();
 fireEvent.click(within(panel).getByRole('button', { name: 'See Premium' }));
 expect(screen.getByRole('dialog', { name: 'Plan your career without the waiting.' })).toHaveTextContent('Unlimited Check yourself quizzes');
});

it('starts a Pip chat about the task from the suggested questions', async () => {
 quiz([rich, after], { '/planner/tasks/ask': [{ task_id: 't1', reply: 'Open the router file first.' }, new Error('unavailable'), { task_id: 't1', reply: 'You add one route.' }] });
 const dialog = await openTask();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Ask Pip' }));
 const panel = within(dialog).getByRole('region', { name: 'Ask Pip about this task' });
 fireEvent.click(within(panel).getByRole('button', { name: 'Where should I start?' }));
 expect(await within(panel).findByText('Open the router file first.')).toBeVisible();
 expect(calls('/planner/tasks/ask')[0][2]).toEqual({ task_id: 't1', messages: [{ role: 'user', content: 'Where should I start?' }] });
 expect(within(panel).queryByRole('button', { name: 'Where should I start?' })).not.toBeInTheDocument();
 fireEvent.click(within(panel).getByRole('button', { name: 'What does this task do?' }));
 expect(await within(panel).findByRole('alert')).toHaveTextContent('unavailable');
 fireEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
 expect(await within(panel).findByText('You add one route.')).toBeVisible();
 expect(calls('/planner/tasks/ask')[2][2]).toEqual(calls('/planner/tasks/ask')[1][2]);
 fireEvent.click(within(dialog).getByRole('button', { name: 'Check yourself' }));
 expect(within(dialog).queryByRole('region', { name: 'Ask Pip about this task' })).not.toBeInTheDocument();
});
