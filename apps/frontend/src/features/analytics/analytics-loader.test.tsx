import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AnalyticsLoader } from './analytics-loader';
import { announceAnalyticsChoice } from './choice';
import { recordActivity } from '@/lib/api/activity';

vi.mock('next/navigation', () => ({ usePathname: () => '/roadmap/private-detail' }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ token: 'fixture' }) }));
vi.mock('@/lib/api/privacy', () => ({ privacySettings: async () => ({ analytics_enabled: true }) }));
vi.mock('@/lib/api/activity', () => ({ recordActivity: vi.fn() }));

afterEach(() => {
 vi.useRealTimers();
 vi.unstubAllEnvs();
 window.history.replaceState(null, '', '/');
 delete window.umami;
 document.getElementById('elo-umami')?.remove();
});

test('sends section totals and week clicks without identifiers and stops immediately on opt-out', async () => {
 vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', 'synthetic-site');
 vi.useFakeTimers();
 window.history.replaceState(null, '', '/roadmap/private-detail');
 const track = vi.fn();
 window.umami = { track };
 const view = render(<><AnalyticsLoader/><button data-buy-week="">Buy a week</button></>);
 await act(async () => {});
 expect(recordActivity).toHaveBeenCalledWith('fixture', 'roadmap', 0, false);
 fireEvent.click(view.getByRole('button'));
 expect(recordActivity).toHaveBeenCalledWith('fixture', 'roadmap', 0, true);
 act(() => vi.advanceTimersByTime(300000));
 expect(recordActivity).toHaveBeenCalledWith('fixture', 'roadmap', 300, false);
 const events = track.mock.calls.filter(([event]) => typeof event === 'function').map(([event]) => event({}));
 expect(events).toContainEqual(expect.objectContaining({ name: 'session-time', data: { seconds: 300 } }));
 vi.mocked(recordActivity).mockClear();
 act(() => {
  vi.advanceTimersByTime(10000);
  announceAnalyticsChoice(false);
 });
 fireEvent.click(view.getByRole('button'));
 act(() => vi.advanceTimersByTime(300000));
 expect(recordActivity).not.toHaveBeenCalled();
});
