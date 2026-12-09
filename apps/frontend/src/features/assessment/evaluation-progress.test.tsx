import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EvaluationProcessing } from './evaluation-progress';
import type { CurrentEvaluation } from '@/lib/api/assessment';

it('renders the evidence task and dependency detail from the comparison response', () => {
 const current: CurrentEvaluation = {
  version: 0, operation: null, result: null, stale: false, ready: true, issues: [], blocked_by: 'research_pending',
  tasks: [{ id: 'evidence', label: 'Gather your evidence', status: 'running', detail: 'Waiting for your Career Goal research' }],
 };
 render(<EvaluationProcessing comparison={{ current }} title="Evaluating skills" footer={null}/>);
 expect(screen.getByText('Gather your evidence')).toHaveAttribute('class', 'task-text');
 expect(screen.getByText('Waiting for your Career Goal research')).toBeVisible();
});

it('retries a failed evaluation task through the comparison and keeps it disabled while busy', () => {
 const compare = vi.fn();
 const tasks = [{ id: 'compare', label: 'Compare your skills with your goal', status: 'failed' }];
 const current = {
  version: 1, operation: { id: 'op', status: 'failed', error: { code: 'model_failed', message: 'x' }, tasks }, result: null, stale: false, ready: true, issues: [], blocked_by: null,
  tasks,
 } as unknown as CurrentEvaluation;
 const view = render(<EvaluationProcessing comparison={{ current, compare, busy: false }} title="Evaluating skills" footer={null}/>);
 fireEvent.click(screen.getByRole('button', { name: 'Retry: Compare your skills with your goal' }));
 expect(compare).toHaveBeenCalledOnce();
 view.rerender(<EvaluationProcessing comparison={{ current, compare, busy: true }} title="Evaluating skills" footer={null}/>);
 expect(screen.getByRole('button', { name: 'Retry: Compare your skills with your goal' })).toBeDisabled();
});
