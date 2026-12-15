import { sanitizeText } from './sanitize';

const CLICKABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"]';
const IGNORED = '[data-analytics-ignore], [contenteditable]:not([contenteditable="false"])';
const UNREAD = `${IGNORED}, input, textarea, select, svg, [hidden], [aria-hidden="true"], .visually-hidden`;

function visibleText(node: Node): string {
 if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
 if (!(node instanceof Element) || node.matches(UNREAD)) return '';
 const text = Array.from(node.childNodes, visibleText).join('');
 return node.children.length ? ` ${text} ` : text;
}

export function clickLabel(target: EventTarget | null) {
 if (!(target instanceof Element) || target.closest(IGNORED)) return null;
 const element = target.closest(CLICKABLE);
 if (!element) return null;
 // App aria-labels put user content after a colon, e.g. "Mark done: <task title>".
 const label = element.getAttribute('data-analytics')
  || element.getAttribute('aria-label')?.split(': ')[0]
  || Array.from(element.childNodes, visibleText).join('');
 return sanitizeText(label.replace(/\s+/g, ' ').trim(), 60) || null;
}
