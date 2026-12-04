'use client';

import {useEffect, useId, useMemo, useState, type RefObject} from 'react';
import '@/styles/story-vine.css';

const center = 20;
const period = 108;
const amplitude = 12;
const taperLength = 26;
const leafGrowthLength = 15;
const readingLine = 0.55;

const backRibbons = [
  {name: 'bark', left: -0.5, right: 0.5},
  {name: 'edge', left: -0.43, right: -0.06},
];

const highlights = [
  {name: 'body', left: -0.48, right: 0.32, tone: 'var(--vine-body-light)'},
  {name: 'light', left: -0.4, right: 0.04, tone: 'var(--vine-light)'},
  {name: 'gloss', left: -0.29, right: -0.16, tone: 'var(--vine-gloss)'},
];

const frontRibbons = [...backRibbons, ...highlights];

function helixAt(y: number) {
  const phase = y * 2 * Math.PI / period - Math.PI / 2;
  const depth = Math.cos(phase);
  return {x: center + amplitude * Math.sin(phase), y, depth, width: 11 + 2 * depth};
}

type StemPoint = ReturnType<typeof helixAt>;
type Ribbon = (typeof frontRibbons)[number];

function ribbonPath(points: StemPoint[], ribbon: Ribbon, tip: number) {
  const edge = (offset: number) => points.map(({x, y, width}) => {
    const taper = 0.17 + 0.83 * Math.min(1, (tip - y) / taperLength);
    return `${(x + width * offset * taper).toFixed(2)} ${y.toFixed(2)}`;
  });
  return `M${edge(ribbon.left).join('L')}L${edge(ribbon.right).reverse().join('L')}Z`;
}

function makeLayout(height: number) {
  const segments = [];
  const leaves = [];
  const halfPeriod = period / 2;

  for (let start = 0; start < height; start += halfPeriod) {
    const end = Math.min(start + halfPeriod, height);
    const front = start % period === 0;
    const ribbons = front ? frontRibbons : backRibbons;
    const points: StemPoint[] = [];
    for (let y = start; y < end; y += 2) points.push(helixAt(y));
    points.push(helixAt(end));
    segments.push({
      start, end, front, points,
      paths: ribbons.map(ribbon => ribbonPath(points, ribbon, Infinity)),
    });

    if (front) {
      const alternate = start % (period * 2) !== 0;
      const leftY = start + (alternate ? 19 : 14);
      const rightY = start + (alternate ? 38 : 41);
      if (leftY < height) {
        leaves.push({y: leftY, x: helixAt(leftY).x, direction: -1, angle: alternate ? -24 : -32, size: alternate ? 1.14 : 0.94});
      }
      if (rightY < height) {
        leaves.push({y: rightY, x: helixAt(rightY).x, direction: 1, angle: alternate ? -17 : -39, size: alternate ? 1.02 : 0.95});
      }
    }
  }

  return {segments, leaves};
}

type Segment = ReturnType<typeof makeLayout>['segments'][number];

function Stem({segments, length, front, id}: {segments: Segment[]; length: number; front: boolean; id: string}) {
  const ribbons = front ? frontRibbons : backRibbons;
  const paths = ribbons.map(() => '');

  for (const segment of segments) {
    if (segment.start >= length) break;
    if (segment.front !== front) continue;

    if (segment.end <= length - taperLength) {
      segment.paths.forEach((path, index) => { paths[index] += path; });
      continue;
    }

    const end = Math.min(length, segment.end);
    const points = segment.points.filter(point => point.y < end);
    points.push(helixAt(end));
    ribbons.forEach((ribbon, index) => { paths[index] += ribbonPath(points, ribbon, length); });
  }

  const tip = helixAt(length);
  const showTendril = length > 0 && (tip.depth >= 0) === front;
  const curlScale = Math.min(1, length / 10);

  return <g data-vine-layer={front ? 'front' : 'back'}>
    {ribbons.map((ribbon, index) => <path key={ribbon.name} className={`story-vine__${ribbon.name}`}
      d={paths[index]} fill={'tone' in ribbon ? `url(#${id}-${ribbon.name})` : undefined}/>)}
    {showTendril && <g data-vine-tip="" transform={`translate(${tip.x} ${tip.y})`}>
      <path className="story-vine__tendril" d="M0 0C4 1 8-2 7-6C6-9 2-8 3-5C3.5-3.5 5-4.5 5-5.5"
        transform={`scale(${curlScale})`}/>
    </g>}
  </g>;
}

