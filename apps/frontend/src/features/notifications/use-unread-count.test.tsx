import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useUnreadCount } from './use-unread-count';

const count = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/notifications', () => ({ notificationUnreadCount: count }));

function Probe({ enabled = true, paused = false }: { enabled?: boolean; paused?: boolean }) {
 const [value] = useUnreadCount('t', enabled, paused);
 return <span data-testid="n">{value}</span>;
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); count.mockReset(); count.mockResolvedValue(3); });
afterEach(() => vi.useRealTimers());

it('reads the count, polls every minute and refreshes on focus', async () => {
 render(<Probe/>);
 await waitFor(() => expect(screen.getByTestId('n')).toHaveTextContent('3'));
 expect(count).toHaveBeenCalledTimes(1);
 await act(async () => { vi.advanceTimersByTime(60_000); });
 expect(count).toHaveBeenCalledTimes(2);
 await act(async () => { window.dispatchEvent(new Event('focus')); });
 expect(count).toHaveBeenCalledTimes(3);
});

it('shows zero when the service errors and does not poll while disabled or paused', async () => {
 count.mockRejectedValue(new Error('404'));
 const view = render(<Probe/>);
 await waitFor(() => expect(count).toHaveBeenCalled());
 expect(screen.getByTestId('n')).toHaveTextContent('0');
 count.mockClear();
 view.rerender(<Probe paused/>);
 view.rerender(<Probe enabled={false}/>);
 await act(async () => { vi.advanceTimersByTime(120_000); });
 expect(count).not.toHaveBeenCalled();
});
