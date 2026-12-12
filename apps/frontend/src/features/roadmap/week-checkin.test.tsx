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

it('shows all three questions together and preserves the suggested focus', () => {
 const change = setup(); open();
 expect(screen.getByRole('dialog', { name: 'Plan next week' })).toBeVisible();
 expect(screen.getByRole('radiogroup', { name: /past week’s workload/ })).toBeVisible();
 expect(screen.getByRole('radiogroup', { name: /How much work/ })).toBeVisible();
 expect(screen.getByLabelText('Anything specific to focus on?')).toHaveAttribute('placeholder', 'Suggested focus: Testing error cases');
 expect(change).not.toHaveBeenCalled();
});

it.each([['Less', 'busier'], ['Same', 'same'], ['More', 'freer']])('sends the %s preference as %s', (label, time_available) => {
 const change = setup(); open(); click(label, 'radio'); click('Create plan');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: expect.objectContaining({ time_available }) });
});

it('submits difficulty, workload, focus and optional backlog exclusions', async () => {
 const change = setup(); open();
 click('Too hard', 'radio'); click('Less', 'radio');
 fireEvent.click(screen.getByText(/Unfinished work/));
 expect(screen.getByText('45m')).toBeVisible();
 expect(screen.getByText('1h 15m')).toBeVisible();
 click('Ship the endpoint 1h 15m', 'checkbox');
 fireEvent.change(screen.getByLabelText('Anything specific to focus on?'), { target: { value: 'More examples' } });
 click('Create plan');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: { workload: null, difficulty: 'too_hard', confidence: null, time_available: 'busier', adjust_days: [], skip_task_ids: ['b'], note: 'More examples' } });
 await waitFor(() => expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull());
});

it('selects and clears every unfinished task', () => {
 const change = setup(); open();
 fireEvent.click(screen.getByText(/Unfinished work/));
 click('Select all');
 expect(screen.getAllByRole('checkbox').every(box => (box as HTMLInputElement).checked)).toBe(true);
 click('Clear');
 expect(screen.getAllByRole('checkbox').some(box => (box as HTMLInputElement).checked)).toBe(false);
 click('Select all'); click('Create plan');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: expect.objectContaining({ skip_task_ids: ['a', 'b'] }) });
});


it('allows an empty check-in with no unfinished tasks', () => {
 const change = setup({ unfinished: [], focus: null }); open();
 expect(screen.queryByText(/Unfinished work/)).toBeNull();
 click('Create plan');
 expect(change).toHaveBeenCalledWith('/planner/weeks/generate', { week_start: '2030-01-14', feedback: { workload: null, difficulty: null, confidence: null, time_available: null, adjust_days: [], skip_task_ids: [], note: '' } });
});

it.each([
 ['Close', () => click('Close')],
 ['Escape', () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))],
])('returns to the card on %s without generating', (_, leave) => {
 const change = setup(); open(); click('Too hard', 'radio'); leave();
 expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull();
 expect(screen.getByRole('button', { name: 'Plan next week' })).toHaveFocus();
 expect(change).not.toHaveBeenCalled();
});

it('ignores the second click of a double-click on the final button', () => {
 const change = setup(); open();
 fireEvent.click(screen.getByRole('button', { name: 'Create plan' }), { detail: 2 });
 expect(change).not.toHaveBeenCalled();
});

it('keeps the answers when the request is not accepted', async () => {
 const change = setup({}, { accepted: false }); open();
 fireEvent.change(screen.getByLabelText('Anything specific to focus on?'), { target: { value: 'Keep me' } });
 click('Create plan');
 await waitFor(() => expect(change).toHaveBeenCalled());
 expect(screen.getByLabelText('Anything specific to focus on?')).toHaveValue('Keep me');
});


it('words the questions for planning the current week', () => {
 setup({ action: 'plan_this' }); click('Plan this week');
 expect(screen.getByRole('radiogroup', { name: /How much work would you like this week/ })).toBeVisible();
});

it('opens Premium instead of the check-in for a locked week', () => {
 window.addEventListener(PREMIUM_REQUIRED_EVENT, onPremium);
 const change = setup({}, { premium: false });
 open();
 click('See Premium');
 expect(onPremium).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole('form', { name: 'Weekly check-in' })).toBeNull();
 expect(change).not.toHaveBeenCalled();
});
