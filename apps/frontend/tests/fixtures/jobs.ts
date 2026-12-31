import type { Application, Posting, TestPosting } from '../../src/lib/api/jobs';

export const listing: Posting = {
  id: 'a'.repeat(32), title: 'Payments analyst', company: 'Sample Bank', industry: 'fintech', location: 'Singapore',
  department: 'Payments', job_type: 'full_time', workplace: 'hybrid', posted_at: '2026-12-21T00:00:00Z',
  posted_at_estimated: false, application_deadline: null, excerpt: 'Use SQL to understand payments.',
  matched_skills: ['SQL'], provider: 'greenhouse', status: 'open',
  listing_url: 'https://jobs.example.test/analyst', apply_url: 'https://jobs.example.test/analyst/apply'
};

export const example: TestPosting = {
  id: 'b'.repeat(32), title: 'Data analyst intern', company: 'Orchard Labs (test employer)', location: 'Singapore',
  job_type: 'internship', scenario: 'receipt', application_deadline: null, excerpt: 'Prepare a weekly travel report.'
};

export function saved(role: Posting | TestPosting = listing): Application {
  const at = '2026-12-29T06:30:00Z';
  const live = 'apply_url' in role;
  return {
    id: (live ? 'c' : 'd').repeat(32), posting_id: role.id, version: 1, status: 'saved', posting_status: 'unknown',
    source: live ? 'listing' : 'test', created_at: at, updated_at: at,
    snapshot: { title: role.title, company: role.company, location: role.location, job_type: role.job_type,
      listing_url: live ? role.listing_url : '', apply_url: live ? role.apply_url : '' },
    history: [{ status: 'saved', at }]
  };
}

export function delivered(state: 'received' | 'uncertain' | 'failed'): Application {
  const item = saved(example);
  const at = '2026-12-29T06:32:00Z';
  return {
    ...item, version: 3, updated_at: at,
    status: state === 'received' ? 'applied' : 'saved', applied_at: state === 'received' ? '2026-12-29' : null,
    history: state === 'received' ? [...item.history, { status: 'applied', at }] : item.history,
    delivery: { state, recorded_at: at, receipt_id: state === 'received' ? 'test-' + '1'.repeat(32) : null }
  };
}
