import { useLayoutEffect, type RefObject } from 'react';

export function useAutosize(ref: RefObject<HTMLTextAreaElement | null>) {
 useLayoutEffect(() => {
  const box = ref.current;
  if (!box) return;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
 });
}
