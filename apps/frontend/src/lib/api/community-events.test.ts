import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const feed = {
  id: '1d5ae37a-1008-4051-a2e2-0459bfb884d1', title: 'Peer interview', description: 'Take turns being the interviewer.',
  starts_at: '2031-09-02T11:00:00Z', ends_at: '2031-09-02T12:00:00Z', organiser_name: 'Mo',
  location_label: 'Online', format: 'online', capacity: 10, remaining_seats: 4,
  category: 'Mock interview', industries: ['Technology'], skills: ['Communication'],
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([undefined, '', 'TRUE', 'false', '1'])('fails closed for a missing or invalid public flag (%s)', async value => {
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', value);
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const api = await import('./community-events');
  const { featureFlags } = await import('@/lib/feature-flags');
  expect(featureFlags.eventHosting).toBe(false);
  await expect(api.loadEventCalendar('test')).rejects.toMatchObject({ status: 404 });
  await expect(api.discoverCommunityEvents('test')).rejects.toMatchObject({ status: 404 });
  await expect(api.changeCommunityEvent('test', feed.id, { expected_version: 2, action: 'register', mutation_id: crypto.randomUUID() }))
    .rejects.toMatchObject({ status: 404 });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('follows event pages across hidden listings and rejects a repeated cursor', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', 'true');
  const api = await import('./community-events');
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [], next_after: feed.id }))
    .mockResolvedValueOnce(Response.json({ items: [feed], next_after: null }))
    .mockImplementation(() => Promise.resolve(Response.json({ items: [], next_after: feed.id })));
  vi.stubGlobal('fetch', fetchMock);
  expect(await api.discoverCommunityEvents('test')).toEqual({ items: [feed], matching_limited: false });
  expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/socials/events/community?after=' + feed.id);
  await expect(api.loadEventCalendar('test')).rejects.toMatchObject({ status: 502 });
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('accepts the agreed discovery response and rejects private data or unsafe meeting links', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', 'true');
  const api = await import('./community-events');
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [feed] }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...feed, meeting_url: 'https://meet.example.test/private' }] }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...feed, role: 'attendee', attendees: [] }] }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await api.discoverCommunityEvents('test')).toEqual({ items: [feed], matching_limited: false });
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/socials/events/community');
  await expect(api.discoverCommunityEvents('test')).rejects.toMatchObject({ status: 502 });
  await expect(api.loadEventCalendar('test')).rejects.toMatchObject({ status: 502 });
  expect(api.validMeetingUrl('https://example.test/room?key=synthetic')).toBe(true);
  for (const link of ['http://example.test', 'https://user:password@example.test/', 'javascript:alert(1)', '//example.test',
    'https://bad host/', 'https://%/room', 'https:///missing-host', 'https://@example.test/']) {
    expect(api.validMeetingUrl(link)).toBe(false);
  }
});
