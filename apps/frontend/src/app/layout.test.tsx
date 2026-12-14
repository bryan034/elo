import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

let cookieTheme: string | undefined;
vi.mock('next/headers', () => ({
 headers: async () => new Headers({ 'x-nonce': 'synthetic' }),
 cookies: async () => ({ get: (name: string) => (name === 'elo-theme' && cookieTheme ? { name, value: cookieTheme } : undefined) }),
}));
vi.mock('@/features/profile/profile-provider', () => ({ ProfileProvider: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/security-nonce', () => ({ SecurityNonceProvider: ({ children }: { children: unknown }) => children }));
vi.mock('../styles/globals.css', () => ({}));
vi.mock('../styles/career-briefing.css', () => ({}));
vi.mock('../styles/elo-theme.css', () => ({}));
vi.mock('../styles/pip-chat.css', () => ({}));
vi.mock('../styles/processing.css', () => ({}));

async function renderedTheme() {
 const { default: RootLayout } = await import('./layout');
 const html = (await RootLayout({ children: null })) as ReactElement<{ 'data-theme': string }>;
 return html.props['data-theme'];
}

beforeEach(() => { cookieTheme = undefined; });

it('lets the layout account for device safe areas at the initial scale', async () => {
 const { viewport } = await import('./layout');
 expect(viewport).toEqual({ width: 'device-width', initialScale: 1, viewportFit: 'cover' });
});

it('server-renders the light theme by default so the first paint does not flash', async () => {
 expect(await renderedTheme()).toBe('light');
});

it('server-renders the saved dark theme on the document element', async () => {
 cookieTheme = 'dark';
 expect(await renderedTheme()).toBe('dark');
});

it('ignores an unknown saved theme', async () => {
 cookieTheme = 'neon';
 expect(await renderedTheme()).toBe('light');
});
