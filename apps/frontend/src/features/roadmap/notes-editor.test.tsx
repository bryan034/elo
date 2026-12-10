import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NotesEditor, fromElement, toHtml } from './notes-editor';
import type { NotesDocument } from './types';

const doc: NotesDocument = { blocks: [
 { type: 'heading', runs: [{ text: 'What I did' }] },
 { type: 'paragraph', runs: [{ text: 'Set up ' }, { text: 'pytest', bold: true }, { text: ' today.' }] },
 { type: 'bullet', runs: [{ text: 'Read the docs' }] },
 { type: 'bullet', runs: [{ text: 'Write a test' }] },
 { type: 'checkbox', checked: true, runs: [{ text: 'Install pytest' }] },
 { type: 'choice', id: 'feel', question: 'How did it go?', options: [{ id: 'easy', text: 'Easy' }, { id: 'hard', text: 'Hard' }], selected: 'hard' },
] };
const element = (html: string) => { const div = document.createElement('div'); div.innerHTML = html; return div; };

beforeEach(() => { document.execCommand = vi.fn(() => true); });
afterEach(() => vi.useRealTimers());

it('round-trips the saved document through the editor without loss', () => {
 expect(fromElement(element(toHtml(doc)))).toEqual(doc);
});

it('escapes everything typed or saved, so text is never markup', () => {
 const html = toHtml({ blocks: [{ type: 'paragraph', runs: [{ text: '<img src=x onerror=alert(1)>' }] }] });
 expect(html).not.toContain('<img');
 expect(fromElement(element(html)).blocks[0]).toEqual({ type: 'paragraph', runs: [{ text: '<img src=x onerror=alert(1)>' }] });
});

it('reduces unknown markup to paragraphs with only bold, italic and underline', () => {
 const read = fromElement(element('<div><span style="font-weight:700;color:red">Loud</span> <a href="https://x.test">link</a></div><table><tr><td>cell</td></tr></table>'));
 expect(read.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'Loud', bold: true }, { text: ' link' }] }, { type: 'paragraph', runs: [{ text: 'cell' }] }]);
});

it('preserves edited legacy notes and their saved selections without interactive controls', async () => {
 vi.useFakeTimers();
 const save = vi.fn(async (_notes: NotesDocument) => true);
 render(<NotesEditor label="Notes for Unit tests" value={doc} onSave={save}/>);
 const page = screen.getByRole('textbox', { name: 'Notes for Unit tests' });
 const toolbar = screen.getByRole('toolbar', { name: 'Format Notes for Unit tests' });
 for (const name of ['Bold', 'Italic', 'Underline', 'Heading', 'Bulleted list']) {
  expect(screen.getByRole('button', { name })).toBeInTheDocument();
 }
 expect(screen.queryByRole('button', { name: 'Numbered list' })).not.toBeInTheDocument();
 expect(toolbar.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(screen.queryAllByRole('button', { name: /insert checkbox|insert choice/i })).toHaveLength(0);
 expect(page.querySelector('input')).toBeNull();
 expect(page).toHaveTextContent('Install pytest');
 expect(page).toHaveTextContent('How did it go?');
 expect(page).toHaveTextContent('Easy');
 expect(page).toHaveTextContent('Hard');
 const question = screen.getByText('How did it go?');
 question.textContent = 'How was the setup?';
 const checked = screen.getByText('Install pytest');
 checked.textContent = 'Install Vitest';
 const option = screen.getByText('Hard');
 option.textContent = 'Challenging';
 fireEvent.input(page);
 expect(screen.getByRole('status')).toHaveTextContent('Unsaved changes');
 await act(async () => { vi.advanceTimersByTime(1000); });
 expect(save).toHaveBeenCalledExactlyOnceWith({ blocks: [
  ...doc.blocks.slice(0, 4),
  { type: 'checkbox', checked: true, runs: [{ text: 'Install Vitest' }] },
  { type: 'choice', id: 'feel', question: 'How was the setup?', options: [{ id: 'easy', text: 'Easy' }, { id: 'hard', text: 'Challenging' }], selected: 'hard' },
 ] });
 expect(screen.getByRole('status')).toHaveTextContent('All changes saved');
});

function typeSpace(page: HTMLElement, block: Element, offset: number) {
 const selection = window.getSelection();
 const text = block.firstChild;
 if (!selection || !text) throw new Error('Expected an editable text node');
 selection.collapse(text, offset);
 fireEvent(page, new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }));
}

it.each(['-', '*', '•'])('turns %s followed by a space into a bullet and places the caret inside it', marker => {
 const draft = vi.fn();
 render(<NotesEditor label="Notes" value={null} onDraft={draft}/>);
 const page = screen.getByRole('textbox', { name: 'Notes' });
 page.innerHTML = `<p>${marker}\u00a0</p>`;
 typeSpace(page, page.children[0], 2);
 const item = screen.getByRole('listitem');
 expect(item.parentElement?.tagName).toBe('UL');
 expect(item).toHaveTextContent('');
 expect(window.getSelection()?.anchorNode).toBe(item);
 expect(draft).toHaveBeenCalledExactlyOnceWith({ blocks: [{ type: 'bullet', runs: [] }] });
});

it('preserves text and formatting after the marker and leaves mid-paragraph markers alone', () => {
 const draft = vi.fn();
 render(<NotesEditor label="Notes" value={null} onDraft={draft}/>);
 const page = screen.getByRole('textbox', { name: 'Notes' });
 page.innerHTML = '<p>Read - this</p><div>- <b>the docs</b></div>';
 typeSpace(page, page.children[0], 7);
 expect(screen.queryByRole('list')).not.toBeInTheDocument();
 typeSpace(page, page.children[1], 2);
 expect(draft).toHaveBeenLastCalledWith({ blocks: [
  { type: 'paragraph', runs: [{ text: 'Read - this' }] },
  { type: 'bullet', runs: [{ text: 'the docs', bold: true }] },
 ] });
});

it('keeps the text and offers a retry when saving fails', async () => {
 const save = vi.fn(async () => false);
 render(<NotesEditor label="Notes" value={doc} onSave={save}/>);
 const page = screen.getByRole('textbox', { name: 'Notes' });
 screen.getByText('Set up', { exact: false }).append(' Edited.');
 fireEvent.input(page);
 fireEvent.blur(page);
 await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Not saved'));
 expect(page).toHaveTextContent('Set up pytest today.');
 expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
});
