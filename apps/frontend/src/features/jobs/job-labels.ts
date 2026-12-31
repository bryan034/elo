import { JobsError, type ApplicationStatus } from '@/lib/api/jobs';
import { errorText } from '@/lib/errors';

export const jobTypes = {
  internship: 'Internship', graduate: 'Graduate programme', full_time: 'Full-time',
  part_time: 'Part-time', contract: 'Contract', temporary: 'Temporary', unknown: 'Not stated'
};
export const workplaces = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote', unknown: 'Not stated' };
export const industries: Record<string, string> = {
  artificial_intelligence: 'Artificial intelligence', consumer_internet: 'Consumer internet', crypto: 'Crypto',
  financial_services: 'Financial services', fintech: 'Fintech', gaming: 'Gaming', logistics: 'Logistics', technology: 'Technology'
};
export const statuses: Record<ApplicationStatus, string> = {
  saved: 'Saved', applied: 'Applied', interviewing: 'Interview', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn'
};
export const providers: Record<string, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' };

export function explain(error: unknown) {
  if (error instanceof JobsError && error.status === 409 && error.code !== 'stale_version') return error.message;
  return errorText(error, 'Jobs are unavailable right now. Try again later.');
}

export function employerLink(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href;
  } catch {}
}

export function closed(deadline?: string | null) {
  return !!deadline && new Date(deadline).getTime() <= Date.now();
}
