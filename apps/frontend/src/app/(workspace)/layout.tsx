import type { ReactNode } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { JobApplicationCheck } from '@/features/jobs/application-check';
import { AutoEvaluation } from '@/features/assessment/auto-evaluation';
import { PremiumDialog } from '@/components/ui/premium-dialog';
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
 return <WorkspaceShell><WorkspaceGuard inShell><AutoEvaluation/>{children}<JobApplicationCheck/><PremiumDialog/></WorkspaceGuard></WorkspaceShell>;
}
