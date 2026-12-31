import { afterEach, expect, test, vi } from 'vitest';

const switches = {
  eventDiscovery: 'NEXT_PUBLIC_ELO_EVENT_DISCOVERY',
  eventHosting: 'NEXT_PUBLIC_ELO_EVENT_HOSTING',
  jobs: 'NEXT_PUBLIC_ELO_JOB_APPLICATIONS',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test.each([undefined, 'production', 'staging', ''])('keeps the pilots off in %s even with all switches set', async mode => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', mode);
  for (const key of Object.values(switches)) vi.stubEnv(key, 'true');
  const { featureFlags } = await import('./feature-flags');
  expect(featureFlags).toMatchObject({ eventDiscovery: false, eventHosting: false, jobs: false });
});

test('production builds override development settings', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', '1');
  for (const key of Object.values(switches)) vi.stubEnv(key, 'true');
  const { featureFlags } = await import('./feature-flags');
  const { eventInvitation } = await import('./event-links');
  expect(eventInvitation('59c4887b-8535-4fa8-a3a7-1915d3e184c3')).toBeUndefined();
  expect(featureFlags).toMatchObject({ eventDiscovery: false, eventHosting: false, jobs: false });
});

test.each([undefined, '', 'false', 'TRUE', '1'])('keeps all pilots off for invalid or unset switches (%s)', async value => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', undefined);
  for (const key of Object.values(switches)) vi.stubEnv(key, value);
  const { featureFlags } = await import('./feature-flags');
  expect(featureFlags).toMatchObject({ eventDiscovery: false, eventHosting: false, jobs: false });
});

test.each(Object.entries(switches))('enables %s independently in development', async (name, enabled) => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', undefined);
  for (const key of Object.values(switches)) vi.stubEnv(key, key === enabled ? 'true' : undefined);
  const { featureFlags } = await import('./feature-flags');
  expect(featureFlags).toMatchObject({ eventDiscovery: false, eventHosting: false, jobs: false, [name]: true });
});

test('production makes no pilot or sample requests even if every development switch is enabled', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', '1');
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  for (const key of Object.values(switches)) vi.stubEnv(key, 'true');
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  try {
    const { testPostings, applicationForm } = await import('./api/jobs');
    const { loadSample, resetWorkspace, switchAccountType, switchViewRole, loadViewRole } = await import('./api/dev-tools');
    const signal = new AbortController().signal;
    await expect(loadSample('test', 'cv')).rejects.toThrow('Sample data is unavailable.');
    await expect(resetWorkspace('test')).rejects.toThrow('Development resets are unavailable.');
    await expect(switchAccountType('test', 'premium')).rejects.toThrow('Test plans are unavailable.');
    await expect(switchViewRole('test', 'reviewer')).rejects.toThrow('Test roles are unavailable.');
    await expect(loadViewRole('test')).resolves.toBeNull();
    await expect(testPostings('test', signal)).rejects.toMatchObject({ status: 404 });
    await expect(applicationForm('test', 'example', signal)).rejects.toMatchObject({ status: 404 });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
