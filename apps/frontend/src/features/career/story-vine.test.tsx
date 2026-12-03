import {act, cleanup, fireEvent, render} from '@testing-library/react';
import {useRef} from 'react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {StoryVine} from './story-vine';

function Story() {
  const container = useRef<HTMLDivElement>(null);
  return <div ref={container} data-testid="story"><StoryVine container={container}/></div>;
}

let top: number;
let height: number;
let nextFrame: number;
let frames: Map<number, FrameRequestCallback>;
let notifyResize: () => void;

function flushFrame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback(0));
  });
}

function mount(reducedMotion = false) {
  const motion = Object.assign(new EventTarget(), {matches: reducedMotion});
  vi.stubGlobal('matchMedia', vi.fn(() => motion));
  const view = render(<Story/>);
  const story = view.getByTestId('story');
  const measure = vi.spyOn(story, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 300, height));
  const vine = view.container.querySelector('svg');
  if (!vine) throw new Error('StoryVine did not render an SVG');

  const scrollToLength = (length: number) => {
    top = window.innerHeight - length;
    fireEvent.scroll(story);
    flushFrame();
  };

  return {vine, measure, motion, scrollToLength};
}

beforeEach(() => {
  top = 1050;
  height = 620;
  nextFrame = 0;
  frames = new Map();
  vi.stubGlobal('innerHeight', 1000);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) {
      notifyResize = callback;
    }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders a decorative SVG with the pole between the rear and front coils', () => {
  const {vine, scrollToLength} = mount();
  scrollToLength(140);

  expect(vine).toHaveAttribute('aria-hidden', 'true');
  expect(vine).toHaveAttribute('focusable', 'false');
  const back = vine.querySelector('[data-vine-layer="back"]');
  const pole = vine.querySelector('[data-vine-pole]');
  const front = vine.querySelector('[data-vine-layer="front"]');
  expect(pole).toHaveAttribute('height', '100%');
  expect(pole).toHaveAttribute('width', '6');
  expect(back?.nextElementSibling).toBe(pole);
  expect(pole?.nextElementSibling).toBe(front);
  expect(back?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
  expect(front?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
});

it('grows and retracts over the same path as the story scrolls', () => {
  const {vine, scrollToLength} = mount();
  const tip = () => vine.querySelector('[data-vine-tip]');

  flushFrame();
  expect(tip()).toBeNull();
  scrollToLength(23);
  const firstPosition = tip()?.getAttribute('transform');
  expect(firstPosition).toMatch(/ 23\)$/);
  scrollToLength(164);
  expect(tip()).toHaveAttribute('transform', expect.stringMatching(/ 164\)$/));
  scrollToLength(23);
  expect(tip()?.getAttribute('transform')).toBe(firstPosition);
  scrollToLength(-20);
  expect(tip()).toBeNull();
  expect(vine.querySelector('[data-vine-pole]')).toBeInTheDocument();
});

it('coalesces scroll events and clamps growth to the new story height after resize', () => {
  const {vine, measure} = mount();
  flushFrame();
  measure.mockClear();

  top = window.innerHeight - height;
  fireEvent.scroll(window);
  fireEvent.scroll(window);
  expect(measure).not.toHaveBeenCalled();
  flushFrame();
  expect(measure).toHaveBeenCalledTimes(1);
  expect(vine.querySelector('[data-vine-tip]')).toHaveAttribute('transform', expect.stringMatching(/ 620\)$/));

  height = 72;
  notifyResize();
  flushFrame();
  expect(vine.querySelector('[data-vine-tip]')).toHaveAttribute('transform', expect.stringMatching(/ 72\)$/));
});

it('scales leaves in only after the tip passes and removes them on retraction', () => {
  const {vine, scrollToLength} = mount();
  const leaves = () => vine.querySelectorAll('[data-vine-leaves] > g');

  scrollToLength(14);
  expect(leaves()).toHaveLength(0);
  scrollToLength(21.5);
  expect(leaves()).toHaveLength(1);
  expect(leaves()[0]).toHaveAttribute('transform', expect.stringMatching(/scale\(0\.47\)$/));
  scrollToLength(30);
  expect(leaves()[0]).toHaveAttribute('transform', expect.stringMatching(/scale\(0\.94\)$/));
  scrollToLength(42);
  expect(leaves()).toHaveLength(2);
  scrollToLength(21.5);
  expect(leaves()).toHaveLength(1);
  expect(leaves()[0]).toHaveAttribute('transform', expect.stringMatching(/scale\(0\.47\)$/));
  scrollToLength(14);
  expect(leaves()).toHaveLength(0);
});

it('draws full-size leaves immediately when reduced motion is preferred', () => {
  const {vine, motion, scrollToLength} = mount(true);
  const leaf = () => vine.querySelector('[data-vine-leaves] > g');

  scrollToLength(14);
  expect(leaf()).toBeNull();
  scrollToLength(21.5);
  expect(leaf()).toHaveAttribute('transform', expect.stringMatching(/scale\(0\.94\)$/));

  motion.matches = false;
  motion.dispatchEvent(new Event('change'));
  flushFrame();
  expect(leaf()).toHaveAttribute('transform', expect.stringMatching(/scale\(0\.47\)$/));
  scrollToLength(14);
  expect(leaf()).toBeNull();
});
