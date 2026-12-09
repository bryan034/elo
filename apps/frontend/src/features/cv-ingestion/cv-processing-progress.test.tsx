import {fireEvent, render, screen, within} from '@testing-library/react';
import {expect, it, vi} from 'vitest';
import {CvProcessingProgress} from './cv-processing-progress';
import type {CvSummary} from './types';
import {savedCv} from '../../../tests/fixtures/cv';

const extracting: CvSummary = {...savedCv(), status: 'processing', tasks: [
 {id: 'read_file', label: 'Read your saved file', status: 'done'},
 {id: 'extract', label: 'Identify your experience and skills', status: 'running', detail: 'Refining the response…'},
 {id: 'check', label: 'Check facts against your CV', status: 'pending'},
 {id: 'save', label: 'Save your CV review', status: 'pending'},
]};

it('shows the backend checklist and updates its current step when the saved status changes', () => {
 const view = render(<CvProcessingProgress cv={extracting}/>);
 const checklist = screen.getByRole('list', {name: 'Preparing your review tasks'});
 expect(within(checklist).getAllByRole('listitem')).toHaveLength(4);
 expect(screen.getByRole('status')).toHaveTextContent('Step 2 of 4: Identify your experience and skills');
 expect(screen.getByText('Refining the response…')).toBeVisible();
 expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
 expect(document.querySelector('.pip-working')).toBeInTheDocument();
 view.rerender(<CvProcessingProgress cv={{...extracting, tasks: extracting.tasks?.map(task =>
  task.id === 'extract' ? {...task, status: 'done', detail: null} :
  task.id === 'check' ? {...task, status: 'running'} : task
 )}}/>);
 expect(screen.getByRole('status')).toHaveTextContent('Step 3 of 4: Check facts against your CV');
 expect(screen.queryByText('Refining the response…')).not.toBeInTheDocument();
});

it('waits for task updates when a queued CV has no saved tasks yet', () => {
 render(<CvProcessingProgress cv={{...extracting, status: 'queued', tasks: []}} destination="skills-profile"/>);
 expect(screen.getByRole('status')).toHaveTextContent('Waiting for task updates.');
 expect(screen.queryByText(/You can leave this page/)).not.toBeInTheDocument();
});

it('preserves the task checklist and uses static Pip on failure', () => {
 const failed: CvSummary = {...extracting, status: 'failed',
  error: {code: 'extraction_failed', message: 'Retry this saved upload.', retryable: true},
  tasks: extracting.tasks?.map(task => task.id === 'extract' ? {...task, status: 'failed', detail: null} : task),
 };
 const onRetry = vi.fn();
 const {container} = render(<CvProcessingProgress cv={failed} retry={{onRetry}}/>);
 expect(screen.getByRole('status')).toHaveTextContent('A task failed.');
 expect(screen.getByText('Retry this saved upload.')).toBeVisible();
 fireEvent.click(screen.getByRole('button', {name: 'Retry: Identify your experience and skills'}));
 expect(onRetry).toHaveBeenCalledOnce();
 expect(screen.getAllByRole('button', {name: /^Retry/})).toHaveLength(1);
 expect(container.querySelector('.pip-working img')).toHaveAttribute('src', '/brand/pip-the-sprout.svg');
});

it('adds a failed step to retry when a failed CV has no saved tasks', () => {
 const onRetry = vi.fn();
 render(<CvProcessingProgress cv={{...extracting, status: 'failed', tasks: []}} retry={{onRetry}}/>);
 fireEvent.click(screen.getByRole('button', {name: 'Retry: Process your CV'}));
 expect(onRetry).toHaveBeenCalledOnce();
});
