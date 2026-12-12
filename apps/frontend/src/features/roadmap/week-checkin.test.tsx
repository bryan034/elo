import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PREMIUM_REQUIRED_EVENT } from '@/lib/api/premium';
import { WeeklyPlanning } from './weekly-planning';
import type { WeekPlanning } from './types';
import { planner } from '../../../tests/fixtures/roadmap-workspace';

const unfinished = [{ task_id: 'a', title: 'Write the tests', minutes: 45 }, { task_id: 'b', title: 'Ship the endpoint', minutes: 75 }];
const onPremium = vi.fn();
afterEach(() => { window.removeEventListener(PREMIUM_REQUIRED_EVENT, onPremium); onPremium.mockReset(); });

function setup(over: Partial<WeekPlanning> = {}, { premium = true, accepted = true } = {}) {
 const change = vi.fn(async () => accepted);
 const week_planning: WeekPlanning = { action: 'plan_next', week_start: '2030-01-14', available: true, plan_day: '2030-01-13', week_done: false, unfinished_count: 2, unfinished, focus: 'Testing error cases', ...over };
 render(<WeeklyPlanning buyWeek={vi.fn()} planner={planner({ week_planning })} premium={premium} frozen={false} change={change} />);
 return change;
}
const click = (name: string, role: 'button' | 'radio' | 'checkbox' = 'button') => fireEvent.click(screen.getByRole(role, { name }));
const open = () => click('Plan next week');
const next = (times = 1) => { for (let i = 0; i < times; i++) click('Next'); };
const heading = () => screen.getByRole('heading', { level: 2 });

it('asks four questions in order and moves focus to each heading', () => {
 const change = setup(); open();
 const titles = ['How was the workload this week?', 'How hard were the tasks?', 'Is next week different for you?', 'Unfinished work'];
 titles.forEach((title, index) => {
  expect(screen.getByText(`Question ${index + 1} of 4`)).toHaveAttribute('aria-live', 'polite');
  expect(heading()).toHaveTextContent(title);
  expect(heading()).toHaveFocus();
  if (index < 3) next();
 });
 expect(screen.queryByRole('button', { name: 'Skip question' })).toBeNull();
 click('Back');
 expect(heading()).toHaveTextContent(titles[2]);
 expect(change).not.toHaveBeenCalled();
});

it.each([['Light', 'too_light'], ['Just right', 'about_right'], ['Heavy', 'too_much']])('sends the %s workload as %s', (label, workload) => {
 const change = setup(); open(); click(label, 'radio'); next(3); click('Plan next week');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: expect.objectContaining({ workload }) });
});

it('submits every answer', async () => {
 const change = setup(); open();
 click('Heavy', 'radio'); next();
 click('Too hard', 'radio'); click('Low', 'radio'); next();
 click('Busier', 'radio'); click('Thu', 'checkbox'); click('Tue', 'checkbox'); next();
 expect(screen.getByText('Testing error cases')).toBeVisible();
 expect(screen.getByText('45m')).toBeVisible();
 expect(screen.getByText('1h 15m')).toBeVisible();
 click('Ship the endpoint 1h 15m', 'checkbox');
 fireEvent.change(screen.getByLabelText('Anything you want more of next week?'), { target: { value: 'More examples' } });
 click('Plan next week');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: { workload: 'too_much', difficulty: 'too_hard', confidence: 'low', time_available: 'busier', adjust_days: [1, 3], skip_task_ids: ['b'], note: 'More examples' } });
 await waitFor(() => expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull());
});

it('asks which days only when the week differs and forgets days chosen for another answer', () => {
 const change = setup(); open(); next(2);
 expect(screen.queryByRole('checkbox', { name: 'Mon' })).toBeNull();
 click('Busier', 'radio');
 expect(screen.getByRole('group', { name: 'Which days would you like to spend less time on?' })).toBeVisible();
 click('Mon', 'checkbox'); click('More free', 'radio');
 expect(screen.getByRole('group', { name: 'Which days would you like to spend more time on?' })).toBeVisible();
 expect(screen.getByRole('checkbox', { name: 'Mon' })).not.toBeChecked();
 click('Sun', 'checkbox'); next(); click('Plan next week');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: expect.objectContaining({ time_available: 'freer', adjust_days: [6] }) });
});

it('selects and clears every unfinished task', () => {
 const change = setup(); open(); next(3);
 click('Select all');
 expect(screen.getAllByRole('checkbox').every(box => (box as HTMLInputElement).checked)).toBe(true);
 click('Clear');
 expect(screen.getAllByRole('checkbox').some(box => (box as HTMLInputElement).checked)).toBe(false);
 click('Select all'); click('Plan next week');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: expect.objectContaining({ skip_task_ids: ['a', 'b'] }) });
});

it('says when nothing is unfinished and hides a missing focus', () => {
 setup({ unfinished: [], focus: null }); open(); next(3);
 expect(screen.getByText("There's nothing unfinished to carry over.")).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
 expect(screen.queryByText(/Pip will focus on/)).toBeNull();
});

it('sends empty answers for skipped questions, including ones answered before skipping', () => {
 const change = setup(); open();
 click('Heavy', 'radio'); click('Skip question');
 click('Skip question'); click('Skip question'); click('Plan next week');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: { workload: null, difficulty: null, confidence: null, time_available: null, adjust_days: [], skip_task_ids: [], note: '' } });
});

it.each([
 ['Close', () => click('Close')],
 ['Escape', () => fireEvent.keyDown(heading(), { key: 'Escape' })],
])('returns to the card on %s without generating', (_, leave) => {
 const change = setup(); open(); click('Heavy', 'radio'); leave();
 expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull();
 expect(screen.getByRole('button', { name: 'Plan next week' })).toHaveFocus();
 expect(change).not.toHaveBeenCalled();
});

it('ignores the second click of a double-click on the final button', () => {
 const change = setup(); open(); next(3);
 fireEvent.click(screen.getByRole('button', { name: 'Plan next week' }), { detail: 2 });
 expect(change).not.toHaveBeenCalled();
});

it('keeps the answers when the request is not accepted', async () => {
 const change = setup({}, { accepted: false }); open(); next(3);
 fireEvent.change(screen.getByLabelText('Anything you want more of next week?'), { target: { value: 'Keep me' } });
 click('Plan next week');
 await waitFor(() => expect(change).toHaveBeenCalled());
 expect(screen.getByLabelText('Anything you want more of next week?')).toHaveValue('Keep me');
});

it('words the questions for planning the current week', () => {
 setup({ action: 'plan_this' }); click('Plan this week');
 expect(heading()).toHaveTextContent('How was the workload last week?');
 next(3);
 expect(screen.getByRole('button', { name: 'Plan this week' })).toBeVisible();
});

it('opens Premium instead of the check-in for a locked week', () => {
 window.addEventListener(PREMIUM_REQUIRED_EVENT, onPremium);
 const change = setup({}, { premium: false });
 expect(screen.queryByRole('button', { name: 'Plan next week' })).toBeNull();
 click('See Premium');
 expect(onPremium).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull();
 expect(change).not.toHaveBeenCalled();
});
