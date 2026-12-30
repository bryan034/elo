import { act, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BannerProvider } from '@/components/ui/banner';
import { useBackgroundActivity } from './workspace-activity';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('only checks a tracked job away from its page and links its completion banner to the result', async () => {
 vi.useFakeTimers();
 const fetch = vi.fn().mockResolvedValue(Response.json({ version: 2, operation: { id: 'week', status: 'succeeded' } }));
 vi.stubGlobal('fetch', fetch);
 const hook = renderHook(path => useBackgroundActivity('synthetic', path), { initialProps: '/roadmap', wrapper: BannerProvider });
 act(() => hook.result.current.track('roadmap', 'week'));
 await act(() => vi.advanceTimersByTimeAsync(5000));
 expect(fetch).not.toHaveBeenCalled();
 hook.rerender('/profile');
 await act(() => vi.advanceTimersByTimeAsync(5000));
 expect(fetch).toHaveBeenCalledWith('/api/v1/roadmaps/progress', expect.objectContaining({ method: 'GET' }));
 expect(hook.result.current.working).toEqual([]);
 expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute('href', '/roadmap');
 await act(() => vi.advanceTimersByTimeAsync(10000));
 expect(fetch).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole('status')).toBeNull();
});
