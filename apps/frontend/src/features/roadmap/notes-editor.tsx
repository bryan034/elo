"use client";
import { useEffect, useRef, useState } from 'react';
import type { NoteBlock, NoteRun, NotesDocument } from './types';

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const MAX_TEXT = 20000;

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
 return out.map(run => ({ ...run, text: run.text.slice(0, 2000) }));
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
    return id === undefined ? [] : [{ id, text: (option.textContent ?? '').slice(0, 200) }];
   }).slice(0, 8);
   if (options.length >= 2) {
    const question = (node.querySelector('[data-note-question]')?.textContent ?? '').slice(0, 500);
    const selected = options.find(option => option.id === node.dataset.selected)?.id ?? null;
    blocks.push({ type: 'choice', id: node.dataset.id, question, options, selected });
   }
   return;
  }
  if (tag === 'UL' || tag === 'OL') { for (const item of node.children) if (item.tagName === 'LI') blocks.push({ type: tag === 'UL' ? 'bullet' : 'numbered', runs: tidy(runsOf(item)) }); return; }
  if (/^H[1-6]$/.test(tag)) { blocks.push({ type: 'heading', runs: tidy(runsOf(node)) }); return; }
  if (tag === 'P' || tag === 'DIV') {
   // Browsers wrap new lines in DIVs; a DIV holding block children is a container.
   if ([...node.children].some(child => ['P', 'DIV', 'UL', 'OL', 'H3', 'FIELDSET'].includes(child.tagName))) { node.childNodes.forEach(visit); return; }
   blocks.push({ type: 'paragraph', runs: tidy(runsOf(node)) }); return;
  }
  blocks.push({ type: 'paragraph', runs: tidy(runsOf(node)) });
 };
 root.childNodes.forEach(visit);
 const empty = (block?: NoteBlock) => !!block && block.type === 'paragraph' && !block.runs.some(run => run.text.trim());
 while (empty(blocks[blocks.length - 1])) blocks.pop();
 while (empty(blocks[0])) blocks.shift();
 return { blocks: blocks.slice(0, 300) };
}

const textLength = (doc: NotesDocument) => doc.blocks.reduce((total, block) => total + ('runs' in block ? block.runs.reduce((n, run) => n + run.text.length, 0) : block.question.length + block.options.reduce((n, option) => n + option.text.length, 0)), 0);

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
 const [state, setState] = useState<'saved' | 'saving' | 'unsaved' | 'failed' | 'too_long'>('saved');
 useEffect(() => { if (editor.current && document.activeElement !== editor.current) { editor.current.innerHTML = toHtml(value); savedJson.current = JSON.stringify(value ?? { blocks: [] }); } }, [value]);
 useEffect(() => () => clearTimeout(timer.current), []);
 const save = async () => {
  if (!editor.current || !onSave) return;
  const doc = fromElement(editor.current), json = JSON.stringify(doc);
  if (json === savedJson.current) { setState('saved'); return; }
  if (textLength(doc) > MAX_TEXT) { setState('too_long'); return; }
  setState('saving');
  const ok = await onSave(doc);
  if (ok === false) { setState('failed'); return; }
  savedJson.current = json; setState('saved');
 };
 const changed = () => {
  if (onDraft) { if (editor.current) { const doc = fromElement(editor.current); setState(textLength(doc) > MAX_TEXT ? 'too_long' : 'saved'); onDraft(doc); } return; }
  setState('unsaved'); clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 900);
 };
 const command = (name: string, arg?: string) => { editor.current?.focus(); document.execCommand(name, false, arg); changed(); };
 const tools: Tool[][] = [
  [{ label: 'Bold', text: 'B', run: () => command('bold') }, { label: 'Italic', text: 'I', run: () => command('italic') }, { label: 'Underline', text: 'U', run: () => command('underline') }],
  [{ label: 'Heading', text: 'Heading', run: () => command('formatBlock', 'h3') }, { label: 'Bulleted list', text: '• List', run: () => command('insertUnorderedList') }, { label: 'Numbered list', text: '1. List', run: () => command('insertOrderedList') }],
 ];
 const status = { saved: 'All changes saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved. Keep typing or try again.', too_long: `Notes can hold up to ${MAX_TEXT.toLocaleString('en-GB')} characters.` }[state];
 return <div className="notes-editor">
  <div className="notes-toolbar" role="toolbar" aria-label={`Format ${label}`}>
   {tools.map((group, index) => <div className="notes-tool-group" key={index}>{group.map(tool => <button key={tool.label} type="button" aria-label={tool.label} title={tool.label} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={tool.run}>{tool.text}</button>)}</div>)}
   {state === 'failed' && <button type="button" className="btn ghost sm" onClick={() => void save()}>Try again</button>}
  </div>
  <div ref={editor} className="notes-page" role="textbox" aria-multiline="true" aria-label={label} contentEditable={!disabled} suppressContentEditableWarning
   onInput={event => {
    const input = event.nativeEvent;
    if (input instanceof InputEvent && input.inputType === 'insertText' && input.data === ' ' && !input.isComposing) convertBullet(event.currentTarget);
    changed();
   }}
   onBlur={() => { if (onDraft) return; clearTimeout(timer.current); void save(); }}
   onPaste={event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); }}/>
  {(!onDraft || state === 'too_long') && <p className="small notes-status" role="status">{status}</p>}
 </div>;
}
