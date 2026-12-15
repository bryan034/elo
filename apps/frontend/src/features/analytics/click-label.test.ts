import { describe, expect, it } from 'vitest';
import { clickLabel } from './click-label';

function label(html: string) {
 document.body.innerHTML = html;
 return clickLabel(document.querySelector('[data-target]'));
}

describe('click labels', () => {
 it('prefers data-analytics, then aria-label, then visible text', () => {
  expect(label('<button data-target data-analytics="Save expert" aria-label="Save Jane Tan">x</button>')).toBe('Save expert');
  expect(label('<button data-target aria-label="Jump to latest">↓</button>')).toBe('Jump to latest');
  expect(label('<a href="/cv"><span data-target>  Skills\n <b>Profile</b><span class="visually-hidden">: ready</span></span></a>')).toBe('Skills Profile');
  expect(label('<div role="tab" data-target>Week<svg><title>icon</title></svg></div>')).toBe('Week');
 });

 it('drops the user content an aria-label carries after a colon', () => {
  expect(label('<button data-target aria-label="Mark done: Email Jane about the role">x</button>')).toBe('Mark done');
 });

 it('caps the length and redacts emails and long numbers', () => {
  expect(label('<button data-target>Email sam@example.com or call 91234567</button>')).toBe('Email [email] or call [number]');
  expect(label(`<button data-target>${'word '.repeat(40)}</button>`)).toHaveLength(60);
 });

 it('never reads field values', () => {
  expect(label('<div role="button" data-target>Notes<textarea>private note</textarea><input value="secret"><select><option>choice</option></select></div>')).toBe('Notes');
 });

 it('skips ignored regions, editable content and non-clickable elements', () => {
  expect(label('<div data-analytics-ignore><a href="/x" data-target>My message link</a></div>')).toBeNull();
  expect(label('<button><span data-analytics-ignore data-target>private</span></button>')).toBeNull();
  expect(label('<button data-target><span data-analytics-ignore>private</span></button>')).toBeNull();
  expect(label('<div contenteditable="true"><a href="/x" data-target>note link</a></div>')).toBeNull();
  expect(label('<p data-target>text</p>')).toBeNull();
 });
});
