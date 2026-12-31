import { afterEach, expect, test, vi } from 'vitest';
import { eventInvitation, invitationFromPath } from '@/lib/event-links';
import { clearPendingTour, markTourPending, pendingTour } from './tour-storage';

vi.mock('@/lib/feature-flags', () => ({ featureFlags: { eventHosting: true } }));

const id = '59c4887b-8535-4fa8-a3a7-1915d3e184c3';
const path = '/events/community/' + id;

afterEach(() => {
 clearPendingTour();
 history.replaceState(null, '', '/');
});

test('the first tour remembers only the event ID for the invited account', () => {
 history.replaceState(null, '', '/onboarding?event=' + id + '&extra=private');
 markTourPending('invited');
 expect(sessionStorage.getItem('elo.tour')).not.toContain('private');
 expect(pendingTour('other')).toBeUndefined();
 expect(pendingTour('invited')?.destination).toBe(path);
 clearPendingTour();
 expect(pendingTour('invited')).toBeUndefined();
});

test('a shared link can return only to a member event in this workspace', () => {
 expect(invitationFromPath(path)?.query).toBe('?event=' + id);
 expect(invitationFromPath('/events/hosting/' + id + '/edit')).toBeUndefined();
 for (const target of [path, '//example.test', 'https://example.test/' + id, id + '?next=/jobs', id + '/edit']) {
  expect(eventInvitation(target)).toBeUndefined();
  sessionStorage.setItem('elo.tour', JSON.stringify({ account: 'invited', event: target }));
  expect(pendingTour('invited')?.destination).toBeUndefined();
 }
});

test('an existing tour without an event keeps the usual destination', () => {
 sessionStorage.setItem('elo.tour', JSON.stringify({ account: 'member', source: 'first-run' }));
 expect(pendingTour('member')).toEqual({ destination: undefined });
});
