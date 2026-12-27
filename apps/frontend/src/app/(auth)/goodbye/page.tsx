import type { Metadata } from 'next';
import { Goodbye } from '@/features/account/goodbye';
import { NOINDEX_ROBOTS } from '@/lib/site';

export const metadata: Metadata = {
 title: 'Account deleted',
 robots: NOINDEX_ROBOTS,
};

export default function Page() { return <Goodbye/>; }
