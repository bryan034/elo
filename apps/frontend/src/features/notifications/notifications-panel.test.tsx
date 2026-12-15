import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AppNotification, NotificationSection } from '@/lib/api/notifications';
import { NotificationsPanel } from './notifications-panel';
import { groupNotifications, inAppPath, relativeTime } from './grouping';

const push = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({
 listNotifications: vi.fn(), markNotificationRead: vi.fn(), deleteNotification: vi.fn(),
 clearNotificationSection: vi.fn(), clearAllNotifications: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/api/notifications', () => api);

const NOW = Date.now();
const make = (id: string, section: NotificationSection, minutesAgo: number, extra: Partial<AppNotification> = {}): AppNotification => ({
 id, section, title: `Title ${id}`, body: `Body ${id}`, action_label: null, link: '/roadmap',
 created_at: new Date(NOW - minutesAgo * 60_000).toISOString(), read_at: null, ...extra,
});

function Harness({ onClose = vi.fn() }: { onClose?: () => void }) {
 const [unread, setUnread] = useState(0);
 return <><span data-testid="unread">{unread}</span><NotificationsPanel token="t" onClose={onClose} setUnread={setUnread}/></>;
}

function load(items: AppNotification[], unread = items.filter(item => !item.read_at).length) {
 api.listNotifications.mockResolvedValue({ items, unread_count: unread });
}

beforeEach(() => {
 push.mockReset();
 for (const fn of Object.values(api)) fn.mockReset();
 api.markNotificationRead.mockResolvedValue(undefined);
 api.deleteNotification.mockResolvedValue(undefined);
 api.clearNotificationSection.mockResolvedValue(undefined);
 api.clearAllNotifications.mockResolvedValue(undefined);
});

it('collapses consecutive same-section notifications into one stack and leaves other sections alone', async () => {
 load([make('a', 'roadmap', 1), make('b', 'roadmap', 2), make('c', 'network', 3), make('d', 'roadmap', 4)]);
 render(<Harness/>);
 const stack = await screen.findByRole('button', { name: /^Unread:\s*Title a.*2 Roadmap notifications/ });
 expect(stack).toHaveAttribute('aria-expanded', 'false');
 expect(screen.queryByText('Title b')).toBeNull();
 expect(screen.getByRole('button', { name: /^Unread:\s*Title c/ })).toBeInTheDocument();
 expect(screen.getByRole('button', { name: /^Unread:\s*Title d/ })).toBeInTheDocument();
 expect(screen.getAllByRole('button', { name: /Press to expand/ })).toHaveLength(1);
});

it('keeps a single notification looking unstacked and shows its action', async () => {
 load([make('a', 'calendar', 1, { action_label: 'Open week' })]);
 const { container } = render(<Harness/>);
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 expect(container.querySelector('.is-stack')).toBeNull();
 expect(container.querySelector('.notif-count')).toBeNull();
 expect(screen.getByRole('button', { name: 'Open week' })).toBeInTheDocument();
});

it('expands a stack with a section header and collapses it again with Show less', async () => {
 load([make('a', 'roadmap', 1, { action_label: 'Open week' }), make('b', 'roadmap', 2)]);
 render(<Harness/>);
 expect(screen.queryByRole('button', { name: 'Open week' })).toBeNull();
 fireEvent.click(await screen.findByRole('button', { name: /^Unread:\s*Title a/ }));
 expect(screen.getByText('Roadmap')).toBeInTheDocument();
 expect(screen.getByRole('button', { name: /^Unread:\s*Title b/ })).toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Open week' })).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
 expect(screen.queryByText('Title b')).toBeNull();
});

it('clears one notification from the bubble × and the whole section from a collapsed stack', async () => {
 load([make('a', 'network', 1), make('b', 'roadmap', 2), make('c', 'roadmap', 3)]);
 render(<Harness/>);
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 fireEvent.click(screen.getByRole('button', { name: 'Clear notification: Title a' }));
 expect(api.deleteNotification).toHaveBeenCalledWith('a', 't');
 await waitFor(() => expect(screen.queryByRole('button', { name: /^Unread:\s*Title a/ })).toBeNull());
 fireEvent.click(screen.getByRole('button', { name: 'Clear all Roadmap notifications' }));
 expect(api.clearNotificationSection).toHaveBeenCalledWith('roadmap', 't');
 expect(api.deleteNotification).toHaveBeenCalledTimes(1);
 await screen.findByText("You're all caught up");
});

it('clears a section from the expanded header', async () => {
 load([make('a', 'roadmap', 1), make('b', 'roadmap', 2)]);
 render(<Harness/>);
 fireEvent.click(await screen.findByRole('button', { name: /^Unread:\s*Title a/ }));
 fireEvent.click(screen.getByRole('button', { name: 'Clear all Roadmap notifications' }));
 expect(api.clearNotificationSection).toHaveBeenCalledWith('roadmap', 't');
 await screen.findByText("You're all caught up");
});

it('clears everything from the header and updates the unread count', async () => {
 load([make('a', 'network', 1), make('b', 'calendar', 2, { read_at: new Date().toISOString() })], 1);
 render(<Harness/>);
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 await waitFor(() => expect(screen.getByTestId('unread')).toHaveTextContent('1'));
 fireEvent.click(screen.getByRole('button', { name: 'Clear all notifications' }));
 expect(api.clearAllNotifications).toHaveBeenCalledWith('t');
 expect(screen.getByTestId('unread')).toHaveTextContent('0');
 await screen.findByText("You're all caught up");
});

it('restores removed notifications when the delete fails', async () => {
 api.deleteNotification.mockRejectedValue(new Error('down'));
 load([make('a', 'network', 1)]);
 render(<Harness/>);
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 fireEvent.click(screen.getByRole('button', { name: 'Clear notification: Title a' }));
 await waitFor(() => expect(screen.getByTestId('unread')).toHaveTextContent('1'));
 expect(screen.getByRole('button', { name: /^Unread:\s*Title a/ })).toBeInTheDocument();
 expect(screen.queryByText("You're all caught up")).toBeNull();
});

it('marks a notification read and navigates to its in-app link, closing the panel', async () => {
 const onClose = vi.fn();
 load([make('a', 'roadmap', 1, { link: '/roadmap?week=3', action_label: 'Open week' })]);
 render(<Harness onClose={onClose}/>);
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 await waitFor(() => expect(screen.getByTestId('unread')).toHaveTextContent('1'));
 fireEvent.click(screen.getByRole('button', { name: 'Open week' }));
 expect(api.markNotificationRead).toHaveBeenCalledWith('a', 't');
 expect(screen.getByTestId('unread')).toHaveTextContent('0');
 expect(push).toHaveBeenCalledWith('/roadmap?week=3');
 expect(onClose).toHaveBeenCalled();
});

it('does not navigate to links that leave the app', async () => {
 load([make('a', 'roadmap', 1, { link: 'https://evil.example/x' }), make('b', 'network', 2, { link: '//evil.example' })]);
 render(<Harness/>);
 fireEvent.click(await screen.findByRole('button', { name: /^Unread:\s*Title a/ }));
 fireEvent.click(screen.getByRole('button', { name: /^Unread:\s*Title b/ }));
 expect(push).not.toHaveBeenCalled();
});

it('shows the empty state when the service fails', async () => {
 api.listNotifications.mockRejectedValue(new Error('404'));
 render(<Harness/>);
 expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
 expect(screen.getByText('Pip will tell you here when a week is ready or someone replies.')).toBeInTheDocument();
 expect(screen.queryByRole('alert')).toBeNull();
 expect(screen.queryByRole('button', { name: 'Clear all notifications' })).toBeNull();
});

it('is a labelled modal dialog that closes on Escape and traps Tab', async () => {
 const onClose = vi.fn();
 load([make('a', 'network', 1)]);
 render(<Harness onClose={onClose}/>);
 const dialog = screen.getByRole('dialog', { name: 'Notifications' });
 expect(dialog).toHaveAttribute('aria-modal', 'true');
 await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 const buttons = within(dialog).getAllByRole('button');
 buttons[buttons.length - 1].focus();
 fireEvent.keyDown(buttons[buttons.length - 1], { key: 'Tab' });
 expect(buttons[0]).toHaveFocus();
 fireEvent.keyDown(dialog, { key: 'Escape' });
 expect(onClose).toHaveBeenCalled();
});

it('groups by Singapore day and formats relative times', () => {
 const now = Date.parse('2026-12-16T10:00:00+08:00');
 const items = [
  make('a', 'roadmap', 0, { created_at: '2026-12-16T09:58:00+08:00' }),
  make('b', 'network', 0, { created_at: '2026-12-15T23:30:00+08:00' }),
 ];
 expect(groupNotifications(items, now).map(group => [group.label, group.stacks.length])).toEqual([['Today', 1], ['Earlier', 1]]);
 expect(relativeTime('2026-12-16T09:58:00+08:00', now)).toBe('2m ago');
 expect(relativeTime('2026-12-16T07:00:00+08:00', now)).toBe('3h ago');
 expect(relativeTime('2026-12-14T16:12:00+08:00', now)).toBe('Mon, 4:12 PM');
 expect(inAppPath('/roadmap?x=1')).toBe('/roadmap?x=1');
 expect(inAppPath('//x.com')).toBeNull();
 expect(inAppPath('javascript:alert(1)')).toBeNull();
});

it('follows a right swipe over a notification and closes only after release', async () => {
 const onClose = vi.fn();
 load([make('a', 'network', 1)]);
 render(<Harness onClose={onClose}/>);
 const item = await screen.findByRole('button', { name: /^Unread:\s*Title a/ });
 const dialog = screen.getByRole('dialog', { name: 'Notifications' });
 const point = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY });
 const start = () => fireEvent.touchStart(item, { touches: [point(100, 100)] });
 const move = (x: number, y: number) => fireEvent.touchMove(item, { touches: [point(x, y)] });
 const release = (x: number, y: number) => fireEvent.touchEnd(item, { changedTouches: [point(x, y)] });

 start();
 move(180, 260);
 expect(dialog.style.transform).toBe('');
 release(180, 260);

 start();
 move(150, 100);
 expect(dialog.style.transform).toBe('translateX(50px)');
 fireEvent.touchCancel(item);
 expect(dialog.style.transform).toBe('');

 start();
 move(180, 100);
 expect(dialog.style.transform).toBe('translateX(80px)');
 move(135, 100);
 expect(dialog.style.transform).toBe('translateX(35px)');
 release(135, 100);
 expect(dialog.style.transform).toBe('');
 expect(onClose).not.toHaveBeenCalled();

 start();
 move(190, 110);
 expect(dialog.style.transform).toBe('translateX(90px)');
 expect(onClose).not.toHaveBeenCalled();
 release(190, 110);
 expect(onClose).toHaveBeenCalledTimes(1);
});
