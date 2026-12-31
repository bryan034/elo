import type { ReactNode } from 'react';
import { CareerSessionProvider } from '@/features/career/career-session';

export const metadata = { title: 'Career Goal' };

export default function CareerLayout({ children }: { children: ReactNode }) {
 return <CareerSessionProvider>{children}</CareerSessionProvider>;
}
