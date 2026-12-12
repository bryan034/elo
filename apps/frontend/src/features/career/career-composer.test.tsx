import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CareerComposer } from './career-composer';

it('keeps newlines and input composition separate from sending a message', () => {
 const send = vi.fn();
 const ref = createRef<HTMLTextAreaElement>();
 render(<CareerComposer message="Tell me more" onChange={vi.fn()} onSend={send} canSend placeholder="Ask Pip" inputRef={ref}/>);
 const box = screen.getByRole('textbox', { name: 'Message Pip' });
 expect(ref.current).toBe(box);
 expect(box).toHaveAttribute('maxlength', '600');
 expect(fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })).toBe(true);
 expect(fireEvent.keyDown(box, { key: 'Enter', isComposing: true })).toBe(true);
 expect(send).not.toHaveBeenCalled();
 expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);
 expect(send).toHaveBeenCalledTimes(1);
});

it('applies the same send restrictions to Enter and the button while allowing edits', () => {
 const send = vi.fn();
 const change = vi.fn();
 render(<CareerComposer message="A draft" onChange={change} onSend={send} canSend={false} placeholder="Ask Pip"/>);
 const box = screen.getByRole('textbox');
 fireEvent.change(box, { target: { value: 'Revised' } });
 expect(change).toHaveBeenCalledWith('Revised');
 fireEvent.keyDown(box, { key: 'Enter' });
 expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
 expect(send).not.toHaveBeenCalled();
});
