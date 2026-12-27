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

test('click events use fixed actions and never report workspace text or accessible names', async () => {
 vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', 'synthetic-site');
 window.history.replaceState(null, '', '/roadmap');
 const track = vi.fn();
 window.umami = { track };
 const view = render(<>
  <AnalyticsLoader/>
  <button aria-label="Disconnect private calendar">Calendar</button>
  <button><strong>Private project</strong> Completion criterion</button>
  <a href="#preview" onClick={event => event.preventDefault()}>Private sender <span>Message preview</span></a>
  <button data-analytics="Switch CV">Private CV title</button>
  <button data-analytics="Private name">Private label</button>
  <button data-analytics-ignore>Ignored</button>
 </>);
 await act(async () => {});
 for (const control of view.container.querySelectorAll('button, a')) fireEvent.click(control);
 const clicks = track.mock.calls.filter(([name]) => typeof name === 'string');
 expect(clicks.map(([name]) => name)).toEqual(['Button', 'Button', 'Link', 'Switch CV', 'Button']);
 expect(JSON.stringify(clicks)).not.toMatch(/private|criterion|preview|ignored/i);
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
