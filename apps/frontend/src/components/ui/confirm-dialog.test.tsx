import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { useConfirm, type ConfirmOptions } from './confirm-dialog';

const options: ConfirmOptions = { title: 'Delete your career goal?', body: 'This cannot be undone.', confirmLabel: 'Delete goal', cancelLabel: 'Keep goal', tone: 'danger' };

function Harness({ next = options }: { next?: ConfirmOptions }) {
 const { confirm, dialog } = useConfirm();
 const [result, setResult] = useState('idle');
 return <>
  <button onClick={() => void confirm(next).then(value => setResult(value ? 'confirmed' : 'cancelled'))}>Open</button>
  <p data-testid="result">{result}</p>
  {dialog}
 </>;
}

it('is an accessible alert dialog that focuses the safe button for destructive actions', () => {
 render(<Harness />);
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 const dialog = screen.getByRole('alertdialog', { name: 'Delete your career goal?' });
 expect(dialog).toHaveAttribute('aria-modal', 'true');
 expect(dialog).toHaveAccessibleDescription('This cannot be undone.');
 expect(screen.getByRole('button', { name: 'Keep goal' })).toHaveFocus();
});

it('focuses the confirm button for a default tone', () => {
 render(<Harness next={{ ...options, tone: 'default', confirmLabel: 'Replace' }} />);
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 expect(screen.getByRole('button', { name: 'Replace' })).toHaveFocus();
});

it('resolves true on confirm and returns focus to the trigger', async () => {
 render(<Harness />);
 const trigger = screen.getByRole('button', { name: 'Open' });
 trigger.focus();
 fireEvent.click(trigger);
 fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }));
 await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('confirmed'));
 expect(screen.queryByRole('alertdialog')).toBeNull();
 expect(trigger).toHaveFocus();
});

it('resolves false on the cancel button', async () => {
 render(<Harness />);
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 fireEvent.click(screen.getByRole('button', { name: 'Keep goal' }));
 await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('cancelled'));
 expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('resolves false on Escape and on a click outside the card', async () => {
 const { container } = render(<Harness />);
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
 await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('cancelled'));
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 fireEvent.click(screen.getByRole('alertdialog'));
 expect(screen.getByRole('alertdialog')).toBeVisible();
 fireEvent.click(container.ownerDocument.querySelector('.confirm-dialog-veil')!);
 await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
 expect(screen.getByTestId('result')).toHaveTextContent('cancelled');
});

it('keeps Tab and Shift+Tab inside the two buttons', () => {
 render(<Harness />);
 fireEvent.click(screen.getByRole('button', { name: 'Open' }));
 const dialog = screen.getByRole('alertdialog');
 const cancel = screen.getByRole('button', { name: 'Keep goal' });
 const confirm = screen.getByRole('button', { name: 'Delete goal' });
 expect(cancel).toHaveFocus();
 fireEvent.keyDown(dialog, { key: 'Tab' });
 expect(confirm).toHaveFocus();
 fireEvent.keyDown(dialog, { key: 'Tab' });
 expect(cancel).toHaveFocus();
 fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
 expect(confirm).toHaveFocus();
 fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
 expect(cancel).toHaveFocus();
});
