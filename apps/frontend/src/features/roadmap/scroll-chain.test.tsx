import { render, fireEvent, createEvent } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useScrollChain } from './scroll-chain';

function Area() {
 const ref = useRef<HTMLDivElement>(null);
 useScrollChain(ref);
 return <div ref={ref} data-testid="area" />;
}

function setGeometry(element: HTMLElement, scrollTop: number) {
 Object.defineProperty(element, 'clientHeight', { configurable: true, value: 300 });
 Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 1000 });
 element.scrollTop = scrollTop;
}

function wheel(element: HTMLElement, deltaY: number) {
 const event = createEvent.wheel(element, { deltaY, deltaX: 0, bubbles: true, cancelable: true });
 fireEvent(element, event);
 return event;
}

afterEach(() => { vi.restoreAllMocks(); });

it('scrolls the page once the area is at its bottom and cancels the inner scroll', () => {
 const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
 const { getByTestId } = render(<Area />);
 const area = getByTestId('area');
 setGeometry(area, 700);
 const event = wheel(area, 40);
 expect(event.defaultPrevented).toBe(true);
 expect(scrollBy).toHaveBeenCalledWith({ top: 40 });
});

it('scrolls the page once the area is at its top when scrolling up', () => {
 const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
 const { getByTestId } = render(<Area />);
 const area = getByTestId('area');
 setGeometry(area, 0);
 const event = wheel(area, -25);
 expect(event.defaultPrevented).toBe(true);
 expect(scrollBy).toHaveBeenCalledWith({ top: -25 });
});

it('leaves the wheel to the area while it can still scroll in that direction', () => {
 const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
 const { getByTestId } = render(<Area />);
 const area = getByTestId('area');
 setGeometry(area, 350);
 expect(wheel(area, 40).defaultPrevented).toBe(false);
 expect(wheel(area, -40).defaultPrevented).toBe(false);
 expect(scrollBy).not.toHaveBeenCalled();
});

it('does not chain a bottom edge when scrolling up', () => {
 const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
 const { getByTestId } = render(<Area />);
 const area = getByTestId('area');
 setGeometry(area, 700);
 expect(wheel(area, -40).defaultPrevented).toBe(false);
 expect(scrollBy).not.toHaveBeenCalled();
});
