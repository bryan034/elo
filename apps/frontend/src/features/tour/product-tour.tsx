'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import Image from 'next/image';
import type { TourStep } from './tour-steps';
import '@/styles/tour.css';

type Box = { top: number; left: number; width: number; height: number };
type Found = { id: TourStep['id']; box: Box | null; view: string };

const sheetQuery = '(max-width: 820px), (max-height: 500px)';
const settleLimit = 1500;
const edge = 12;
const gap = 16;
const pad = 6;
const minHighlight = 48;
const inset = (value: string) => Math.max(edge, parseFloat(value) || 0);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const matches = (query: string) => window.matchMedia?.(query).matches ?? false;
const sameBox = (a: Box | null, b: Box | null) => a === b || !!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;

function findAnchor(selectors: string[]) {
 for (const selector of selectors) {
  const element = document.querySelector<HTMLElement>(selector);
  const box = element?.getClientRects()[0];
  if (element && box && box.width > 0 && box.height > 0) return element;
 }
 return null;
}

// Null until the step's page is ready: its preferred target is there, the page has finished without one, or the wait has run out.
function useAnchor({ id, anchors, emptyWhen }: TourStep, arrived: boolean) {
 const [found, setFound] = useState<Found | null>(null);
 useLayoutEffect(() => {
  if (!arrived) return;
  let shown: HTMLElement | null = null, ready = !anchors.length, frame = 0;
  const measure = () => {
   const element = findAnchor(anchors);
   ready ||= element
    ? element.matches(anchors[0]) || !document.querySelector('[data-tour-pending]')
    : !!emptyWhen && !!document.querySelector(emptyWhen);
   if (!ready) return;
   if (element && element !== shown) {
    const tall = element.getBoundingClientRect().height > window.innerHeight / 2;
    element.scrollIntoView?.({ block: tall || matches(sheetQuery) ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
    resized?.observe(element);
   }
   shown = element;
   const rect = element?.getBoundingClientRect();
   const box = rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null;
   const view = `${window.innerWidth}x${window.innerHeight}`;
   setFound(current => current && current.id === id && current.view === view && sameBox(current.box, box) ? current : { id, box, view });
  };
  const schedule = () => { frame ||= requestAnimationFrame(() => { frame = 0; measure(); }); };
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
  resized?.observe(document.body);
  const changed = new MutationObserver(schedule);
  changed.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const events = ['scroll', 'load', 'transitionend', 'animationend'];
  events.forEach(type => document.addEventListener(type, schedule, true));
  window.addEventListener('resize', schedule);
  const timer = window.setTimeout(() => { ready = true; measure(); }, settleLimit);
  if (ready) measure(); else schedule();
  return () => {
   window.clearTimeout(timer);
   cancelAnimationFrame(frame);
   resized?.disconnect();
   changed.disconnect();
   events.forEach(type => document.removeEventListener(type, schedule, true));
   window.removeEventListener('resize', schedule);
   setFound(null);
  };
 }, [id, arrived]);
 return arrived && found?.id === id ? found : null;
}

function placeSheet(anchor: Box, cardHeight: number, dialog: HTMLDialogElement) {
 const width = dialog.clientWidth || window.innerWidth, height = dialog.clientHeight || window.innerHeight;
 const padding = getComputedStyle(dialog);
 const safeTop = inset(padding.paddingTop), safeBottom = height - inset(padding.paddingBottom);
 const left = Math.max(inset(padding.paddingLeft), anchor.left - pad);
 const right = Math.min(width - inset(padding.paddingRight), anchor.left + anchor.width + pad);
 const top = Math.max(0, anchor.top - pad), bottom = Math.min(height, anchor.top + anchor.height + pad);
 if (right <= left || bottom <= top) return null;

 const reserved = Math.min(bottom - top, minHighlight + 2 * pad);
 const above = top - safeTop, below = safeBottom - top - reserved;
 const sheetOnTop = above > below;
 const maxHeight = Math.max(0, Math.max(above, below) - gap);
 const spotBottom = sheetOnTop ? bottom : Math.min(bottom, safeBottom - Math.min(cardHeight, maxHeight) - gap);
 const spot = { top, left, width: right - left, height: spotBottom - top };
 const cardStyle = { '--tour-sheet-max-height': `${maxHeight}px` } as CSSProperties;
 return { spot, sheetOnTop, cardStyle };
}

function place(anchor: Box, card: { width: number; height: number }, dialog: HTMLDialogElement) {
 if (matches(sheetQuery)) return placeSheet(anchor, card.height, dialog);
 const view = { width: window.innerWidth, height: window.innerHeight };
 const top = Math.max(pad, anchor.top - pad), bottom = Math.max(top, Math.min(view.height - pad, anchor.top + anchor.height + pad));
 const left = Math.max(pad, anchor.left - pad), right = Math.min(view.width - pad, anchor.left + anchor.width + pad);
 const spot: Box = { top, left, width: Math.max(0, right - left), height: bottom - top };
 const x = clamp(left, edge, view.width - card.width - edge), y = clamp(top, edge, view.height - card.height - edge);
 const position = bottom + gap + card.height <= view.height - edge ? { top: bottom + gap, left: x }
  : top - gap - card.height >= edge ? { top: top - gap - card.height, left: x }
  : right + gap + card.width <= view.width - edge ? { top: y, left: right + gap }
  : left - gap - card.width >= edge ? { top: y, left: left - gap - card.width }
  : { top: Math.max(edge, view.height - card.height - edge), left: Math.max(edge, view.width - card.width - edge) };
 const cardStyle: CSSProperties = { position: 'fixed', margin: 0, ...position };
 return { spot, sheetOnTop: false, cardStyle };
}

function Example({ kind }: { kind: NonNullable<TourStep['example']> }) {
 return <div className="tour-example">
  <span className="tour-example-label">Example</span>
  {kind === 'skill' ? <>
   <div className="tour-example-head"><strong>SQL</strong><span>Level 4 of 10 · Target 7</span></div>
   <div className="tour-example-bar" aria-hidden="true"><i style={{ width: '40%' }}/><b style={{ left: '70%' }}/></div>
   <p>Used joins to combine tables for a class project.</p>
  </> : <>
   <strong>Week 1 · Practise SQL joins</strong>
   <p>45 min · Join two tables and check the result for duplicates.</p>
  </>}
 </div>;
}

export function ProductTour({ steps, index, arrived, onBack, onNext, onSkip }: { steps: TourStep[]; index: number; arrived: boolean; onBack: () => void; onNext: () => void; onSkip: () => void }) {
 const { id, pose, title, body, next, example } = steps[index];
 const titleId = useId(), bodyId = useId();
 const dialog = useRef<HTMLDialogElement>(null);
 const card = useRef<HTMLDivElement>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 const found = useAnchor(steps[index], arrived);
 const ready = !!found;
 const [layout, setLayout] = useState<ReturnType<typeof place>>(null);

 useEffect(() => {
  if (dialog.current && !dialog.current.open) dialog.current.showModal();
  if (ready && card.current) card.current.scrollTop = 0;
  (ready ? heading.current : dialog.current)?.focus({ preventScroll: true });
 }, [id, ready]);

 useLayoutEffect(() => {
  const update = () => setLayout(found?.box && card.current && dialog.current
   ? place(found.box, { width: card.current.offsetWidth, height: card.current.offsetHeight }, dialog.current)
   : null);
  update();
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
  if (card.current) observer?.observe(card.current);
  if (dialog.current) observer?.observe(dialog.current);
  return () => observer?.disconnect();
 }, [found]);

 const shown = found?.box ? layout : null;

 return <dialog ref={dialog} className={`tour${shown ? ' is-anchored' : ''}`} tabIndex={-1} aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
  onCancel={event => { event.preventDefault(); onSkip(); }}
  onKeyDown={event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); onSkip(); }}
 >
  {shown && <div className="tour-spot" style={shown.spot} aria-hidden="true"/>}
  <div ref={card} className={`tour-card${ready ? ' is-ready' : ''}${shown?.sheetOnTop ? ' is-top' : ''}`} style={ready ? shown?.cardStyle : { visibility: 'hidden' }}>
   <Image className="tour-pip" src={`/brand/pip-the-sprout.svg?pose=${pose}#${pose}`} alt="" width={88} height={88} unoptimized draggable={false}/>
   <p className="tour-eyebrow">Step {index + 1} of {steps.length}</p>
   <div className="tour-progress" aria-hidden="true" style={{ '--tour-steps': steps.length } as CSSProperties}>{steps.map((item, position) => <i key={item.id} className={position <= index ? 'on' : undefined}/>)}</div>
   <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
   <p id={bodyId}>{body}</p>
   {example && <Example kind={example}/>}
   <div className="tour-actions">
    {index > 0 && <button type="button" className="btn ghost sm" onClick={onBack}>Back</button>}
    <button type="button" className="btn pri sm" onClick={onNext}>{next}</button>
    <button type="button" className="tour-skip" onClick={onSkip}>Skip tour</button>
   </div>
  </div>
 </dialog>;
}
