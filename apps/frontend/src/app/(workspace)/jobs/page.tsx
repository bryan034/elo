import { notFound } from 'next/navigation';
import { SearchJobs } from '@/features/jobs/search-jobs';
import { featureFlags } from '@/lib/feature-flags';

export const metadata = { title: 'Search Jobs' };

export default function JobsPage() { if (!featureFlags.jobs) notFound(); return <SearchJobs/>; }
