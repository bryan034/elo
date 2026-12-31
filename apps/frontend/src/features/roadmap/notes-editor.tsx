"use client";
import { useEffect, useRef, useState } from 'react';
import type { NoteBlock, NoteRun, NotesDocument } from './types';

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const MAX_TEXT = 20000;
const MAX_RUN = 2000;

function runsHtml(runs: NoteRun[]) {
 const html = runs.map(run => { let text = escape(run.text); if (run.bold) text = `<b>${text}</b>`; if (run.italic) text = `<i>${text}</i>`; if (run.underline) text = `<u>${text}</u>`; return text; }).join('');
 return html || '<br>';
}

export function toHtml(doc: NotesDocument | null | undefined) {
 const blocks = doc?.blocks.length ? doc.blocks : [{ type: 'paragraph', runs: [] } as NoteBlock];
 let html = '', list: 'ul' | 'ol' | null = null;
 const close = () => { if (list) { html += `</${list}>`; list = null; } };
 for (const block of blocks) {
  if (block.type === 'bullet' || block.type === 'numbered') {
   const tag = block.type === 'bullet' ? 'ul' : 'ol';
   if (list !== tag) { close(); html += `<${tag}>`; list = tag; }
   html += `<li>${runsHtml(block.runs)}</li>`; continue;
  }
  close();
  if (block.type === 'heading') html += `<h3>${runsHtml(block.runs)}</h3>`;
  else if (block.type === 'paragraph') html += `<p>${runsHtml(block.runs)}</p>`;
  else if (block.type === 'checkbox') {
   html += `<div data-note="checkbox" data-checked="${block.checked}"><div>${runsHtml(block.runs)}</div></div>`;
  } else if (block.type === 'choice') {
   const options = block.options.map(option => `<div data-note-option="${escape(option.id)}"><div>${escape(option.text) || '<br>'}</div></div>`).join('');
   html += `<div data-note="choice" data-id="${escape(block.id)}"${block.selected === null ? '' : ` data-selected="${escape(block.selected)}"`}><div data-note-question><div>${escape(block.question) || '<br>'}</div></div>${options}</div>`;
  }
 }
 close();
 const last = blocks.at(-1);
 if (last?.type === 'checkbox' || last?.type === 'choice') html += '<p><br></p>';
 return html;
}

function runsOf(node: Node, marks: Omit<NoteRun, 'text'> = {}): NoteRun[] {
 if (node.nodeType === Node.TEXT_NODE) { const text = node.textContent ?? ''; return text ? [{ text, ...marks }] : []; }
 if (!(node instanceof HTMLElement) || node instanceof HTMLInputElement) return [];
 const tag = node.tagName;
 const style = node.style;
 const next = { ...marks,
  ...(tag === 'B' || tag === 'STRONG' || Number(style.fontWeight) >= 600 || style.fontWeight === 'bold' ? { bold: true } : {}),
  ...(tag === 'I' || tag === 'EM' || style.fontStyle === 'italic' ? { italic: true } : {}),
  ...(tag === 'U' || style.textDecoration.includes('underline') ? { underline: true } : {}) };
 if (tag === 'BR') return [];
 return [...node.childNodes].flatMap(child => runsOf(child, next));
}
function tidy(runs: NoteRun[]): NoteRun[] {
 const out: NoteRun[] = [];
 for (const run of runs) {
  const clean: NoteRun = { text: run.text, ...(run.bold ? { bold: true } : {}), ...(run.italic ? { italic: true } : {}), ...(run.underline ? { underline: true } : {}) };
  const last = out[out.length - 1];
  if (last && !!last.bold === !!clean.bold && !!last.italic === !!clean.italic && !!last.underline === !!clean.underline) last.text += clean.text;
  else out.push(clean);
 }
 return out.flatMap(run => {
  if (run.text.length <= MAX_RUN) return [run];
  const chars = Array.from(run.text);
  const chunks: NoteRun[] = [];
  for (let i = 0; i < chars.length; i += MAX_RUN) chunks.push({ ...run, text: chars.slice(i, i + MAX_RUN).join('') });
  return chunks;
 });
}

