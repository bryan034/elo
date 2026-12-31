import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NotificationsPanel } from './notifications-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows loading, allows undo before deletion and restores a failed clear with a banner', async () => {
 const items = [{ id: 'notice', section: 'roadmap', title: 'Weekly plan ready', created_at: new Date().toISOString(),
  body: '', action_label: null, link: '/roadmap', read_at: null }];
 const fetch = vi.fn().mockResolvedValueOnce(Response.json({ items, unread_count: 1 })).mockRejectedValueOnce(new Error('offline'));
 vi.stubGlobal('fetch', fetch);
 const setUnread = vi.fn();
 render(<NotificationsPanel token="synthetic" onClose={vi.fn()} setUnread={setUnread}/>);
 expect(screen.getByRole('status', { name: 'Loading notifications' })).toBeVisible();
 const clear = await screen.findByRole('button', { name: 'Clear all notifications' });
 vi.useFakeTimers();
 fireEvent.click(clear);
 fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
 await act(() => vi.advanceTimersByTimeAsync(6000));
 expect(fetch).toHaveBeenCalledTimes(1);
 fireEvent.click(clear);
 expect(screen.queryByText(/all caught up/)).toBeNull();
 await act(() => vi.advanceTimersByTimeAsync(5000));
 expect(fetch).toHaveBeenCalledTimes(2);
 expect(screen.getByRole('status')).toHaveTextContent('Couldn’t clear notifications');
 expect(screen.getByText('Weekly plan ready')).toBeVisible();
 expect(setUnread).toHaveBeenLastCalledWith(1);
});
