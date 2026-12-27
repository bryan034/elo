import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { WorkspacePip } from '@/components/layout/workspace-pip';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { JobApplicationCheck } from '@/features/jobs/application-check';
import { PremiumDialog } from '@/components/ui/premium-dialog';
import { featureFlags } from '@/lib/feature-flags';
import { TourProvider } from '@/features/tour/tour-provider';
import { AnalyticsLoader } from '@/features/analytics/analytics-loader';
import { NOINDEX_ROBOTS } from '@/lib/site';
import '@/styles/pip-chat.css';
import '@/styles/processing.css';

export const metadata: Metadata = {
 robots: NOINDEX_ROBOTS,
};

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
 return <WorkspaceShell><WorkspaceGuard inShell><TourProvider><AnalyticsLoader/><WorkspacePip/>{children}{featureFlags.jobs && <JobApplicationCheck/>}<PremiumDialog/></TourProvider></WorkspaceGuard></WorkspaceShell>;
}
