import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EvidenceProposals } from './evidence-proposals';

const { roadmapApi } = vi.hoisted(() => ({ roadmapApi: vi.fn() }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi }));

it('submits the displayed proposal after an earlier save failed and was dismissed', async () => {
  const view = { version: 3, declarations_version: 4, items: [
    { id: 'one', name: 'SQL', description: 'Wrote a query.', proposal_hash: 'hash1' },
    { id: 'two', name: 'Python', description: 'Parsed a table.', proposal_hash: 'hash2' }
  ] };
  roadmapApi.mockResolvedValueOnce(view).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({}).mockResolvedValueOnce({...view, items: []});
  render(<EvidenceProposals token="synthetic" version={3} onSaved={vi.fn()} />);
  fireEvent.click(await screen.findByText('Add to Skills Profile'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Not now'));
  await screen.findByText('Python');
  fireEvent.click(screen.getByText('Add to Skills Profile'));
  await waitFor(() => expect(roadmapApi).toHaveBeenCalledTimes(4));
  const calls = roadmapApi.mock.calls.filter(([path]) => path.endsWith('/confirm'));
  expect(calls[0][2].mutation_id).not.toBe(calls[1][2].mutation_id);
  expect(calls.map(([path, , body]) => [path, body.proposal_hash])).toEqual([
    ['/planner/evidence-proposals/one/confirm', 'hash1'],
    ['/planner/evidence-proposals/two/confirm', 'hash2']
  ]);
});
