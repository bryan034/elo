import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EvaluationHandoff } from '@/features/assessment/evaluation-progress';
import type { Comparison } from '@/features/assessment/comparison';
import { ProcessingCard } from './processing-card';

it('counts finished steps and clears the busy state on completion', () => {
 const first = { id: 'a', label: 'Read', status: 'done' as const };
 const second = { id: 'b', label: 'Compare', status: 'running' as const };
 const card = render(<ProcessingCard title="Checking skills" tasks={[first, second]}/>);
 expect(screen.getByRole('progressbar')).toHaveAttribute('value', '1');
 expect(screen.getByRole('region')).toHaveAttribute('aria-busy', 'true');
 card.rerender(<ProcessingCard title="Checking skills" tasks={[first, { ...second, status: 'done' }]}/>);
 expect(screen.getByRole('region')).toHaveAttribute('aria-busy', 'false');
 expect(screen.getByRole('progressbar')).toHaveAttribute('value', '2');
 expect(screen.getByRole('status')).toHaveTextContent('All tasks done');
});

it('checks capacity without re-submitting a paused evaluation', () => {
 const retry = vi.fn(), compare = vi.fn();
 const comparison = { phase: 'blocked', current: { blocked_by: 'model_quota' }, retry, compare } as unknown as Comparison;
 render(<EvaluationHandoff comparison={comparison} title="Evaluating" footer={null}/>);
 expect(screen.getByText('Evaluation paused')).toBeVisible();
 expect(screen.queryByText(/in progress/)).toBeNull();
 fireEvent.click(screen.getByRole('button', { name: 'Check availability' }));
 expect(retry).toHaveBeenCalledOnce();
 expect(compare).not.toHaveBeenCalled();
});
