"use client";
import { useEffect, type RefObject } from 'react';

/** Once a scroll area is at its top or bottom, the same wheel movement scrolls the page instead of stopping. */
export function useScrollChain(scroller: RefObject<HTMLElement | null>) {
 useEffect(() => {
  const element = scroller.current;
  if (!element) return;
  const onWheel = (event: WheelEvent) => {
   if (event.ctrlKey || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
   const atTop = element.scrollTop <= 0;
   const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
   if (!(event.deltaY < 0 ? atTop : atBottom)) return;
   event.preventDefault();
   const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
   window.scrollBy({ top: event.deltaY * unit });
  };
  element.addEventListener('wheel', onWheel, { passive: false });
  return () => element.removeEventListener('wheel', onWheel);
 }, [scroller]);
}
