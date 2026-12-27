import type { Metadata } from 'next';
import { PasswordRecovery } from '@/features/auth/password-recovery';
import { NOINDEX_ROBOTS } from '@/lib/site';

export const metadata: Metadata = {
 title: 'Reset password',
 robots: NOINDEX_ROBOTS,
};

export default function Page() { return <PasswordRecovery/>; }
