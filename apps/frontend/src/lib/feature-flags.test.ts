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
