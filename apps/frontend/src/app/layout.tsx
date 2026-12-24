import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { SecurityNonceProvider } from '@/components/security-nonce';
import '../styles/globals.css';
import '../styles/career-briefing.css';
import '../styles/elo-theme.css';
import '../styles/access.css';
import '../styles/pip-chat.css';
import '../styles/processing.css';
import '../styles/phone-workspace.css';
import { ProfileProvider } from '@/features/profile/profile-provider';
import { parseThemePreference, themeBootScript, themeCookie } from '@/lib/theme';
import { motionCookie, parseMotion } from '@/lib/motion';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';

export const metadata: Metadata = {
 metadataBase: new URL(SITE_URL),
 title: {
  default: `${SITE_NAME} · ${SITE_TITLE}`,
  template: `%s · ${SITE_NAME}`,
 },
 description: SITE_DESCRIPTION,
 applicationName: SITE_NAME,
 icons: { icon: { url: '/brand/elo-app-icon.svg', type: 'image/svg+xml', sizes: 'any' } },
};
export default async function RootLayout({ children }: { children: ReactNode }) {
 const nonce = (await headers()).get('x-nonce') || '';
 const jar = await cookies();
 const preference = parseThemePreference(jar.get(themeCookie)?.value);
 const motion = parseMotion(jar.get(motionCookie)?.value);
 return <html lang="en" data-theme={preference === 'dark' ? 'dark' : 'light'} data-theme-preference={preference} data-motion={motion === 'reduce' ? 'reduce' : undefined} suppressHydrationWarning><head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head><body><SecurityNonceProvider nonce={nonce}><ProfileProvider>{children}</ProfileProvider></SecurityNonceProvider></body></html>;
}
