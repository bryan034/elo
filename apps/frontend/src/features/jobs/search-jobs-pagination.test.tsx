import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SearchJobs } from './search-jobs';

const { searchJobs } = vi.hoisted(() => ({ searchJobs: vi.fn() }));
vi.mock('@/features/profile/profile-provider', () => ({
  useProfile: () => ({ token: 'synthetic', account: { id: 'synthetic', account_type: 'premium' } })
}));
vi.mock('@/lib/api/workspace-summary', () => ({
  loadGoal: vi.fn(), useSection: () => ({state: {status: 'unavailable'}})
}));
vi.mock('@/lib/api/jobs', () => ({
  searchJobs, JobsError: class extends Error {},
  listApplications: async () => [], readJobFilters: async () => ({workplaces:[], companies:[], industries:[], job_types:[]}), externalSearches: async () => []
}));
vi.mock('@/features/jobs/application-check', () => ({
  APPLICATION_RECORDED: 'test', noteApplyVisit: vi.fn()
}));

it('permits loading another page after replacing a search with pagination in flight', async () => {
  let complete!: (value: object) => void;
  const pending = new Promise(resolve => { complete = resolve; });
  const job = { id:'one', title:'Developer', provider:'greenhouse', company:'Example',
    job_type:'full_time', workplace:'hybrid', industry:'technology', location:'Singapore',
    posted_at_estimated:true, listing_url:'https://example.test/job', apply_url:'https://example.test/apply' };
  const first = { items: [job], total: 10, next_cursor: 'page-2' };
  searchJobs.mockResolvedValueOnce(first).mockReturnValueOnce(pending).mockResolvedValueOnce({...first, items:[{...job, id:'two', title:'Analyst'}], next_cursor: 'new-2'});
  render(<SearchJobs />);
  const box = screen.getByLabelText('Job title or keywords');
  fireEvent.change(box, {target:{value:'Developer'}});
  fireEvent.click(screen.getByRole('button', {name:'Find jobs'}));
  fireEvent.click(await screen.findByRole('button', {name:'Show more jobs'}));
  fireEvent.change(box, {target:{value:'Analyst'}});
  fireEvent.click(screen.getByRole('button', {name:'Find jobs'}));
  await waitFor(() => expect(searchJobs).toHaveBeenCalledTimes(3));
  await act(async () => {complete({...first, next_cursor: null}); await pending;});
  expect(searchJobs.mock.calls[1][2].aborted).toBe(true);
  expect(searchJobs.mock.calls[2][1].q).toBe('Analyst');
  await screen.findByRole('heading', { name:'Analyst' });
  const more = screen.getByRole('button', { name: 'Show more jobs' });
  expect(more).toBeEnabled();
  searchJobs.mockResolvedValueOnce({...first, items: [], next_cursor: null});
  await act(async () => { fireEvent.click(more); });
  expect(searchJobs.mock.calls[3][1]).toMatchObject({ q: 'Analyst', cursor: 'new-2' });
});
