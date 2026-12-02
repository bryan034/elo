import type { ReactNode } from 'react';
import { WorkspacePip } from '@/components/layout/workspace-pip';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { JobApplicationCheck } from '@/features/jobs/application-check';
import { ChangeBanner } from '@/features/assessment/change-banner';
import { PremiumDialog } from '@/components/ui/premium-dialog';
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
 return <WorkspaceShell><WorkspaceGuard inShell><WorkspacePip/><ChangeBanner/>{children}<JobApplicationCheck/><PremiumDialog/></WorkspaceGuard></WorkspaceShell>;
}
