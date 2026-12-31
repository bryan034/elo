import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizePath, sanitizePayload, sanitizeReferrer, sanitizeText, WORKSPACE_ROUTES } from './sanitize';

const origin = window.location.origin;

describe('analytics sanitizer', () => {
 it.each([
  ['/cv/0123456789abcdef01234567?cv=secret#part', '/cv/:id'],
  ['/roadmap/3f2504e0-4f89-41d3-9a0c-0305e82c3301/week/12', '/roadmap/:id/week/:id'],
  ['/chats-socials/QmFzZTY0VG9rZW4xMjM0NTY', '/chats-socials/:id'],
  ['/profile/someone%40example.com', '/profile/:id'],
  [`${origin}/career-goal/job-description?new=1`, '/career-goal/job-description'],
  ['/profile/buy-week', '/profile/buy-week'],
 ])('reduces %s to a path without identifiers', (input, expected) => {
  expect(sanitizePath(input)).toBe(expected);
 });

 it('keeps only the origin of an external referrer', () => {
  expect(sanitizeReferrer('https://search.example/results?q=private')).toBe('https://search.example');
  expect(sanitizeReferrer(`${origin}/cv/12345?token=x`)).toBe('/cv/:id');
  expect(sanitizeReferrer('')).toBe('');
 });

 it('redacts personal data and identifiers from free text but keeps bundle positions', () => {
  const text = sanitizeText([
   'Failed for someone@example.com, phone 91234567, account 0123456789abcdef01234567',
   'GET https://elo.example/api/v1/cv/987654?token=abc failed at /roadmap/44#x',
   'at save (https://elo.example/_next/static/chunks/app/(workspace)/cv/page-1a2b3c4d5e.js:1:23456)',
  ].join('\n'), 2000);
  expect(text).toBe([
   'Failed for [email], phone [number], account :id',
   'GET https://elo.example/api/v1/cv/:id failed at /roadmap/:id',
   'at save (https://elo.example/_next/static/chunks/app/(workspace)/cv/page-1a2b3c4d5e.js:1:23456)',
  ].join('\n'));
  expect(sanitizeText('x'.repeat(900), 300)).toHaveLength(300);
 });

 it.each([
  ['pageview', {}],
  ['event', { name: 'Open profile for Sam Tan', data: { label: 'mail sam@example.com 123456', seconds: 12000 } }],
  ['performance', { lcp: 1200, cls: 0.01 }],
  ['error', { name: 'TypeError', message: 'Sam Tan sam@example.com', stack: 'at /cv/123456' }],
 ])('scrubs a %s payload', (type, extra) => {
  const clean = sanitizePayload({
   website: 'site', id: 'account-1', title: 'Sam Tan | elo', url: `${origin}/cv/123456?q=1`,
   referrer: 'https://mail.example/inbox/7', ...extra,
  }, ['Sam Tan'])!;
  expect(clean).toMatchObject({ website: 'site', url: '/cv/:id', title: '/cv/:id', referrer: 'https://mail.example' });
  expect(clean).not.toHaveProperty('id');
  expect(JSON.stringify(clean)).not.toMatch(/Sam Tan|sam@|123456/);
  if (type === 'event') expect(clean.data).toMatchObject({ seconds: 12000 });
  if (type === 'performance') expect(clean.lcp).toBe(1200);
 });

 it.each(['/', '/login', '/register', '/forgot-password', '/onboarding', '/privacy'])('drops anything from %s', path => {
  expect(sanitizePayload({ url: `${origin}${path}` })).toBeNull();
 });

 it('covers every workspace route', () => {
  const folders = readdirSync(resolve(process.cwd(), 'src/app/(workspace)'), { withFileTypes: true })
   .filter(entry => entry.isDirectory()).map(entry => entry.name);
  expect([...WORKSPACE_ROUTES].sort()).toEqual(folders.sort());
 });

 it('keeps event activity and event referrers out of analytics during the pilot', () => {
  const event = origin + '/events/community/3f2504e0-4f89-41d3-9a0c-0305e82c3301?room=private';
  expect(sanitizePayload({ url: event, title: 'Private workshop' })).toBeNull();
  expect(sanitizePayload({ url: '/events/hosting/new' })).toBeNull();
  expect(sanitizePayload({ url: '/calendar', referrer: event })).toEqual({ url: '/calendar', referrer: '' });
 });
});
