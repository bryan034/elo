import type { ReactNode } from 'react';
import type { Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { SecurityNonceProvider } from '@/components/security-nonce';
import '../styles/globals.css';
import '../styles/career-briefing.css';
import '../styles/elo-theme.css';
import '../styles/pip-chat.css';
import '../styles/processing.css';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { parseTheme, themeCookie } from '@/lib/theme';
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
export const metadata = { title: 'elo · Your career copilot', description: 'Build your background and work towards your next career move.', icons: { icon: { url: '/brand/elo-app-icon.svg', type: 'image/svg+xml', sizes: 'any' } } };
export default async function RootLayout({ children }: { children: ReactNode }) {
 const nonce = (await headers()).get('x-nonce') || '';
 const theme = parseTheme((await cookies()).get(themeCookie)?.value);
 return <html lang="en" data-theme={theme}><body><SecurityNonceProvider nonce={nonce}><ProfileProvider>{children}</ProfileProvider></SecurityNonceProvider></body></html>;
}
