'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import Image from 'next/image';
import type { TourStep } from './tour-steps';
import '@/styles/tour.css';

type Box = { top: number; left: number; width: number; height: number };

const sheetQuery = '(max-width: 820px)';
const edge = 12;
const gap = 16;
const pad = 6;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const matches = (query: string) => window.matchMedia?.(query).matches ?? false;

function findAnchor(selectors: string[]) {
 for (const selector of selectors) {
  const element = document.querySelector<HTMLElement>(selector);
  const box = element?.getClientRects()[0];
  if (element && box && box.width > 0 && box.height > 0) return element;
 }
 return null;
}

function useAnchor(selectors: string[]) {
 const [box, setBox] = useState<Box | null>(null);
 useEffect(() => {
  let shown: HTMLElement | null = null;
  const measure = () => {
   const element = findAnchor(selectors);
   if (element && element !== shown) {
    const tall = element.getBoundingClientRect().height > window.innerHeight / 2;
    element.scrollIntoView?.({ block: tall || matches(sheetQuery) ? 'start' : 'center', inline: 'nearest', behavior: matches('(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth' });
   }
   shown = element;
   const next = element?.getBoundingClientRect();
   setBox(current => !next ? null
    : current && current.top === next.top && current.left === next.left && current.width === next.width && current.height === next.height ? current
    : { top: next.top, left: next.left, width: next.width, height: next.height });
  };
  measure();
  const timer = window.setInterval(measure, 150);
  window.addEventListener('resize', measure);
  window.addEventListener('scroll', measure, true);
  return () => {
   window.clearInterval(timer);
   window.removeEventListener('resize', measure);
   window.removeEventListener('scroll', measure, true);
  };
 }, [selectors]);
 return box;
}

function place(anchor: Box, card: { width: number; height: number }) {
 const view = { width: window.innerWidth, height: window.innerHeight };
 let top = anchor.top - pad, bottom = anchor.top + anchor.height + pad;
 const left = Math.max(pad, anchor.left - pad), right = Math.min(view.width - pad, anchor.left + anchor.width + pad);
 const sheet = matches(sheetQuery);
 const sheetOnTop = sheet && anchor.top > view.height - card.height - edge - gap;
 if (sheet) {
  if (sheetOnTop) top = Math.max(top, card.height + edge + gap);
  else bottom = Math.min(bottom, view.height - card.height - edge - gap);
 }
 top = Math.max(pad, top);
 bottom = Math.max(top, Math.min(view.height - pad, bottom));
 const spot: Box = { top, left, width: Math.max(0, right - left), height: bottom - top };
 if (sheet) return { spot, sheetOnTop, position: undefined };
 const x = clamp(left, edge, view.width - card.width - edge), y = clamp(top, edge, view.height - card.height - edge);
 const position = bottom + gap + card.height <= view.height - edge ? { top: bottom + gap, left: x }
  : top - gap - card.height >= edge ? { top: top - gap - card.height, left: x }
  : right + gap + card.width <= view.width - edge ? { top: y, left: right + gap }
  : left - gap - card.width >= edge ? { top: y, left: left - gap - card.width }
  : { top: Math.max(edge, view.height - card.height - edge), left: Math.max(edge, view.width - card.width - edge) };
 return { spot, sheetOnTop, position };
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

export function ProductTour({ steps, index, onBack, onNext, onSkip }: { steps: TourStep[]; index: number; onBack: () => void; onNext: () => void; onSkip: () => void }) {
 const { id, anchors, pose, title, body, next, example } = steps[index];
 const titleId = useId(), bodyId = useId();
 const dialog = useRef<HTMLDialogElement>(null);
 const card = useRef<HTMLDivElement>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 const anchor = useAnchor(anchors);
 const [layout, setLayout] = useState<ReturnType<typeof place> | null>(null);

 useEffect(() => {
  if (dialog.current && !dialog.current.open) dialog.current.showModal();
  heading.current?.focus({ preventScroll: true });
 }, [id]);

 useLayoutEffect(() => {
  setLayout(anchor && card.current ? place(anchor, { width: card.current.offsetWidth, height: card.current.offsetHeight }) : null);
 }, [anchor, id]);

 const position: CSSProperties | undefined = layout?.position && { position: 'fixed', margin: 0, ...layout.position };

 return <dialog ref={dialog} className={`tour${layout ? ' is-anchored' : ''}`} aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
  onCancel={event => { event.preventDefault(); onSkip(); }}
  onKeyDown={event => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); onSkip(); }}
 >
  {layout && <div className="tour-spot" style={layout.spot} aria-hidden="true"/>}
  <div ref={card} className={`tour-card${layout?.sheetOnTop ? ' is-top' : ''}`} style={position}>
   <Image className="tour-pip" src={`/brand/pip-the-sprout.svg?pose=${pose}#${pose}`} alt="" width={88} height={88} unoptimized draggable={false}/>
   <p className="tour-eyebrow">Step {index + 1} of {steps.length}</p>
   <div className="tour-progress" aria-hidden="true">{steps.map((item, position) => <i key={item.id} className={position <= index ? 'on' : undefined}/>)}</div>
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
