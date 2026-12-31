import { useEffect, useState, type RefObject } from 'react';

export function useBarTitle(bar: RefObject<HTMLElement | null>, pathname: string) {
 const [shown, setShown] = useState(false);
 useEffect(() => {
  const main = document.getElementById('main-content');
  if (!main || !window.IntersectionObserver) { setShown(true); return; }
  let heading: Element | null | undefined;
  let observer: IntersectionObserver | undefined;
  let edge = -1;
  const watch = () => {
   const next = main.querySelector('h1');
   const height = bar.current?.offsetHeight ?? 0;
   if (next === heading && height === edge) return;
   edge = height;
   heading = next;
   observer?.disconnect();
   if (!next) { setShown(true); return; }
   observer = new IntersectionObserver(entries => {
    const { isIntersecting, boundingClientRect } = entries[entries.length - 1];
    setShown(boundingClientRect.height <= 1 || (!isIntersecting && boundingClientRect.top < edge));
   }, { rootMargin: `-${edge}px 0px 0px 0px` });
   observer.observe(next);
  };
  watch();
  const changes = new MutationObserver(watch);
  changes.observe(main, { childList: true, subtree: true });
  const resize = new ResizeObserver(watch);
  if (bar.current) resize.observe(bar.current);
  return () => { resize.disconnect(); changes.disconnect(); observer?.disconnect(); };
 }, [bar, pathname]);
 return shown;
}
