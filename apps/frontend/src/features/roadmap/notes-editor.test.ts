import { expect, it } from 'vitest';
import { fromElement, notesProblem, toHtml } from './notes-editor';
import type { NoteBlock, NotesDocument } from './types';

function roundTrip(doc: NotesDocument) {
 const editor = document.createElement('div');
 editor.innerHTML = toHtml(doc);
 return fromElement(editor);
}

it('round trips a full document without losing marks or counting Unicode twice', () => {
 const runs = Array.from({ length: 10 }, () => ({ text: 'a'.repeat(1999) + '🎓', bold: true, italic: true, underline: true }));
 const doc: NotesDocument = { blocks: [{ type: 'heading', runs }] };
 const parsed = roundTrip(doc);
 expect(parsed).toEqual(doc);
 expect(notesProblem(parsed)).toBe('');
});

it('keeps excessive formatting visible until the user can fix it', () => {
 const runs = Array.from({ length: 101 }, (_, i) => i % 2 ? { text: 'a', bold: true } : { text: 'b' });
 const doc: NotesDocument = { blocks: [{ type: 'checkbox', checked: true, runs }] };
 const parsed = roundTrip(doc);
 expect(parsed).toEqual(doc);
 expect(notesProblem(parsed)).toMatch(/formatting/);
});

it.each([
 { question: 'q'.repeat(501), text: 'yes', count: 2, warning: /500 characters/ },
 { question: 'OK?', text: 'n'.repeat(201), count: 2, warning: /200 characters/ },
 { question: 'OK?', text: 'yes', count: 9, warning: /2 to 8 options/ },
])('retains invalid choices and flags $warning', ({ question, text, count, warning }) => {
 const options = Array.from({ length: count }, (_, i) => ({ id: String(i), text }));
 const choice: NoteBlock = { type: 'choice', id: 'question', question, options, selected: '0' };
 const parsed = roundTrip({ blocks: [choice] });
 expect(parsed.blocks).toEqual([choice]);
 expect(notesProblem(parsed)).toMatch(warning);
});
