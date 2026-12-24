import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { NOINDEX_ROBOTS } from '@/lib/site';

export const metadata: Metadata = {
 robots: NOINDEX_ROBOTS,
};

export default function SetupLayout({ children }: { children: ReactNode }) {
  return <WorkspaceGuard>{children}</WorkspaceGuard>;
}