export function StoryVine({container}: {container: RefObject<HTMLElement | null>}) {
  const id = useId();
  const [{height, length, reducedMotion}, setDrawing] = useState({height: 0, length: 0, reducedMotion: false});
  const {segments, leaves} = useMemo(() => makeLayout(height), [height]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame: number | null = null;

    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const {top, height} = element.getBoundingClientRect();
        const viewport = window.innerHeight;
        const page = document.scrollingElement ?? document.documentElement;
        const scrolled = page.scrollTop;
        const remaining = Math.max(0, page.scrollHeight - scrolled - page.clientHeight);
        // Grows from the reading line to the story's end over the scroll range that brings that end into view or reaches the page bottom.
        const startTop = Math.min(viewport * readingLine, top + scrolled);
        const endTop = Math.max(viewport - height, top - remaining);
        const progress = endTop >= startTop ? 1 : Math.max(0, Math.min(1, (startTop - top) / (startTop - endTop)));
        const length = height * progress;
        const reducedMotion = motion.matches;
        setDrawing(current => current.height === height && current.length === length && current.reducedMotion === reducedMotion
          ? current
          : {height, length, reducedMotion});
      });
    };

    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(element);
    window.addEventListener('scroll', scheduleUpdate, {capture: true, passive: true});
    window.addEventListener('resize', scheduleUpdate);
    motion.addEventListener('change', scheduleUpdate);
    scheduleUpdate();

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', scheduleUpdate, true);
      window.removeEventListener('resize', scheduleUpdate);
      motion.removeEventListener('change', scheduleUpdate);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [container]);

  return <svg className="story-vine" aria-hidden="true" focusable="false" width="40" height="100%">
    <defs>
      <linearGradient id={`${id}-pole`}>
        <stop className="story-vine__pole-edge"/>
        <stop offset=".36" className="story-vine__pole-light"/>
        <stop offset=".75" className="story-vine__pole-edge"/>
        <stop offset="1" className="story-vine__pole-shadow"/>
      </linearGradient>
      <linearGradient id={`${id}-leaf`} x1="0" y1="1" x2="1" y2="0">
        <stop className="story-vine__leaf-base"/>
        <stop offset=".57" className="story-vine__leaf-mid"/>
        <stop offset="1" className="story-vine__leaf-tip"/>
      </linearGradient>
      {highlights.map(({name, tone}) => <linearGradient key={name} id={`${id}-${name}`}
        gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={period} spreadMethod="repeat">
        <stop stopColor={tone} stopOpacity="0"/>
        <stop offset=".12" stopColor={tone}/>
        <stop offset=".38" stopColor={tone}/>
        <stop offset=".5" stopColor={tone} stopOpacity="0"/>
        <stop offset="1" stopColor={tone} stopOpacity="0"/>
      </linearGradient>)}
    </defs>
    <Stem segments={segments} length={length} front={false} id={id}/>
    <rect data-vine-pole="" x={center - 3} y="0" width="6" height="100%" rx="3" fill={`url(#${id}-pole)`}/>
    <Stem segments={segments} length={length} front id={id}/>
    <g data-vine-leaves="">
      {leaves.map(({x, y, direction, angle, size}) => {
        if (length <= y) return null;
        const growth = reducedMotion ? 1 : Math.min(1, (length - y) / leafGrowthLength);
        return <g key={y} transform={`translate(${x} ${y}) scale(${direction} 1) rotate(${angle}) scale(${growth * size})`}>
          <path className="story-vine__leaf" fill={`url(#${id}-leaf)`}
            d="M0 0Q1.4-.7 2.6-1C4.5-5.3 8.6-6.3 14-5.6C11.8-1 7.9 2.9 2.5-.3Z"/>
          <path className="story-vine__vein" d="M2.7-.7Q7.2-2.8 12.7-5M6-2.2Q6-3.2 7.1-4.4M8.2-3.2Q9.4-2.9 10.4-3"/>
        </g>;
      })}
    </g>
  </svg>;
}
