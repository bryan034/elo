import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import { SideChatPanel } from './side-chat';
import { useSwipeClose } from './use-swipe-close';

const point = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY });

function swipe(target: Element, to: number) {
 fireEvent.touchStart(target, { touches: [point(100, 100)] });
 fireEvent.touchMove(target, { touches: [point(to, 100)] });
 fireEvent.touchEnd(target, { changedTouches: [point(to, 100)] });
}

it('closes a side chat after a right swipe and ignores short ones', () => {
 const onClose = vi.fn();
 render(<SideChatPanel label="Ask Pip for help" onSwipeClose={onClose}><p>Hello</p></SideChatPanel>);
 const panel = screen.getByRole('region', { name: 'Ask Pip for help' });

 swipe(screen.getByText('Hello'), 130);
 expect(onClose).not.toHaveBeenCalled();
 expect(panel.style.transform).toBe('');

 swipe(screen.getByText('Hello'), 190);
 expect(onClose).toHaveBeenCalledTimes(1);
});

function Sheet({ onClose }: { onClose?: () => void }) {
 const panel = useRef<HTMLDivElement>(null);
 useSwipeClose(panel, onClose);
 return <div><div ref={panel} data-testid="sheet">Sheet</div></div>;
}

it('springs back without closing while closing is unavailable', () => {
 const onClose = vi.fn();
 const { rerender } = render(<Sheet/>);
 const sheet = screen.getByTestId('sheet');

 swipe(sheet, 200);
 expect(sheet.style.transform).toBe('');

 rerender(<Sheet onClose={onClose}/>);
 swipe(sheet, 200);
 expect(onClose).toHaveBeenCalledTimes(1);
});
