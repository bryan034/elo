import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NotificationSettings } from './notification-settings';

vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'synthetic' }) }));
vi.mock('./privacy-switches', () => ({ PrivacySwitches: () => null }));
afterEach(() => vi.unstubAllGlobals());

it('allows independent switches to save out of order and rolls back a failed change', async () => {
 const prefs = { week_ready: true, missed_sessions: true, pip_replies: true, direct_messages: true, message_previews: true, coffee_chats: true };
 let resolve!: (value: Response) => void;
 const fetch = vi.fn().mockResolvedValueOnce(Response.json(prefs))
  .mockReturnValueOnce(new Promise(done => { resolve = done; }))
  .mockResolvedValueOnce(Response.json({ ...prefs, missed_sessions: false }))
  .mockRejectedValueOnce(new Error('offline'));
 vi.stubGlobal('fetch', fetch);
 render(<NotificationSettings/>);
 const week = await screen.findByRole('switch', { name: 'Weekly plan ready' });
 const missed = screen.getByRole('switch', { name: 'Missed sessions' });
 fireEvent.click(week);
 expect(week).not.toBeChecked();
 expect(week).toBeDisabled();
 expect(missed).toBeEnabled();
 fireEvent.click(missed);
 await screen.findByText('Notification settings saved');
 await act(async () => resolve(Response.json({ ...prefs, week_ready: false })));
 expect(missed).not.toBeChecked();
 expect(week).toBeEnabled();
 await act(async () => { fireEvent.click(week); });
 expect(week).not.toBeChecked();
 expect(week).toBeEnabled();
});
