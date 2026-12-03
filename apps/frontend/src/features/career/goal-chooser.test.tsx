import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GoalChooser } from './goal-chooser';
import { PREMIUM_REQUIRED_EVENT } from '@/lib/api/premium';
import { loadGoal } from '@/lib/api/workspace-summary';

const session = vi.hoisted(() => ({ token: 'synthetic-token', account: { id: 'synthetic-owner' } as { id: string; account_type?: 'free' | 'premium' } }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadGoal: vi.fn() }));

const current = (used: number) => ({ goal: null, selection_version: 2, dependent_results_need_review: false, goal_allowance: { monthly_limit: 1, used, resets_at: '2030-02-01T00:00:00+08:00' } });
beforeEach(() => { vi.mocked(loadGoal).mockReset(); session.account = { id: 'synthetic-owner' }; });

function clicks() {
 const shown = vi.fn();
 window.addEventListener(PREMIUM_REQUIRED_EVENT, shown);
 const job = fireEvent.click(screen.getByRole('link', { name: /I have a job opening in mind/ }));
 const explore = fireEvent.click(screen.getByRole('link', { name: /I want to explore career options/ }));
 window.removeEventListener(PREMIUM_REQUIRED_EVENT, shown);
 return { shown, navigated: [job, explore] };
}

it('opens the Premium dialog instead of starting a new goal once the Free goal is used', async () => {
 vi.mocked(loadGoal).mockResolvedValue(current(1));
 render(<GoalChooser replacing />);
 await waitFor(() => expect(loadGoal).toHaveBeenCalled());
 await act(async () => {});
 const { shown, navigated } = clicks();
 expect(navigated).toEqual([false, false]);
 expect(shown).toHaveBeenCalledTimes(2);
 expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({ feature: 'career' });
});

it('lets a Free account with an unused goal open either route', async () => {
 vi.mocked(loadGoal).mockResolvedValue(current(0));
 render(<GoalChooser />);
 await waitFor(() => expect(loadGoal).toHaveBeenCalled());
 await act(async () => {});
 const { shown, navigated } = clicks();
 expect(shown).not.toHaveBeenCalled();
 expect(navigated).toEqual([true, true]);
});

it('does not check the allowance for Premium accounts', () => {
 session.account = { id: 'synthetic-owner', account_type: 'premium' };
 render(<GoalChooser />);
 expect(loadGoal).not.toHaveBeenCalled();
 expect(clicks().shown).not.toHaveBeenCalled();
});
