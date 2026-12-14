import { useEffect, useState, type RefObject } from 'react';

// The bar title stays out of sight while the page's own heading is on screen below the bar.
export function useBarTitle(bar: RefObject<HTMLElement | null>, pathname: string) {
 const [shown, setShown] = useState(false);
 useEffect(() => {
  const main = document.getElementById('main-content');
  if (!main || !window.IntersectionObserver) { setShown(true); return; }
  let heading: Element | null | undefined;
  let observer: IntersectionObserver | undefined;
  const watch = () => {
   const next = main.querySelector('h1');
   if (next === heading) return;
   heading = next;
   observer?.disconnect();
   if (!next) { setShown(true); return; }
   const edge = bar.current?.offsetHeight ?? 0;
   observer = new IntersectionObserver(entries => {
    const { isIntersecting, boundingClientRect } = entries[entries.length - 1];
    setShown(boundingClientRect.height <= 1 || (!isIntersecting && boundingClientRect.top < edge));
   }, { rootMargin: `-${edge}px 0px 0px 0px` });
   observer.observe(next);
  };
  watch();
  const changes = new MutationObserver(watch);
  changes.observe(main, { childList: true, subtree: true });
  return () => { changes.disconnect(); observer?.disconnect(); };
 }, [bar, pathname]);
 return shown;
}
