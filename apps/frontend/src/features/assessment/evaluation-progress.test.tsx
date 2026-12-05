import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { EvaluationProcessing } from './evaluation-progress';
import type { CurrentEvaluation } from '@/lib/api/assessment';

it('shows a loading task before the first comparison read', () => {
 render(<EvaluationProcessing comparison={{ phase: 'loading', current: null }} title="Evaluating skills" footer={null}/>);
 expect(screen.getByText('Checking your skills evaluation')).toBeVisible();
});

it('renders the evidence task and dependency detail from the comparison response', () => {
 const current: CurrentEvaluation = {
  version: 0, operation: null, result: null, stale: false, ready: true, issues: [], blocked_by: 'research_pending',
  tasks: [{ id: 'evidence', label: 'Gather your evidence', status: 'running', detail: 'Waiting for your Career Goal research' }],
 };
 render(<EvaluationProcessing comparison={{ phase: 'updating', current }} title="Evaluating skills" footer={null}/>);
 expect(screen.getByText('Gather your evidence')).toHaveAttribute('class', 'task-text');
 expect(screen.getByText('Waiting for your Career Goal research')).toBeVisible();
 expect(screen.queryByText('Checking your skills evaluation')).not.toBeInTheDocument();
});
