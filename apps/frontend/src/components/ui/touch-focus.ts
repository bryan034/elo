export function focusUnlessTouch(node: HTMLElement | null | undefined) {
 if (!node || window.matchMedia('(pointer: coarse)').matches) return;
 node.focus();
}
