import type { ReactNode } from 'react';
import { WorkspacePip } from '@/components/layout/workspace-pip';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { JobApplicationCheck } from '@/features/jobs/application-check';
import { PremiumDialog } from '@/components/ui/premium-dialog';
import { featureFlags } from '@/lib/feature-flags';
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
 return <WorkspaceShell><WorkspaceGuard inShell><WorkspacePip/>{children}{featureFlags.jobs && <JobApplicationCheck/>}<PremiumDialog/></WorkspaceGuard></WorkspaceShell>;
}
