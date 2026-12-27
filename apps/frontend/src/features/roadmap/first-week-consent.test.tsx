import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { planner } from '../../../tests/fixtures/roadmap-workspace';
import { WeeklyPlanning } from './weekly-planning';

function opening(balance: number) {
 return planner({
  first_week: { week_start: '2030-01-21', outline_id: 'outline', status: 'awaiting_confirmation', attempts: 0 },
  week_planning: { week_start: '2030-01-21', start_date: '2030-01-23', action: 'plan_this', available: true, plan_day: '2030-01-29', week_done: false, unfinished_count: 0 },
  week_allowance: { needs_token: true, week_tokens: balance, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z' },
 });
}

it('requires an explicit token choice for the first available window', async () => {
 const change = vi.fn(async () => true);
 render(<WeeklyPlanning planner={opening(1)} frozen={false} buyWeek={vi.fn()} change={change} />);
 const opener = screen.getByRole('button', { name: 'Plan first week' });
 fireEvent.click(opener);
 expect(screen.getByRole('dialog')).toHaveTextContent('23 Jan 2030');
 fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
 expect(change).not.toHaveBeenCalled();
 fireEvent.click(opener);
 const confirm = screen.getByRole('button', { name: 'Use 1 token & plan' });
 fireEvent.click(confirm);
 fireEvent.click(confirm);
 await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
 expect(change).toHaveBeenCalledExactlyOnceWith('/planner/weeks/generate', { week_start: '2030-01-21', confirm_token: true, confirmed_start_date: '2030-01-23' });
});

it('shows the out-of-tokens state without planning', () => {
 const change = vi.fn();
 render(<WeeklyPlanning planner={opening(0)} frozen={false} buyWeek={vi.fn()} change={change} />);
 fireEvent.click(screen.getByRole('button', { name: 'Plan first week' }));
 expect(screen.getByRole('dialog')).toHaveTextContent('0 week tokens');
 expect(screen.queryByRole('button', { name: 'Use 1 token & plan' })).toBeNull();
 expect(change).not.toHaveBeenCalled();
});

it('confirms the new offer when the original window has passed', async () => {
 const change = vi.fn(async () => true);
 const state = opening(1);
 state.week_planning = { ...state.week_planning!, week_start: '2030-01-28', start_date: '2030-01-29' };
 render(<WeeklyPlanning planner={state} frozen={false} buyWeek={vi.fn()} change={change} />);
 fireEvent.click(screen.getByRole('button', { name: 'Plan first week' }));
 expect(screen.getByRole('dialog')).toHaveTextContent('29 Jan 2030');
 fireEvent.click(screen.getByRole('button', { name: 'Use 1 token & plan' }));
 await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
 expect(change).toHaveBeenCalledExactlyOnceWith('/planner/weeks/generate', { week_start: '2030-01-28', confirm_token: true, confirmed_start_date: '2030-01-29' });
});