export function fromElement(root: HTMLElement): NotesDocument {
 const blocks: NoteBlock[] = [];
 const visit = (node: Node) => {
  if (node.nodeType === Node.TEXT_NODE) { if (node.textContent?.trim()) blocks.push({ type: 'paragraph', runs: tidy(runsOf(node)) }); return; }
  if (!(node instanceof HTMLElement)) return;
  const kind = node.dataset.note, tag = node.tagName;
  if (kind === 'checkbox') { blocks.push({ type: 'checkbox', checked: node.dataset.checked === 'true', runs: tidy(runsOf(node)) }); return; }
  if (kind === 'choice' && node.dataset.id !== undefined) {
   const options = [...node.querySelectorAll<HTMLElement>('[data-note-option]')].flatMap(option => {
    const id = option.dataset.noteOption;
    return id === undefined ? [] : [{ id, text: option.textContent ?? '' }];
   });
   const question = node.querySelector('[data-note-question]')?.textContent ?? '';
   const selected = options.find(option => option.id === node.dataset.selected)?.id ?? null;
   blocks.push({ type: 'choice', id: node.dataset.id, question, options, selected });
   return;
  }
  if (tag === 'UL' || tag === 'OL') { for (const item of node.children) if (item.tagName === 'LI') blocks.push({ type: tag === 'UL' ? 'bullet' : 'numbered', runs: tidy(runsOf(item)) }); return; }
  if (/^H[1-6]$/.test(tag)) { blocks.push({ type: 'heading', runs: tidy(runsOf(node)) }); return; }
  if (tag === 'P' || tag === 'DIV') {
   if ([...node.children].some(child => ['P', 'DIV', 'UL', 'OL', 'H3', 'FIELDSET'].includes(child.tagName))) { node.childNodes.forEach(visit); return; }
   blocks.push({ type: 'paragraph', runs: tidy(runsOf(node)) }); return;
  }
  blocks.push({ type: 'paragraph', runs: tidy(runsOf(node)) });
 };
 root.childNodes.forEach(visit);
 const empty = (block?: NoteBlock) => !!block && block.type === 'paragraph' && !block.runs.some(run => run.text.trim());
 while (empty(blocks[blocks.length - 1])) blocks.pop();
 while (empty(blocks[0])) blocks.shift();
 return { blocks };
}

export function notesProblem(doc: NotesDocument) {
 if (doc.blocks.length > 300) return 'Notes can hold up to 300 blocks. Remove some paragraphs or list items.';
 let total = 0;
 for (const block of doc.blocks) {
  if ('runs' in block) {
   if (block.runs.length > 100) return 'Too many formatting changes in one block. Split it into separate paragraphs.';
   for (const run of block.runs) total += Array.from(run.text).length;
  } else {
   const length = Array.from(block.question).length;
   if (length > 500) return 'Keep each question within 500 characters.';
   if (block.options.length < 2 || block.options.length > 8) return 'Use 2 to 8 options for each question.';
   total += length;
   for (const option of block.options) {
    const size = Array.from(option.text).length;
    if (size > 200) return 'Keep each option within 200 characters.';
    total += size;
   }
  }
  if (total > MAX_TEXT) return `Notes can hold up to ${MAX_TEXT.toLocaleString('en-GB')} characters.`;
 }
 return '';
}

function convertBullet(root: HTMLElement) {
 const selection = window.getSelection();
 if (!selection?.rangeCount || !selection.isCollapsed) return;
 const caret = selection.getRangeAt(0);
 const { startContainer } = caret;
 if (startContainer === root || !root.contains(startContainer)) return;
 let paragraph = startContainer;
 while (paragraph.parentNode && paragraph.parentNode !== root) paragraph = paragraph.parentNode;
 if (paragraph instanceof HTMLElement && (!paragraph.matches('p, div:not([data-note])') || paragraph.querySelector('p, div, ul, ol, h3'))) return;
 const prefix = caret.cloneRange();
 prefix.setStart(paragraph, 0);
 if (!/^[-*•][ \u00a0]$/.test(prefix.toString()) || prefix.cloneContents().querySelector('br')) return;
 prefix.deleteContents();
 const item = document.createElement('li');
 if (paragraph instanceof HTMLElement) item.append(...paragraph.childNodes);
 else if (paragraph.textContent) item.append(paragraph.textContent);
 if (!item.textContent && !item.querySelector('br')) item.append(document.createElement('br'));
 const previous = paragraph.previousSibling;
 if (previous instanceof HTMLUListElement) {
  previous.append(item);
  root.removeChild(paragraph);
 } else {
  const list = document.createElement('ul');
  list.append(item);
  root.replaceChild(list, paragraph);
 }
 selection.collapse(item, 0);
}

