import { useEffect, useEffectEvent, type RefObject } from 'react';
import { prefersReducedMotion } from '@/lib/preferences';

const DISMISS_DISTANCE = 64;
const TOUCH_SLOP = 8;
const WHEEL_IDLE_MS = 150;

export function useSwipeClose(panelRef: RefObject<HTMLElement | null>, onClose?: () => void) {
 const canClose = useEffectEvent(() => !!onClose);
 const close = useEffectEvent(() => onClose?.());

 useEffect(() => {
  const panel = panelRef.current;
  const veil = panel?.parentElement;
  if (!panel || !veil) return;

  const listeners = new AbortController();
  const passive = { passive: true, signal: listeners.signal };
  const active = { passive: false, signal: listeners.signal };
  let offset = 0;
  let touch: { start: Touch; dragging: boolean } | null = null;
  let wheelEnd: number | undefined;
  let animation: Animation | undefined;
  let closing = false;

  const move = (distance: number) => {
   animation?.cancel();
   animation = undefined;
   offset = Math.max(0, distance);
   panel.style.transform = offset ? `translateX(${offset}px)` : '';
  };

  const settle = (swiped: boolean) => {
   const dismiss = swiped && canClose();
   const from = offset;
   const to = dismiss ? Math.max(from, window.innerWidth - (panel.getBoundingClientRect().left - from)) : 0;
   closing = dismiss;
   move(to);
   if (from === to || !panel.animate || prefersReducedMotion()) {
    if (dismiss) close();
    return;
   }
   animation = panel.animate(
    [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
    { duration: dismiss ? 220 : 180, easing: 'cubic-bezier(.2, .7, .25, 1)' },
   );
   void animation.finished.then(() => {
    animation = undefined;
    if (dismiss) close();
   }, () => {});
  };

  const cancelTouch = () => {
   const dragging = touch?.dragging;
   touch = null;
   if (dragging) settle(false);
  };

  panel.addEventListener('touchstart', event => {
   if (event.touches.length !== 1) {
    cancelTouch();
    return;
   }
   if (closing || wheelEnd !== undefined) return;
   touch = { start: event.touches[0], dragging: false };
  }, passive);

  panel.addEventListener('touchmove', event => {
   if (!touch) return;
   const point = event.touches[0];
   const dx = point.clientX - touch.start.clientX;
   const dy = Math.abs(point.clientY - touch.start.clientY);
   if (!touch.dragging) {
    if (Math.max(Math.abs(dx), dy) < TOUCH_SLOP) return;
    if (dx <= dy * 1.5) {
     touch = null;
     return;
    }
    touch.dragging = true;
   }
   move(dx);
  }, passive);

  panel.addEventListener('touchend', event => {
   if (!touch?.dragging || touch.start.identifier !== event.changedTouches[0].identifier) {
    cancelTouch();
    return;
   }
   event.preventDefault();
   const distance = event.changedTouches[0].clientX - touch.start.clientX;
   touch = null;
   settle(distance >= DISMISS_DISTANCE);
  }, active);

  panel.addEventListener('touchcancel', cancelTouch, passive);

  veil.addEventListener('wheel', event => {
   if (closing || touch || event.ctrlKey) return;
   const dragging = wheelEnd !== undefined;
   if (!dragging && !panel.contains(event.target as Node)) return;
   const dx = -event.deltaX;
   if (Math.abs(dx) <= Math.abs(event.deltaY) * 1.5 || (!dragging && dx <= 0)) return;
   event.preventDefault();
   move(offset + dx);
   window.clearTimeout(wheelEnd);
   wheelEnd = window.setTimeout(() => {
    wheelEnd = undefined;
    settle(offset >= DISMISS_DISTANCE);
   }, WHEEL_IDLE_MS);
  }, active);

  return () => {
   listeners.abort();
   window.clearTimeout(wheelEnd);
   animation?.cancel();
  };
 }, [panelRef]);
}
