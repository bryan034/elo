import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conference, listings, nativeEvent, workshop } from '../../../tests/fixtures/external-events';
import { EventDiscovery } from './event-discovery';
import { agenda, emptyFilters, matchesFilters, schedule } from './agenda';
import { loadExternalEvents } from '@/lib/api/external-events';

const flags = vi.hoisted(() => ({ eventDiscovery: true, eventHosting: true }));
vi.mock('@/lib/feature-flags', () => ({ featureFlags: flags }));
vi.mock('@/features/profile/profile-provider', () => ({
  useProfile: () => ({ token: 'synthetic', account: { id: 'fixture' } }),
}));

const json = (value: unknown, status = 200) => Response.json(value, { status });

beforeEach(() => {
  flags.eventDiscovery = true;
  flags.eventHosting = true;
});
afterEach(() => vi.unstubAllGlobals());

describe('event discovery', () => {
  it('finds member events using the organiser’s category, industry and skill labels', () => {
    const items = agenda([workshop], [nativeEvent], 'explore');
    const query = { ...emptyFilters, category: 'Mock interview', industry: 'Design', query: 'figma' };
    expect(items.filter(item => matchesFilters(item, query)).map(item => item.id)).toEqual([nativeEvent.id]);
  });

  it('preserves server ranking, combines native dates and filters by Singapore calendar days', () => {
    const items = [workshop, conference];
    const recommended = agenda(items, [nativeEvent], 'for-you');
    expect(recommended.map(item => item.title)).toEqual([workshop.title, conference.title, nativeEvent.title]);
    const chronological = agenda(items, [nativeEvent], 'explore');
    expect(chronological.map(item => item.title)).toEqual([conference.title, nativeEvent.title, workshop.title]);
    expect(schedule(chronological[0])).toMatch(/1 Apr 2037 to .*2 Apr 2037/);
    expect(schedule(chronological[2])).toContain('3 Apr 2037');
    const aprilTwo = { ...emptyFilters, from: '2037-04-02', to: '2037-04-02' };
    expect(chronological.filter(item => matchesFilters(item, aprilTwo))).toEqual(chronological.slice(0, 2));
    const search = { ...emptyFilters, query: 'labs transport', industry: 'Technology', format: 'online', price: 'free' };
    expect(chronological.filter(item => matchesFilters(item, search))).toEqual([chronological[2]]);
    expect(agenda(items, [nativeEvent], 'saved')).toEqual([]);
  });

  it('orders matches across both event sources and keeps Explore chronological', () => {
    const member = { ...nativeEvent, match_score: 8, match_reasons: ['Matches your goal of Designer'] };
    const other = { ...conference, match_score: 3, match_reasons: ['Your goal calls for Design'] };
    expect(agenda([other], [member], 'for-you').map(row => row.id)).toEqual([member.id, other.id]);
    expect(agenda([other], [member], 'explore').map(row => row.id)).toEqual([other.id, member.id]);
    expect(agenda([{ ...other, match_score: 12 }], [member], 'for-you').map(row => row.id)).toEqual([other.id, member.id]);
  });

  it('shows mixed listings, explains recommendations and links out without recording attendance', async () => {
    const fetch = vi.fn(async (url: string) => url.endsWith('/community?personalise=true')
      ? json({ items: [{ ...nativeEvent, match_reasons: ['Your goal calls for Figma'], match_score: 3 }] }) : json(listings()));
    vi.stubGlobal('fetch', fetch);
    render(<EventDiscovery view="for-you"/>);
    expect(await screen.findByText(workshop.match_reasons[0])).toBeVisible();
    expect(await screen.findByText('Your goal calls for Figma')).toBeVisible();
    const local = await screen.findByRole('link', { name: nativeEvent.title });
    expect(local).toHaveAttribute('href', '/events/community/' + nativeEvent.id);
    expect(screen.getByText('3 of 8 places left')).toBeVisible();
    const open = screen.getByRole('button', { name: workshop.title });
    fireEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(workshop.description)).toBeVisible();
    const register = screen.getByRole('link', { name: /Register on register.example.test/ });
    expect(register).toHaveAttribute('href', workshop.registration_url);
    expect(register).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: /Official event page/ })).toHaveAttribute('href', workshop.official_url);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/socials/events/external?personalise=true', '/api/v1/socials/events/community?personalise=true',
    ]);
  });

  it('preserves external results if the community service is missing and handles retry', async () => {
    let missing = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/community')
      ? (missing ? json({}, 404) : json({ items: [nativeEvent] }))
      : json(listings())));
    render(<EventDiscovery view="explore"/>);
    expect(await screen.findByText('Community events couldn’t load.')).toBeVisible();
    expect(screen.getByRole('button', { name: workshop.title })).toBeVisible();
    missing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(nativeEvent.title)).toBeVisible();
  });

  it('reports a failed save, retries it, and removes a bookmark from Saved', async () => {
    const body: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
      if (path.endsWith('/saved')) {
        body.push(JSON.parse(String(init.body)));
        return body.length === 1 ? json({}, 503) : json(body.at(-1));
      }
      return json(listings(true));
    }));
    render(<EventDiscovery view="saved"/>);
    const button = await screen.findByRole('button', { name: /Remove from saved events/ });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t update your saved events.');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(await screen.findByText('No saved events yet')).toBeVisible();
    expect(body).toEqual([{ saved: false }, { saved: false }]);
    expect(screen.getByRole('heading', { name: 'Saved events' })).toHaveFocus();
  });

  it('uses the latest saved events after retry without discarding saves made during the refresh', async () => {
    flags.eventHosting = false;
    const initial = listings();
    initial.feeds[1].status = 'stale';
    const refresh = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (path: string) => path.endsWith('/saved') ? json({ saved: true }) : refresh.promise);
    fetch.mockResolvedValueOnce(json(initial));
    vi.stubGlobal('fetch', fetch);
    render(<EventDiscovery view="explore"/>);
    const saveWorkshop = await screen.findByRole('button', { name: 'Save event, ' + workshop.title });
    const saveConference = screen.getByRole('button', { name: 'Save event, ' + conference.title });
    fireEvent.click(saveWorkshop);
    await waitFor(() => expect(saveWorkshop).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(saveWorkshop).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(saveConference);
    await waitFor(() => expect(saveConference).toHaveAttribute('aria-pressed', 'true'));
    await act(async () => refresh.resolve(json(listings())));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(saveWorkshop).toHaveAttribute('aria-pressed', 'false');
    expect(saveConference).toHaveAttribute('aria-pressed', 'true');
  });

  it('distinguishes an empty Saved list with cached listings from a missing feed', async () => {
    const data = listings();
    data.feeds[1].status = 'unavailable';
    vi.stubGlobal('fetch', vi.fn(async () => json(data)));
    render(<EventDiscovery view="saved"/>);
    expect(await screen.findByText('No current listings from Engineers.SG.')).toBeVisible();
    expect(screen.queryByText('No saved events yet')).toBeNull();
    data.feeds[1].status = 'stale';
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Showing earlier listings from Engineers.SG.')).toBeVisible();
    expect(screen.getByText('No saved events yet')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Explore events' })).toHaveAttribute('href', '/events/explore');
  });

  it('keeps active filters when checking a failed source again', async () => {
    const data = listings();
    data.feeds[1].status = 'stale';
    flags.eventHosting = false;
    const fetch = vi.fn(async () => json(data));
    vi.stubGlobal('fetch', fetch);
    render(<EventDiscovery view="explore"/>);
    expect(await screen.findByText('Showing earlier listings from Engineers.SG.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Conference' } });
    expect(screen.queryByText(workshop.title)).toBeNull();
    expect(screen.getByText(conference.title)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(workshop.title)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(screen.getByText(workshop.title)).toBeVisible();
  });

  it('does not request any events with discovery disabled', async () => {
    flags.eventDiscovery = false;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<EventDiscovery view="for-you"/>);
    await expect(loadExternalEvents('synthetic', new AbortController().signal)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects unsafe outbound URLs even on an otherwise successful response', async () => {
    const data = listings();
    data.items[0].registration_url = 'javascript:alert(1)';
    vi.stubGlobal('fetch', vi.fn(async () => json(data)));
    await expect(loadExternalEvents('synthetic', new AbortController().signal)).rejects.toMatchObject({ status: 502 });
  });
});