type Tool = { label: string; text: string; run: () => void };

export function NotesEditor({ value, label, disabled = false, onSave, onDraft }: { value: NotesDocument | null | undefined; label: string; disabled?: boolean; onSave?: (doc: NotesDocument) => Promise<unknown>; onDraft?: (doc: NotesDocument) => void }) {
 const editor = useRef<HTMLDivElement>(null);
 const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
 const savedJson = useRef(JSON.stringify(value ?? { blocks: [] }));
 const [state, setState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
 const [problem, setProblem] = useState('');
 useEffect(() => { if (editor.current && document.activeElement !== editor.current) { editor.current.innerHTML = toHtml(value); savedJson.current = JSON.stringify(value ?? { blocks: [] }); setProblem(''); } }, [value]);
 useEffect(() => () => clearTimeout(timer.current), []);
 const save = async () => {
  if (!editor.current || !onSave) return;
  const doc = fromElement(editor.current), json = JSON.stringify(doc);
  if (json === savedJson.current) { setState('saved'); return; }
  const error = notesProblem(doc);
  if (error) { setProblem(error); return; }
  setState('saving');
  const ok = await onSave(doc);
  if (ok === false) { setState('failed'); return; }
  savedJson.current = json; setState('saved');
 };
 const changed = () => {
  if (!editor.current) return;
  const doc = fromElement(editor.current);
  const error = notesProblem(doc);
  setProblem(error);
  if (onDraft) { onDraft(doc); return; }
  clearTimeout(timer.current);
  if (error) return;
  setState('unsaved'); timer.current = setTimeout(() => void save(), 900);
 };
 const command = (name: string, arg?: string) => { editor.current?.focus(); document.execCommand(name, false, arg); changed(); };
 const tools: Tool[][] = [
  [{ label: 'Bold', text: 'B', run: () => command('bold') }, { label: 'Italic', text: 'I', run: () => command('italic') }, { label: 'Underline', text: 'U', run: () => command('underline') }],
  [{ label: 'Heading', text: 'Heading', run: () => command('formatBlock', 'h3') }, { label: 'Bulleted list', text: '• List', run: () => command('insertUnorderedList') }],
 ];
 const status = { saved: 'All changes saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved. Keep typing or try again.' }[state];
 return <div className="notes-editor">
  <div className="notes-toolbar" role="toolbar" aria-label={`Format ${label}`}>
   {tools.map((group, index) => <div className="notes-tool-group" key={index}>{group.map(tool => <button key={tool.label} type="button" aria-label={tool.label} title={tool.label} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={tool.run}>{tool.text}</button>)}</div>)}
   {state === 'failed' && <button type="button" className="btn ghost sm" onClick={() => void save()}>Try again</button>}
  </div>
  <div ref={editor} className="notes-page" role="textbox" aria-multiline="true" aria-label={label} aria-invalid={!!problem} contentEditable={!disabled} suppressContentEditableWarning
   onInput={event => {
    const input = event.nativeEvent;
    if (input instanceof InputEvent && input.inputType === 'insertText' && input.data === ' ' && !input.isComposing) convertBullet(event.currentTarget);
    changed();
   }}
   onBlur={() => { if (onDraft) return; clearTimeout(timer.current); void save(); }}
   onPaste={event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); }}/>
  {(!onDraft || problem) && <p className="small notes-status" role="status">{problem || status}</p>}
 </div>;
}
