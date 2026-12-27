import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NotificationsPanel } from './notifications-panel';
import { useUnreadCount } from './use-unread-count';

const { listNotifications, notificationUnreadCount } = vi.hoisted(() => ({
  listNotifications: vi.fn(), notificationUnreadCount: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/api/notifications', () => ({ listNotifications, notificationUnreadCount }));

it('keeps the badge until a successful empty response', async () => {
  listNotifications.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ items: [], unread_count: 0 });
  const setUnread = vi.fn();
  render(<NotificationsPanel token="synthetic" onClose={vi.fn()} setUnread={setUnread}/>);
  await screen.findByRole('alert');
  expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();
  expect(setUnread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText(/all caught up/i);
  expect(setUnread).toHaveBeenCalledWith(0);
});

it('retains counts across failed polls and clears them when the session changes', async () => {
  notificationUnreadCount.mockResolvedValueOnce(3).mockRejectedValue(new Error('Offline'));
  const hook = renderHook(token => useUnreadCount(token, true, false), { initialProps: 'first' });
  await waitFor(() => expect(hook.result.current[0]).toBe(3));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(notificationUnreadCount).toHaveBeenCalledTimes(2);
  expect(hook.result.current[0]).toBe(3);
  hook.rerender('second');
  expect(hook.result.current[0]).toBe(0);
});
