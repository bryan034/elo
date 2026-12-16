import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { SecurityNonceProvider } from '@/components/security-nonce';
import '../styles/globals.css';
import '../styles/career-briefing.css';
import '../styles/elo-theme.css';
import '../styles/access.css';
import '../styles/pip-chat.css';
import '../styles/processing.css';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { parseTheme, themeCookie } from '@/lib/theme';
import { motionCookie, parseMotion } from '@/lib/motion';
export const metadata = { title: 'elo · Your career copilot', description: 'Build your background and work towards your next career move.', icons: { icon: { url: '/brand/elo-app-icon.svg', type: 'image/svg+xml', sizes: 'any' } } };
export default async function RootLayout({ children }: { children: ReactNode }) {
 const nonce = (await headers()).get('x-nonce') || '';
 const jar = await cookies();
 const theme = parseTheme(jar.get(themeCookie)?.value);
 const motion = parseMotion(jar.get(motionCookie)?.value);
 return <html lang="en" data-theme={theme} data-motion={motion === 'reduce' ? 'reduce' : undefined}><body><SecurityNonceProvider nonce={nonce}><ProfileProvider>{children}</ProfileProvider></SecurityNonceProvider></body></html>;
}
