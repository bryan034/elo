import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { blankDraft, type TaskDraft } from './task-form';
import { TimingBar } from './task-timing';

function Bar({ start = '09:00', minutes = 60 }: { start?: string; minutes?: number }) {
 const [draft, setDraft] = useState<TaskDraft>({ ...blankDraft('2030-01-09', start), minutes });
 return <>
  <TimingBar fullScreen={{ on: false, toggle: () => undefined }} lead="New task" draft={draft} others={[]} days={['2030-01-09', '2030-01-10']} startDay={0} defaultTime="09:00" locked={false}
   onChange={patch => setDraft(current => ({ ...current, ...patch }))} onClose={() => undefined} />
  <p data-testid="saved">{draft.time}|{draft.minutes}|{draft.date}</p>
 </>;
}

it('changes the duration when the end time is typed and keeps it when the start moves', () => {
 render(<Bar />);
 expect(screen.getByRole('group', { name: 'Time: 9:00 AM to 10:00 AM' })).toBeVisible();
 fireEvent.change(screen.getByLabelText('End minute'), { target: { value: '45' } });
 expect(screen.getByTestId('saved')).toHaveTextContent('09:00|105|');
 fireEvent.change(screen.getByLabelText('Start hour'), { target: { value: '2' } });
 expect(screen.getByTestId('saved')).toHaveTextContent('02:00|105|');
 expect(screen.getByRole('group', { name: 'Time: 2:00 AM to 3:45 AM' })).toBeVisible();
});

it('shows an end date once the task runs past midnight and rejects an end that makes it too long', () => {
 render(<Bar start="23:30" />);
 expect(screen.getByRole('button', { name: 'End date: Thu, 10 Jan. Change end date' })).toBeVisible();
 expect(screen.getByRole('group', { name: 'Time: 11:30 PM to 12:30 AM' })).toBeVisible();
 fireEvent.change(screen.getByLabelText('End hour'), { target: { value: '9' } });
 expect(screen.getByRole('alert')).toHaveTextContent('A task needs to last from 5 minutes to 8 hours.');
 expect(screen.getByTestId('saved')).toHaveTextContent('23:30|60|');
 fireEvent.blur(screen.getByLabelText('End hour'));
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('closes a panel on an outside click or its own button and keeps the last change', () => {
 render(<Bar />);
 const duration = screen.getByRole('button', { name: /^Duration:/ });
 fireEvent.click(duration);
 fireEvent.click(screen.getByRole('radio', { name: '45' }));
 fireEvent.pointerDown(document.body);
 expect(screen.queryByRole('radiogroup', { name: 'Duration in minutes' })).not.toBeInTheDocument();
 expect(screen.getByTestId('saved')).toHaveTextContent('09:00|45|');
 fireEvent.click(screen.getByRole('button', { name: /^Duration:/ }));
 expect(screen.getByRole('radiogroup', { name: 'Duration in minutes' })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: /^Duration:/ }));
 expect(screen.queryByRole('radiogroup', { name: 'Duration in minutes' })).not.toBeInTheDocument();
});
