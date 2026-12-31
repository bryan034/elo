'use client';

import { usePathname } from 'next/navigation';
import { WorkspaceLink } from '@/components/ui/workspace-link';
import { featureFlags } from '@/lib/feature-flags';

export function EventNavigation() {
  const path = usePathname();
  const tabs = [
    ...(featureFlags.eventDiscovery ? [
      ['/events', 'For you'], ['/events/explore', 'Explore'], ['/events/saved', 'Saved'],
    ] : []),
    ...(featureFlags.eventHosting ? [
      ['/events/going', 'Going'], ['/events/hosting', 'Hosting'],
    ] : []),
  ];
  return <nav className="event-pages" aria-label="Event pages">
    {tabs.map(([href, label]) => {
      const active = path === href || (href !== '/events' && path.startsWith(href + '/'));
      return <WorkspaceLink key={href} href={href} aria-current={active ? 'page' : undefined}>{label}</WorkspaceLink>;
    })}
  </nav>;
}
