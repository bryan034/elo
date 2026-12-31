const CLICKABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"]';
const IGNORED = '[data-analytics-ignore], [contenteditable]:not([contenteditable="false"])';
const ACTIONS = new Set([
 'Open past Pip chat', 'Switch CV', 'Show saved CV', 'Remove saved expert',
 'Save expert', 'Open expert profile', 'Open conversation',
]);

export function clickLabel(target: EventTarget | null) {
 if (!(target instanceof Element) || target.closest(IGNORED)) return null;
 const element = target.closest(CLICKABLE);
 if (!element) return null;
 const action = element.getAttribute('data-analytics');
 if (action && ACTIONS.has(action)) return action;
 if (element.hasAttribute('data-buy-week')) return 'Buy a week';
 if (element.matches('[role="tab"]')) return 'Tab';
 if (element.matches('[role="menuitem"]')) return 'Menu item';
 return element.matches('a[href]') ? 'Link' : 'Button';
}
