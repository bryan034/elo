import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NotificationsPanel } from './notifications-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => { vi.unstubAllGlobals(); });

it.each([51, 200])('can read the oldest of %i notifications without deleting anything', async total => {
  const time = new Date().toISOString();
  const rows = Array.from({ length: total }, (_, index) => ({
    id: String(index), title: 'Update ' + index, section: index === total - 1 ? 'calendar' : 'network',
    body: '', action_label: null, link: '/', created_at: time, read_at: index === total - 1 ? null : time,
  }));
  const fetch = vi.fn(async (path: string, _init: RequestInit) => {
    if (path.endsWith('/read-all')) return new Response(null, { status: 204 });
    const start = path.includes('before=99') ? 100 : 0;
    return Response.json({ items: rows.slice(start, start + 100), unread_count: 1 });
  });
  vi.stubGlobal('fetch', fetch);
  const setUnread = vi.fn();
  render(<NotificationsPanel token="synthetic" onClose={vi.fn()} setUnread={setUnread}/>);
  await screen.findByText('Update ' + (total - 1));
  expect(setUnread).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await waitFor(() => expect(setUnread).toHaveBeenLastCalledWith(0));
  expect(fetch.mock.calls.at(-1)).toEqual(['/api/v1/notifications/read-all', expect.objectContaining({ method: 'POST' })]);
  expect(fetch.mock.calls.some(([, init]) => init.method === 'DELETE')).toBe(false);
  expect(screen.getByText('Update ' + (total - 1))).toBeInTheDocument();
});
