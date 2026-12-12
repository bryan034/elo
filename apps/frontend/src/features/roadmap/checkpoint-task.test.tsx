import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TaskList, type ViewContext } from './day-list';
import type { Session } from './types';

const session = (overrides: Partial<Session> = {}): Session => ({ id: 's1', task_id: 't1', title: 'Ship the capstone API', instructions: '', completion_criterion: '', date: '2030-01-10', start_time: '09:00', duration_minutes: 60, status: 'scheduled', missed: false, origin: 'generated', milestone_key: 'm1', skills: [], ...overrides });
const context = { actions: {}, frozen: false } as unknown as ViewContext;

it('tags a capstone checkpoint task in the day list', () => {
 render(<TaskList items={[session({ checkpoint_key: 'capstone' })]} context={context} editor={null} />);
 expect(screen.getByText('Checkpoint').closest('.rv-cp-tag')!.querySelector('svg.rv-star')).toBeInTheDocument();
});

it('leaves an ordinary task untagged', () => {
 render(<TaskList items={[session()]} context={context} editor={null} />);
 expect(screen.queryByText('Checkpoint')).not.toBeInTheDocument();
});
