import { featureFlags } from './feature-flags';

const prefix = '/events/community/';
const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export const isCommunityEventId = (id: unknown): id is string => typeof id === 'string' && idPattern.test(id);
export const communityPath = (id: string) => prefix + encodeURIComponent(id);

export function eventInvitation(id: unknown) {
  if (!featureFlags.eventHosting || !isCommunityEventId(id)) return;
  return { id, href: communityPath(id), query: '?event=' + id };
}

export function invitationFromPath(pathname: string) {
  return pathname.startsWith(prefix) ? eventInvitation(pathname.slice(prefix.length)) : undefined;
}
