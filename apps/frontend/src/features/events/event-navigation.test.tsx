import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/events/hosting/new',
  notFound: () => { throw new Error('not-found'); },
  redirect: (url: string) => { throw new Error('redirect ' + url); },
}));
vi.mock('./event-discovery', () => ({ EventDiscovery: () => null }));

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

it.each([
  [undefined, undefined], ['production', '0'], ['development', '1'], ['staging', '0'],
])('disables both event routes without a development environment (%s, %s)', async (mode, production) => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', mode);
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', production);
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_DISCOVERY', 'true');
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', 'true');
  const { default: Layout } = await import('@/app/(workspace)/events/layout');
  expect(() => Layout({ children: null })).toThrow('not-found');
});

it('keeps hosting routes navigable when discovery is disabled', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', '0');
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_DISCOVERY', undefined);
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', 'true');
  const { default: Layout } = await import('@/app/(workspace)/events/layout');
  const { default: Events } = await import('@/app/(workspace)/events/page');
  const { default: Explore } = await import('@/app/(workspace)/events/explore/page');
  render(<Layout><p>Native host workspace</p></Layout>);
  expect(screen.getByText('Native host workspace')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Hosting' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Going' })).toHaveAttribute('href', '/events/going');
  expect(screen.queryByRole('link', { name: 'Explore' })).toBeNull();
  expect(() => Events()).toThrow('redirect /events/going');
  expect(() => Explore()).toThrow('not-found');
});

it('requires each feature to be explicitly enabled', async () => {
  vi.stubEnv('NEXT_PUBLIC_ELO_APP_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_ELO_PRODUCTION', '0');
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_DISCOVERY', 'true');
  vi.stubEnv('NEXT_PUBLIC_ELO_EVENT_HOSTING', '1');
  const { EventNavigation } = await import('./event-navigation');
  render(<EventNavigation/>);
  expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['For you', 'Explore', 'Saved']);
});
