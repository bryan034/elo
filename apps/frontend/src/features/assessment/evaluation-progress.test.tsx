import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EvaluationHandoff, EvaluationLeftOutNotice, EvaluationProcessing } from './evaluation-progress';
import type { Comparison } from './comparison';
import type { Evaluation } from '@/features/roadmap/types';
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

it('shows a failed evaluation task without a retry button', () => {
 const tasks = [{ id: 'compare', label: 'Compare your skills with your goal', status: 'failed' }];
 const current = {
  version: 1, operation: { id: 'op', status: 'failed', error: { code: 'model_output', message: 'x' }, tasks }, result: null, stale: false, ready: true, issues: [], blocked_by: null,
  tasks,
 } as unknown as CurrentEvaluation;
 render(<EvaluationProcessing comparison={{ current }} title="Evaluating skills" footer={null}/>);
 expect(screen.getByText('Compare your skills with your goal')).toBeVisible();
 expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
});

it('keeps a failsafe retry only when no skill could be compared at all', () => {
 const compare = vi.fn();
 const current = { version: 1, operation: { id: 'op', status: 'failed', error: { code: 'model_output', detail: 'x' }, tasks: [] }, result: null, stale: false, ready: true, issues: [], blocked_by: 'retry_required', tasks: [] } as unknown as CurrentEvaluation;
 const comparison = { phase: 'blocked', current, error: '', busy: false, compare, retry: vi.fn() } as unknown as Comparison;
 const view = render(<EvaluationHandoff comparison={comparison} title="Evaluating skills" footer={null}/>);
 expect(screen.getByRole('alert')).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Retry evaluation: Compare your skills with your goal' }));
 expect(compare).toHaveBeenCalledOnce();
 view.rerender(<EvaluationHandoff comparison={{ ...comparison, current: { ...current, blocked_by: 'model_quota' } } as Comparison} title="Evaluating skills" footer={null}/>);
 expect(screen.queryByRole('button')).toBeNull();
});

it('opens the left-out popup once for a finished evaluation and remembers the dismissal', () => {
 localStorage.clear();
 const result = { id: 'eval-1', unretrieved: [{ title: 'Goal skills not compared', items: ['Kubernetes'] }] } as unknown as Evaluation;
 const view = render(<EvaluationLeftOutNotice comparison={{ phase: 'current', result }}/>);
 expect(screen.getByRole('dialog')).toHaveTextContent('Kubernetes');
 const dialog = screen.getByRole('dialog', { name: 'Pip was unable to score these skills!' });
 expect(dialog).toHaveAccessibleDescription('Not enough information was given in your CV for Pip to evaluate these skills! Review them yourself for Pip to assess and provide a score!');
 fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
 expect(screen.queryByRole('dialog')).toBeNull();
 view.unmount();
 render(<EvaluationLeftOutNotice comparison={{ phase: 'current', result }}/>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('waits until the evaluation has finished before opening the left-out popup', () => {
 localStorage.clear();
 const result = { id: 'eval-2', unretrieved: [{ title: 'Skills not scored', items: ['Go'] }] } as unknown as Evaluation;
 render(<EvaluationLeftOutNotice comparison={{ phase: 'updating', result }}/>);
 expect(screen.queryByRole('dialog')).toBeNull();
});
